import { confirmPage, escapeHtml } from "./confirm-page";
import { normalizeEmail } from "./email";
import type { Env } from "./env";
import { createResend, ResendError } from "./resend";
import { allow, hashKey } from "./throttle";
import { signToken, TOKEN_TTL_SEC, verifyToken } from "./token";

type Deps = { resend: ReturnType<typeof createResend>; now: () => number };

const WINDOW_SEC = 600;
const IP_LIMIT = 5;
const SECURITY_HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const PAGE_CSP = "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

function redirect(path: string): Response {
  return new Response(null, { status: 303, headers: { ...SECURITY_HEADERS, Location: path } });
}

// Never log the error message, the email, the IP, a token or a key: name and status only.
function fail(error: unknown): Response {
  console.error("waitlist failure", error instanceof Error ? error.name : "unknown", error instanceof ResendError ? error.status : "");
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
  for (const name of names) if (!env[name]) throw new Error("missing env");
}

function confirmMail(link: string, from: string, to: string) {
  const note = "If you did not sign up, ignore this email.";
  return {
    from,
    to,
    subject: "Confirm your gatecanary beta signup",
    text: `Confirm your signup for the gatecanary beta:\n\n${link}\n\n${note}\n`,
    html: `<p>Confirm your signup for the gatecanary beta:</p><p><a href="${escapeHtml(link)}">Confirm my signup</a></p><p>${note}</p>`,
  };
}

export async function handleSignup(request: Request, env: Env, deps: Deps): Promise<Response> {
  try {
    requireEnv(env, ["RESEND_AUDIENCE_ID", "CONFIRM_SECRET", "SITE_URL", "FROM_EMAIL", "WAITLIST_KV"]);
    const form = await readForm(request);
    if (field(form, "website") !== "") return redirect("/thanks");

    const nowSec = Math.floor(deps.now() / 1000);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipKey = await hashKey("ip", ip, env.CONFIRM_SECRET);
    if (!(await allow(env.WAITLIST_KV, ipKey, IP_LIMIT, WINDOW_SEC, nowSec))) return redirect("/thanks");

    const email = normalizeEmail(field(form, "email"));
    if (email === null) return redirect("/invalid");

    let contact: { id: string; unsubscribed: boolean } | null = await deps.resend.getContact(email);
    if (contact === null) {
      try {
        contact = { id: await deps.resend.createContact(env.RESEND_AUDIENCE_ID, email), unsubscribed: true };
      } catch (error) {
        // A parallel duplicate submit can create it first (4xx): look it up once more.
        if (!(error instanceof ResendError && error.status >= 400 && error.status < 500)) throw error;
        contact = await deps.resend.getContact(email);
        if (contact === null) throw error;
      }
    }
    if (!contact.unsubscribed) return redirect("/thanks");

    const mailKey = await hashKey("mail", email, env.CONFIRM_SECRET);
    if (!(await allow(env.WAITLIST_KV, mailKey, 1, WINDOW_SEC, nowSec))) return redirect("/thanks");

    try {
      const token = await signToken(contact.id, nowSec + TOKEN_TTL_SEC, env.CONFIRM_SECRET);
      const base = env.SITE_URL.replace(/\/+$/, "");
      const link = `${base}/api/confirm?id=${encodeURIComponent(contact.id)}&t=${encodeURIComponent(token)}`;
      await deps.resend.sendEmail(confirmMail(link, env.FROM_EMAIL, email));
    } catch (error) {
      // Release the throttle slot so a retry can send.
      await env.WAITLIST_KV.delete(mailKey).catch(() => {});
      throw error;
    }
    return redirect("/thanks");
  } catch (error) {
    return fail(error);
  }
}

export async function handleConfirm(request: Request, env: Env, deps: Deps): Promise<Response> {
  try {
    requireEnv(env, ["CONFIRM_SECRET"]);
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
          "Content-Security-Policy": PAGE_CSP,
        },
      });
    }
    await deps.resend.setSubscribed(id, true);
    return redirect("/confirmed");
  } catch (error) {
    return fail(error);
  }
}
