import { confirmPage, escapeHtml } from "./confirm-page";
import { normalizeEmail } from "./email";
import type { Env } from "./env";
import { createResend, ResendError } from "./resend";
import { allow, hashKey, release, reserve } from "./throttle";
import { importKey, signToken, TOKEN_TTL_SEC, verifyToken } from "./token";

type Deps = {
  resend: ReturnType<typeof createResend>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

const WINDOW_SEC = 600;
const DAY_SEC = 86400;
const IP_LIMIT = 5;
const DAY_LIMIT = 3;
// Every /thanks answer takes at least this long, so response time does not show
// whether an address is already on the list.
const MIN_THANKS_MS = 1500;
// Workers KV accepts about 1 write per second per key.
const KV_WRITE_GAP_MS = 1100;
const SECURITY_HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function redirect(path: string): Response {
  return new Response(null, { status: 303, headers: { ...SECURITY_HEADERS, Location: path } });
}

async function thanks(started: number, deps: Deps): Promise<Response> {
  const wait = MIN_THANKS_MS - (deps.now() - started);
  if (wait > 0) await deps.sleep(wait);
  return redirect("/thanks");
}

// A failure with a fixed label. The label and detail are constants (a stage and
// an env variable name), never data from the request.
class StageError extends Error {
  constructor(
    readonly stage: "env" | "kv" | "secret" | "token",
    readonly detail: string = "",
  ) {
    super(stage);
    this.name = "StageError";
  }
}

async function at<T>(stage: "kv" | "secret" | "token", work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw error instanceof ResendError ? error : new StageError(stage);
  }
}

// Never log the error message, the email, the IP, a token or a key: a label and a status or env name only.
function fail(error: unknown): Response {
  if (error instanceof ResendError) console.error("waitlist failure", error.name, error.status);
  else if (error instanceof StageError) console.error("waitlist failure", error.stage, error.detail);
  else console.error("waitlist failure", "unknown");
  return redirect("/error");
}

async function readForm(request: Request): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

function field(form: FormData | null, name: string): string {
  const value = form?.get(name);
  return typeof value === "string" ? value : "";
}

function requireEnv(env: Env, names: (keyof Env)[]): void {
  for (const name of names) if (!env[name]) throw new StageError("env", name);
}

// IPv6 clients get one bucket per /64 (first four hextets); IPv4 and IPv4-mapped (dotted or hex form) keep the IPv4 address.
function ipBucket(ip: string): string {
  if (!ip.includes(":")) return ip;
  const addr = (ip.split("%")[0] as string).toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(addr);
  if (mapped) return mapped[1] as string;
  const plain = addr.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) =>
    `${((+a << 8) | +b).toString(16)}:${((+c << 8) | +d).toString(16)}`,
  );
  const halves = plain.split("::");
  if (halves.length > 2) return ip;
  const groups = (text: string) => (text === "" ? [] : text.split(":"));
  const head = groups(halves[0] as string);
  const tail = groups(halves[1] ?? "");
  const all = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
  // IPv4-mapped (::ffff:a.b.c.d) in hex form, e.g. ::ffff:c633:6404: bucket by the embedded IPv4.
  if (all.slice(0, 5).every((g) => parseInt(g, 16) === 0) && parseInt(all[5] as string, 16) === 0xffff) {
    const hi = parseInt(all[6] as string, 16);
    const lo = parseInt(all[7] as string, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return all.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":");
}

function confirmMail(link: string, from: string, to: string) {
  const note = "If you did not sign up, ignore this email.";
  return {
    from,
    to,
    subject: "Confirm your GateCanary beta signup",
    text: `Confirm your signup for the GateCanary beta:\n\n${link}\n\n${note}\n`,
    html: `<p>Confirm your signup for the GateCanary beta:</p><p><a href="${escapeHtml(link)}">Confirm my signup</a></p><p>${note}</p>`,
  };
}

export async function handleSignup(request: Request, env: Env, deps: Deps): Promise<Response> {
  const started = deps.now();
  try {
    requireEnv(env, ["RESEND_API_KEY", "RESEND_AUDIENCE_ID", "CONFIRM_SECRET", "SITE_URL", "FROM_EMAIL", "WAITLIST_KV"]);
    const kv = env.WAITLIST_KV;
    const form = await readForm(request);
    if (field(form, "gc_hp") !== "") return await thanks(started, deps);

    const nowSec = Math.floor(deps.now() / 1000);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipKey = await at("secret", () => hashKey("ip", ipBucket(ip), env.CONFIRM_SECRET));
    // KV allows 1 write per second per key. A refused write (429) means a parallel request
    // (a double click) is writing the same key: allow() then blocks this one, so a burst
    // cannot get past the IP limit and a double click still sends one mail (/thanks twice).
    if (!(await at("kv", () => allow(kv, ipKey, IP_LIMIT, WINDOW_SEC, nowSec)))) return await thanks(started, deps);

    const email = normalizeEmail(field(form, "email"));
    if (email === null) return redirect("/invalid");

    let contact: { id: string; unsubscribed: boolean } | null = await deps.resend.getContact(email);
    // Contacts are global: one that already exists may be outside the waitlist segment.
    let member = false;
    if (contact === null) {
      try {
        contact = { id: await deps.resend.createContact(env.RESEND_AUDIENCE_ID, email), unsubscribed: true };
        member = true; // created in the waitlist segment, unsubscribed until confirmed
      } catch (error) {
        // A parallel duplicate submit can create it first (4xx): look it up once more.
        if (!(error instanceof ResendError && error.status >= 400 && error.status < 500)) throw error;
        contact = await deps.resend.getContact(email);
        if (contact === null) throw error;
        member = await deps.resend.inSegment(contact.id, env.RESEND_AUDIENCE_ID);
      }
    } else {
      member = await deps.resend.inSegment(contact.id, env.RESEND_AUDIENCE_ID);
    }
    // Done only for a contact that is subscribed AND already on the waitlist. Everyone else
    // gets a confirm mail: waitlist membership changes only after the signed confirm POST.
    if (!contact.unsubscribed && member) return await thanks(started, deps);

    const mailKey = await at("secret", () => hashKey("mail", email, env.CONFIRM_SECRET));
    const dayKey = await at("secret", () => hashKey("mail-day", email, env.CONFIRM_SECRET));
    const mailWindow = await at("kv", () => reserve(kv, mailKey, 1, WINDOW_SEC, nowSec));
    if (mailWindow === null) return await thanks(started, deps);
    let dayWindow: number | null;
    try {
      dayWindow = await at("kv", () => reserve(kv, dayKey, DAY_LIMIT, DAY_SEC, nowSec));
    } catch (error) {
      // The daily step failed after the 10-minute slot was taken: give that slot back
      // (after the KV write gap, like below).
      await deps.sleep(KV_WRITE_GAP_MS);
      await release(kv, mailKey, Math.floor(deps.now() / 1000), mailWindow);
      throw error;
    }
    if (dayWindow === null) return await thanks(started, deps);
    const reservedDay = dayWindow;

    try {
      const token = await at("token", () => signToken(contact.id, nowSec + TOKEN_TTL_SEC, env.CONFIRM_SECRET));
      const base = env.SITE_URL.replace(/\/+$/, "");
      const link = `${base}/api/confirm?id=${encodeURIComponent(contact.id)}&t=${encodeURIComponent(token)}`;
      await deps.resend.sendEmail(confirmMail(link, env.FROM_EMAIL, email));
    } catch (error) {
      // Give back exactly what this request took (one 10-minute slot, one daily slot),
      // never the whole daily history, so a retry can send. Wait first: KV refuses a
      // second write to a key within about 1 s of the reservation.
      await deps.sleep(KV_WRITE_GAP_MS);
      const at2 = Math.floor(deps.now() / 1000);
      await Promise.all([release(kv, mailKey, at2, mailWindow), release(kv, dayKey, at2, reservedDay)]);
      throw error;
    }
    return await thanks(started, deps);
  } catch (error) {
    return fail(error);
  }
}

export async function handleConfirm(request: Request, env: Env, deps: Deps): Promise<Response> {
  try {
    requireEnv(env, ["RESEND_API_KEY", "RESEND_AUDIENCE_ID", "CONFIRM_SECRET"]);
    // verifyToken answers false for a bad secret; check it first so a misconfiguration is /error.
    await at("secret", () => importKey(env.CONFIRM_SECRET, "verify"));
    const post = request.method === "POST";
    let id: string;
    let t: string;
    if (post) {
      const form = await readForm(request);
      id = field(form, "id");
      t = field(form, "t");
    } else {
      const params = new URL(request.url).searchParams;
      id = params.get("id") ?? "";
      t = params.get("t") ?? "";
    }
    const nowSec = Math.floor(deps.now() / 1000);
    if (id === "" || t === "" || !(await verifyToken(id, t, nowSec, env.CONFIRM_SECRET))) {
      return redirect("/link-invalid");
    }
    if (!post) {
      return new Response(confirmPage(id, t), {
        status: 200,
        headers: {
          ...SECURITY_HEADERS,
          "Content-Type": "text/html; charset=utf-8",
        },
      });
    }
    // The signed confirm POST is the only place that adds a contact to the waitlist.
    if (!(await deps.resend.inSegment(id, env.RESEND_AUDIENCE_ID))) {
      await deps.resend.addToSegment(id, env.RESEND_AUDIENCE_ID);
    }
    await deps.resend.setSubscribed(id, true);
    return redirect("/confirmed");
  } catch (error) {
    return fail(error);
  }
}
