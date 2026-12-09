import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleConfirm, handleSignup } from "../src/handlers";
import { confirmPage } from "../src/confirm-page";
import { createResend } from "../src/resend";
import { signToken, TOKEN_TTL_SEC, verifyToken } from "../src/token";
import { createFakeKV, createFetchMock, type FakeKV, type MockResponse } from "./fakes";

const SECRET = btoa("0123456789abcdef0123456789abcdef");
const API_KEY = "re_test_key_do_not_leak";
const SITE = "https://gatecanary.dev";
const START_MS = 1_800_000_000_000;
const IP = "203.0.113.7";

let kv: FakeKV;
let nowMs: number;
let errorSpy: ReturnType<typeof vi.spyOn>;

function makeEnv(over: Record<string, unknown> = {}) {
  return {
    RESEND_API_KEY: API_KEY,
    RESEND_AUDIENCE_ID: "aud-1",
    CONFIRM_SECRET: SECRET,
    SITE_URL: SITE,
    FROM_EMAIL: "GateCanary <beta@gatecanary.dev>",
    WAITLIST_KV: kv,
    ...over,
  } as never;
}

function setup(responses: MockResponse[]) {
  const mock = createFetchMock(responses);
  const sleeps: number[] = [];
  const deps = {
    resend: createResend(API_KEY, mock.fetch),
    now: () => nowMs,
    sleep: async (ms: number) => {
      sleeps.push(ms);
    },
  };
  return { mock, deps, sleeps };
}

function signupReq(fields: Record<string, string>, ip: string | null = IP) {
  return new Request(`${SITE}/api/waitlist`, {
    method: "POST",
    headers: ip === null ? {} : { "CF-Connecting-IP": ip },
    body: new URLSearchParams(fields),
  });
}

const CONTACT = (unsubscribed: boolean) => ({
  status: 200,
  body: { id: "c1", email: "foo@example.com", unsubscribed, created_at: "2026-01-01T00:00:00Z" },
});
const NOT_FOUND: MockResponse = { status: 404, body: { name: "not_found" } };
const CREATED: MockResponse = { status: 200, body: { id: "c1" } };
const SENT: MockResponse = { status: 200, body: { id: "m1" } };

function expectRedirect(res: Response, path: string) {
  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe(path);
  expectHeaders(res);
}
function expectHeaders(res: Response) {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
}

beforeEach(() => {
  kv = createFakeKV();
  nowMs = START_MS;
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

// Separate visits: the fake KV allows 1 write per second per key, like real KV, so
// each call here moves the KV clock on. Double submits call handleSignup directly.
function signup(request: Request, env: never, deps: Parameters<typeof handleSignup>[2]) {
  kv.advance(1);
  return handleSignup(request, env, deps);
}

describe("handleSignup", () => {
  it("honeypot filled: nothing happens, 303 /thanks", async () => {
    const { mock, deps } = setup([SENT]);
    const res = await signup(signupReq({ email: "foo@example.com", gc_hp: "x" }), makeEnv(), deps);
    expectRedirect(res, "/thanks");
    expect(mock.calls).toHaveLength(0);
    expect(kv.puts).toBe(0);
  });

  it("IP over 5 per 10 min: nothing happens, 303 /thanks", async () => {
    const { mock, deps } = setup([CONTACT(false)]);
    for (let i = 0; i < 5; i++) {
      expectRedirect(await signup(signupReq({ email: "foo@example.com", gc_hp: "" }), makeEnv(), deps), "/thanks");
    }
    expect(mock.calls).toHaveLength(5);
    const res = await signup(signupReq({ email: "foo@example.com", gc_hp: "" }), makeEnv(), deps);
    expectRedirect(res, "/thanks");
    expect(mock.calls).toHaveLength(5);
  });

  it("missing CF-Connecting-IP shares one 'unknown' bucket", async () => {
    const { mock, deps } = setup([CONTACT(false)]);
    for (let i = 0; i < 6; i++) await signup(signupReq({ email: "foo@example.com" }, null), makeEnv(), deps);
    expect(mock.calls).toHaveLength(5);
  });

  it("invalid email: nothing happens, 303 /invalid", async () => {
    const { mock, deps } = setup([SENT]);
    const res = await signup(signupReq({ email: "not an email" }), makeEnv(), deps);
    expectRedirect(res, "/invalid");
    expect(mock.calls).toHaveLength(0);
  });

  it("missing email field or non-form body: 303 /invalid", async () => {
    const { deps } = setup([SENT]);
    expectRedirect(await signup(signupReq({}), makeEnv(), deps), "/invalid");
    const json = new Request(`${SITE}/api/waitlist`, {
      method: "POST",
      headers: { "content-type": "application/json", "CF-Connecting-IP": IP },
      body: JSON.stringify({ email: "foo@example.com" }),
    });
    expectRedirect(await signup(json, makeEnv(), deps), "/invalid");
  });

  it("contact exists and is subscribed: no mail, 303 /thanks", async () => {
    const { mock, deps } = setup([CONTACT(false)]);
    const res = await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    expectRedirect(res, "/thanks");
    expect(mock.calls.map((c) => c.method)).toEqual(["GET"]);
  });

  it("contact exists unsubscribed: sends the confirm mail with a valid link", async () => {
    const { mock, deps } = setup([CONTACT(true), SENT]);
    const res = await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    expectRedirect(res, "/thanks");
    expect(mock.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET https://api.resend.com/contacts/foo%40example.com",
      "POST https://api.resend.com/emails",
    ]);
    const mail = mock.calls[1].body as Record<string, string>;
    expect(mail.from).toBe("GateCanary <beta@gatecanary.dev>");
    expect(mail.to).toBe("foo@example.com");
    expect(mail.subject).toBe("Confirm your GateCanary beta signup");
    const m = /https:\/\/gatecanary\.dev\/api\/confirm\?id=c1&t=([A-Za-z0-9_.-]+)/.exec(mail.text);
    expect(m).not.toBeNull();
    expect(await verifyToken("c1", m![1], START_MS / 1000, SECRET)).toBe(true);
    expect(await verifyToken("c1", m![1], START_MS / 1000 + TOKEN_TTL_SEC + 1, SECRET)).toBe(false);
    expect(mail.text).toContain("If you did not sign up, ignore this email.");
    expect(mail.html).toContain("If you did not sign up, ignore this email.");
    expect(mail.html).toContain(`href="https://gatecanary.dev/api/confirm?id=c1&amp;t=${m![1]}"`);
    expect(mail.text).not.toContain("foo@example.com");
  });

  it("new contact: creates it (with the segment id), then sends the mail", async () => {
    const { mock, deps } = setup([NOT_FOUND, CREATED, SENT]);
    const res = await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    expectRedirect(res, "/thanks");
    expect(mock.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "GET /contacts/foo%40example.com",
      "POST /contacts",
      "POST /emails",
    ]);
    expect(mock.calls[1].body).toEqual({ email: "foo@example.com", unsubscribed: true, segments: [{ id: "aud-1" }] });
  });

  it("ResendError (any status) or missing env value: 303 /error", async () => {
    for (const status of [401, 429, 500, 503]) {
      const { deps } = setup([{ status }]);
      expectRedirect(await signup(signupReq({ email: `u${status}@example.com` }, `10.0.0.${status % 250}`), makeEnv(), deps), "/error");
    }
    for (const key of ["RESEND_AUDIENCE_ID", "CONFIRM_SECRET", "SITE_URL", "FROM_EMAIL", "WAITLIST_KV"]) {
      const { mock, deps } = setup([NOT_FOUND, CREATED, SENT]);
      const res = await signup(signupReq({ email: "foo@example.com" }), makeEnv({ [key]: undefined }), deps);
      expectRedirect(res, "/error");
      expect(mock.calls.filter((c) => c.url.endsWith("/emails"))).toHaveLength(0);
    }
  });

  it("bad CONFIRM_SECRET: 303 /error", async () => {
    const { deps } = setup([CONTACT(true), SENT]);
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv({ CONFIRM_SECRET: "c2hvcnQ=" }), deps), "/error");
  });

  it("review 2: two signups in 10 min send one mail, both /thanks; after 601 s a second mail", async () => {
    const { mock, deps } = setup([CONTACT(true), SENT, CONTACT(true), CONTACT(true), SENT]);
    const first = await signup(signupReq({ email: "foo@example.com" }, "10.0.0.1"), makeEnv(), deps);
    const second = await signup(signupReq({ email: "foo@example.com" }, "10.0.0.2"), makeEnv(), deps);
    expectRedirect(first, "/thanks");
    expectRedirect(second, "/thanks");
    expect(mock.calls.filter((c) => c.method === "POST" && c.url.endsWith("/emails"))).toHaveLength(1);
    nowMs += 601_000;
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }, "10.0.0.3"), makeEnv(), deps), "/thanks");
    expect(mock.calls.filter((c) => c.method === "POST" && c.url.endsWith("/emails"))).toHaveLength(2);
  });

  it("review 3: '  Foo@Example.COM ' looks up foo@example.com and mails that address", async () => {
    const { mock, deps } = setup([CONTACT(true), SENT]);
    await signup(signupReq({ email: "  Foo@Example.COM " }), makeEnv(), deps);
    expect(mock.calls[0].url).toBe("https://api.resend.com/contacts/foo%40example.com");
    expect((mock.calls[1].body as { to: string }).to).toBe("foo@example.com");
  });

  it("review 4: 429, 5xx and a rejected fetch give /error, with no stack or email in the response", async () => {
    for (const r of [{ status: 429 }, { status: 502 }, new Error("boom at secret/path.ts:1 foo@example.com")] as MockResponse[]) {
      kv = createFakeKV();
      const { deps } = setup([r]);
      const res = await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
      expectRedirect(res, "/error");
      const dump = JSON.stringify([...res.headers]) + (await res.text());
      expect(dump).not.toMatch(/foo@example|foo%40|boom|stack|\.ts/);
    }
  });

  it("KV throw: 303 /error", async () => {
    const { deps } = setup([CONTACT(true), SENT]);
    kv.get = async () => {
      throw new Error("KV down");
    };
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/error");
  });

  it("send failure releases the mail throttle key, so a retry within 10 min sends", async () => {
    const { mock, deps } = setup([CONTACT(true), { status: 500 }, CONTACT(true), SENT]);
    deps.sleep = async (ms: number) => kv.advance(ms / 1000); // real time passes while the handler waits
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/error");
    nowMs += 5_000;
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/thanks");
    expect(mock.calls.filter((c) => c.method === "POST" && c.url.endsWith("/emails"))).toHaveLength(2);
  });

  it("a subscribed contact outside the waitlist is NOT added at signup: it gets a confirm mail", async () => {
    const mock = createFetchMock([CONTACT(false), SENT], { segments: ["other-seg"] });
    const deps = { resend: createResend(API_KEY, mock.fetch), now: () => nowMs, sleep: async () => {} };
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/thanks");
    expect(mock.segmentCalls.map((c) => `${c.method} ${c.url}`)).toEqual(["GET https://api.resend.com/contacts/c1/segments"]);
    expect(mock.calls.filter((c) => c.url.endsWith("/emails"))).toHaveLength(1);
  });

  it("the signed confirm POST adds a contact that is outside the waitlist, then subscribes it", async () => {
    const mock = createFetchMock([{ status: 200, body: { id: "c1" } }], { segments: ["other-seg"] });
    const deps = { resend: createResend(API_KEY, mock.fetch), now: () => nowMs, sleep: async () => {} };
    const t = await signToken("c1", START_MS / 1000 + 600, SECRET);
    const req = new Request(`${SITE}/api/confirm`, { method: "POST", body: new URLSearchParams({ id: "c1", t }) });
    expectRedirect(await handleConfirm(req, makeEnv(), deps), "/confirmed");
    expect(mock.segmentCalls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET https://api.resend.com/contacts/c1/segments",
      "POST https://api.resend.com/contacts/c1/segments/aud-1",
    ]);
    expect(mock.calls.map((c) => `${c.method} ${c.url}`)).toEqual(["PATCH https://api.resend.com/contacts/c1"]);
  });

  it("an existing contact already in the waitlist segment is not added again; a new contact needs no segment call", async () => {
    const { mock, deps } = setup([CONTACT(true), SENT]);
    await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    expect(mock.segmentCalls.map((c) => c.method)).toEqual(["GET"]);
    const fresh = setup([NOT_FOUND, CREATED, SENT]);
    await signup(signupReq({ email: "bar@example.com" }, "10.9.9.9"), makeEnv(), fresh.deps);
    expect(fresh.mock.segmentCalls).toHaveLength(0);
  });

  it("a failure in the daily step gives the 10-minute slot back", async () => {
    const { mock, deps } = setup([CONTACT(true), CONTACT(true), SENT]);
    deps.sleep = async (ms: number) => kv.advance(ms / 1000);
    const realPut = kv.put.bind(kv);
    let failDay = true;
    kv.put = (async (key: string, value: string, o?: never) => {
      if (failDay && key.startsWith("mail-day:")) throw new Error("KV PUT failed: 503 unavailable");
      return realPut(key, value, o);
    }) as FakeKV["put"];
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/error");
    failDay = false;
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }, "10.8.8.8"), makeEnv(), deps), "/thanks");
    expect(mock.calls.filter((c) => c.url.endsWith("/emails"))).toHaveLength(1);
  });

  it("createContact 409 then getContact hit: continues and sends", async () => {
    const { mock, deps } = setup([NOT_FOUND, { status: 409, body: {} }, CONTACT(true), SENT]);
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/thanks");
    expect(mock.calls.map((c) => c.method)).toEqual(["GET", "POST", "GET", "POST"]);
    expect(mock.calls[3].url).toBe("https://api.resend.com/emails");
  });

  it("createContact 4xx and getContact still empty: 303 /error, no mail", async () => {
    const { mock, deps } = setup([NOT_FOUND, { status: 422, body: {} }, NOT_FOUND]);
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/error");
    expect(mock.calls).toHaveLength(3);
  });

  it("createContact 5xx: 303 /error, no second lookup", async () => {
    const { mock, deps } = setup([NOT_FOUND, { status: 500 }]);
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/error");
    expect(mock.calls).toHaveLength(2);
  });

  it("HTML-escapes the contact id in the mail HTML (value that encodeURIComponent leaves alone)", async () => {
    const { mock, deps } = setup([{ status: 200, body: { id: "a'b(c)", email: "foo@example.com", unsubscribed: true } }, SENT]);
    await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    const mail = mock.calls[1].body as { html: string; text: string };
    expect(mail.text).toContain("id=a'b(c)&t=");
    expect(mail.html).toContain("id=a&#39;b(c)&amp;t=");
    expect(mail.html).not.toContain("a'b");
  });

  it("console.error never gets the email, IP, token or key", async () => {
    const bad: MockResponse[][] = [[{ status: 429 }], [new Error("net foo@example.com")], [CONTACT(true), { status: 500 }]];
    for (const r of bad) {
      kv = createFakeKV();
      const { deps } = setup(r);
      await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    }
    kv = createFakeKV();
    kv.get = async () => {
      throw new Error(`KV down ${IP} foo@example.com`);
    };
    await signup(signupReq({ email: "foo@example.com" }), makeEnv(), setup([CONTACT(true)]).deps);
    expect(errorSpy).toHaveBeenCalled();
    const dump = JSON.stringify(errorSpy.mock.calls);
    for (const secret of ["foo@example.com", "foo%40", IP, API_KEY, SECRET, "c1"]) expect(dump).not.toContain(secret);
  });
});

describe("handleSignup: double submit (KV 1 write/s per key)", () => {
  const sentMails = (mock: ReturnType<typeof setup>["mock"]) =>
    mock.calls.filter((c) => c.method === "POST" && c.url.endsWith("/emails"));

  it("two POSTs in the same second: both /thanks, one mail", async () => {
    const { mock, deps } = setup([NOT_FOUND, CREATED, SENT, CONTACT(true)]);
    const first = await handleSignup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    const second = await handleSignup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    expectRedirect(first, "/thanks");
    expectRedirect(second, "/thanks");
    expect(sentMails(mock)).toHaveLength(1);
    // The refused IP-key put is logged with a fixed label and the error name only.
    expect(errorSpy.mock.calls).toEqual([["kv put refused", "Error"]]);
  });

  it("stale KV reads (second POST sees no count): both /thanks, one mail", async () => {
    const { mock, deps } = setup([NOT_FOUND, CREATED, SENT, CONTACT(true), SENT]);
    kv.get = (async () => null) as unknown as FakeKV["get"]; // an edge location that has not seen the first writes
    const first = await handleSignup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    const second = await handleSignup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    expectRedirect(first, "/thanks");
    expectRedirect(second, "/thanks");
    expect(sentMails(mock)).toHaveLength(1);
    // The second POST's IP-key put is refused, so it stops there (no contact lookup, no mail key).
    // No key, IP or email in the log.
    expect(errorSpy.mock.calls).toEqual([["kv put refused", "Error"]]);
    const dump = JSON.stringify(errorSpy.mock.calls);
    for (const secret of ["foo@example.com", "foo%40", IP, "ip:", "mail:", "429"]) expect(dump).not.toContain(secret);
  });

  it("a burst from one IP with different addresses cannot pass the IP limit through refused writes", async () => {
    const { mock, deps } = setup([NOT_FOUND, CREATED, SENT]);
    // Same second: after the first request, every IP-key write is refused (429).
    for (let i = 0; i < 8; i++) {
      expectRedirect(await handleSignup(signupReq({ email: `v${i}@example.com` }), makeEnv(), deps), "/thanks");
    }
    expect(sentMails(mock)).toHaveLength(1);
  });

  it("a KV write error other than the rate limit fails closed: /error", async () => {
    const { mock, deps } = setup([CONTACT(true), SENT]);
    kv.put = async () => {
      throw new Error("KV PUT failed: 503 unavailable");
    };
    expectRedirect(await handleSignup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/error");
    expect(mock.calls).toHaveLength(0);
  });

  it("a KV read failure still fails closed: /error", async () => {
    const { deps } = setup([CONTACT(true), SENT]);
    kv.get = async () => {
      throw new Error("KV down");
    };
    expectRedirect(await handleSignup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/error");
  });
});

describe("handleSignup: response timing (I1)", () => {
  const MIN = 1500;

  it("every /thanks path waits for the 1500 ms floor", async () => {
    const run = async (responses: MockResponse[], fields: Record<string, string>, ip = IP) => {
      kv = createFakeKV();
      const { deps, sleeps } = setup(responses);
      const res = await signup(signupReq(fields, ip), makeEnv(), deps);
      expectRedirect(res, "/thanks");
      return sleeps;
    };
    expect(await run([SENT], { email: "foo@example.com", gc_hp: "x" })).toEqual([MIN]);
    expect(await run([CONTACT(false)], { email: "foo@example.com" })).toEqual([MIN]);
    expect(await run([CONTACT(true), SENT], { email: "foo@example.com" })).toEqual([MIN]);
    expect(await run([NOT_FOUND, CREATED, SENT], { email: "foo@example.com" })).toEqual([MIN]);
  });

  it("IP-throttled and mail-throttled /thanks wait too", async () => {
    const { deps, sleeps } = setup([CONTACT(true), SENT, CONTACT(true)]);
    await signup(signupReq({ email: "foo@example.com" }, "10.0.0.1"), makeEnv(), deps);
    sleeps.length = 0;
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }, "10.0.0.2"), makeEnv(), deps), "/thanks");
    expect(sleeps).toEqual([MIN]);
    sleeps.length = 0;
    for (let i = 0; i < 5; i++) await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    sleeps.length = 0;
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps), "/thanks");
    expect(sleeps).toEqual([MIN]);
  });

  it("waits only for the remainder of the floor", async () => {
    const { deps, sleeps } = setup([CONTACT(false)]);
    let t = START_MS;
    deps.now = () => (t += 400);
    await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThan(0);
    expect(sleeps[0]).toBeLessThan(MIN);
  });

  it("does not wait when the floor has already passed", async () => {
    const { deps, sleeps } = setup([CONTACT(false)]);
    let t = START_MS;
    deps.now = () => (t += 2000);
    await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    expect(sleeps).toEqual([]);
  });

  it("/invalid and /error do not wait", async () => {
    const a = setup([SENT]);
    expectRedirect(await signup(signupReq({ email: "nope" }), makeEnv(), a.deps), "/invalid");
    const b = setup([{ status: 500 }]);
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }), makeEnv(), b.deps), "/error");
    expect(a.sleeps).toEqual([]);
    expect(b.sleeps).toEqual([]);
  });
});

describe("handleSignup: abuse limits (M2)", () => {
  const mails = (mock: { calls: { url: string }[] }) => mock.calls.filter((c) => c.url.endsWith("/emails")).length;

  it("daily cap: 3 mails per address per 24 h, then /thanks without a mail; resets after the window", async () => {
    const script: MockResponse[] = [];
    for (let i = 0; i < 6; i++) script.push(CONTACT(true), SENT);
    const s = setup(script);
    for (let i = 0; i < 3; i++) {
      expectRedirect(await signup(signupReq({ email: "foo@example.com" }, `10.0.1.${i}`), makeEnv(), s.deps), "/thanks");
      nowMs += 601_000;
    }
    expect(mails(s.mock)).toBe(3);
    const fourth = setup([CONTACT(true), SENT]);
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }, "10.0.1.9"), makeEnv(), fourth.deps), "/thanks");
    expect(mails(fourth.mock)).toBe(0);
    expect(fourth.sleeps).toEqual([1500]);
    nowMs += 86_400_000;
    const fifth = setup([CONTACT(true), SENT]);
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }, "10.0.1.10"), makeEnv(), fifth.deps), "/thanks");
    expect(mails(fifth.mock)).toBe(1);
  });

  it("send failure releases both mail throttle keys (the failure does not count against the daily cap)", async () => {
    const script: MockResponse[] = [CONTACT(true), { status: 500 }];
    for (let i = 0; i < 4; i++) script.push(CONTACT(true), SENT);
    const { mock, deps } = setup(script);
    deps.sleep = async (ms: number) => kv.advance(ms / 1000); // real time passes while the handler waits
    expectRedirect(await signup(signupReq({ email: "foo@example.com" }, "10.0.2.0"), makeEnv(), deps), "/error");
    for (let i = 1; i <= 4; i++) {
      nowMs += 601_000;
      expectRedirect(await signup(signupReq({ email: "foo@example.com" }, `10.0.2.${i}`), makeEnv(), deps), "/thanks");
    }
    // 1 failed + 3 sent; the 4th success attempt is blocked by the daily cap.
    expect(mails(mock)).toBe(4);
  });

  it("IPv6 clients share one IP bucket per /64", async () => {
    const { mock, deps } = setup([CONTACT(false)]);
    const addrs = [
      "2001:db8:1:2::1",
      "2001:0db8:0001:0002:ffff:ffff:ffff:ffff",
      "2001:DB8:1:2:aaaa::5",
      "2001:db8:1:2:0:0:0:9",
      "2001:db8:1:2::abcd",
      "2001:db8:1:2::7",
    ];
    for (const ip of addrs) await signup(signupReq({ email: "foo@example.com" }, ip), makeEnv(), deps);
    expect(mock.calls).toHaveLength(5);
    // A different /64 has its own bucket.
    await signup(signupReq({ email: "foo@example.com" }, "2001:db8:1:3::1"), makeEnv(), deps);
    expect(mock.calls).toHaveLength(6);
  });

  it("IPv4 addresses keep one bucket each", async () => {
    const { mock, deps } = setup([CONTACT(false)]);
    for (let i = 0; i < 6; i++) await signup(signupReq({ email: "foo@example.com" }, "198.51.100.4"), makeEnv(), deps);
    expect(mock.calls).toHaveLength(5);
    await signup(signupReq({ email: "foo@example.com" }, "198.51.100.5"), makeEnv(), deps);
    expect(mock.calls).toHaveLength(6);
  });

  it("IPv4-mapped IPv6 uses the IPv4 address as its bucket", async () => {
    const { mock, deps } = setup([CONTACT(false)]);
    for (let i = 0; i < 6; i++) await signup(signupReq({ email: "foo@example.com" }, "::ffff:198.51.100.4"), makeEnv(), deps);
    expect(mock.calls).toHaveLength(5);
    await signup(signupReq({ email: "foo@example.com" }, "::ffff:198.51.100.5"), makeEnv(), deps);
    expect(mock.calls).toHaveLength(6);
  });

  it.each([
    ["::ffff:c633:6404", "::ffff:c633:6405"],
    ["::FFFF:C633:6404", "::ffff:198.51.100.5"],
    ["0:0:0:0:0:ffff:c633:6404", "198.51.100.5"],
    ["::ffff:198.51.100.4", "::ffff:c633:6405"],
  ])("IPv4-mapped IPv6 in hex form (%s) buckets by the embedded IPv4", async (mapped, other) => {
    const { mock, deps } = setup([CONTACT(false)]);
    // Mixed forms of 198.51.100.4 share one bucket with the plain IPv4 form.
    for (let i = 0; i < 3; i++) await signup(signupReq({ email: "foo@example.com" }, mapped), makeEnv(), deps);
    for (let i = 0; i < 3; i++) await signup(signupReq({ email: "foo@example.com" }, "198.51.100.4"), makeEnv(), deps);
    expect(mock.calls).toHaveLength(5);
    // A different embedded IPv4 has its own bucket.
    await signup(signupReq({ email: "foo@example.com" }, other), makeEnv(), deps);
    expect(mock.calls).toHaveLength(6);
  });
});

describe("handleSignup: failure log names the stage (M5)", () => {
  const labels = () => errorSpy.mock.calls.map((c: unknown[]) => c.slice(1).join(" ").trim());

  it("missing env value, missing API key, KV, bad secret and Resend each log a different label; no PII", async () => {
    const { deps } = setup([CONTACT(true), { status: 503 }]);
    await signup(signupReq({ email: "foo@example.com" }), makeEnv({ FROM_EMAIL: undefined }), deps);
    await signup(signupReq({ email: "foo@example.com" }), makeEnv({ RESEND_API_KEY: undefined }), deps);
    kv = createFakeKV();
    kv.get = async () => {
      throw new Error("KV down");
    };
    await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    kv = createFakeKV();
    await signup(signupReq({ email: "foo@example.com" }), makeEnv({ CONFIRM_SECRET: "c2hvcnQ=" }), deps);
    kv = createFakeKV();
    await signup(signupReq({ email: "foo@example.com" }), makeEnv(), deps);
    expect(labels()).toEqual([
      "env FROM_EMAIL",
      "env RESEND_API_KEY",
      "kv",
      "secret",
      "ResendError 503",
    ]);
  });
});

describe("handleConfirm", () => {
  const url = (q: string) => `${SITE}/api/confirm${q}`;
  const token = (id = "c1", exp = START_MS / 1000 + TOKEN_TTL_SEC) => signToken(id, exp, SECRET);
  const postReq = (fields: Record<string, string>) =>
    new Request(url(""), { method: "POST", body: new URLSearchParams(fields) });

  it("GET with a valid id and token: 200 HTML page, no network call (review 1)", async () => {
    const { mock, deps } = setup([{ status: 200, body: {} }]);
    const t = await token();
    const res = await handleConfirm(new Request(url(`?id=c1&t=${t}`)), makeEnv(), deps);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expectHeaders(res);
    // The CSP comes from functions/api/_middleware.ts (test/middleware.test.ts).
    const html = await res.text();
    expect(html).toContain('<form method="post" action="/api/confirm">');
    expect(html).toContain(`name="t" value="${t}"`);
    expect(html).toContain("Confirm my signup");
    expect(mock.calls).toHaveLength(0);
  });

  it("POST with a valid id and token: PATCH subscribed, 303 /confirmed", async () => {
    const { mock, deps } = setup([{ status: 200, body: { id: "c1" } }]);
    const res = await handleConfirm(postReq({ id: "c1", t: await token() }), makeEnv(), deps);
    expectRedirect(res, "/confirmed");
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0].method).toBe("PATCH");
    expect(mock.calls[0].url).toBe("https://api.resend.com/contacts/c1");
    expect(mock.calls[0].body).toEqual({ unsubscribed: false });
  });

  it("GET or POST with missing, bad or expired token: 303 /link-invalid, no network call", async () => {
    const { mock, deps } = setup([{ status: 200, body: {} }]);
    const good = await token();
    const expired = await token("c1", START_MS / 1000 - 1);
    const other = await token("c2");
    const cases: Request[] = [
      new Request(url("")),
      new Request(url("?id=c1")),
      new Request(url(`?t=${good}`)),
      new Request(url("?id=c1&t=garbage")),
      new Request(url(`?id=c1&t=${expired}`)),
      new Request(url(`?id=c1&t=${other}`)),
      postReq({}),
      postReq({ id: "c1" }),
      postReq({ id: "c1", t: expired }),
      postReq({ id: "c1", t: other }),
      new Request(url(""), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "c1", t: good }) }),
    ];
    for (const req of cases) expectRedirect(await handleConfirm(req, makeEnv(), deps), "/link-invalid");
    expect(mock.calls).toHaveLength(0);
  });

  it("POST ResendError (404 on PATCH included) or network failure: 303 /error", async () => {
    for (const r of [{ status: 404 }, { status: 500 }, new Error("down")] as MockResponse[]) {
      const { deps } = setup([r]);
      expectRedirect(await handleConfirm(postReq({ id: "c1", t: await token() }), makeEnv(), deps), "/error");
    }
  });

  it("missing CONFIRM_SECRET: 303 /error", async () => {
    const { deps } = setup([{ status: 200, body: {} }]);
    const t = await token();
    expectRedirect(await handleConfirm(new Request(url(`?id=c1&t=${t}`)), makeEnv({ CONFIRM_SECRET: undefined }), deps), "/error");
  });

  it("malformed or missing CONFIRM_SECRET: GET and POST give 303 /error, not /link-invalid (M3)", async () => {
    const { deps } = setup([{ status: 200, body: {} }]);
    const t = await token();
    for (const secret of ["c2hvcnQ=", "!!not base64!!", "", undefined]) {
      const env = makeEnv({ CONFIRM_SECRET: secret });
      expectRedirect(await handleConfirm(new Request(url(`?id=c1&t=${t}`)), env, deps), "/error");
      expectRedirect(await handleConfirm(postReq({ id: "c1", t }), env, deps), "/error");
    }
  });

  it("missing RESEND_API_KEY: 303 /error on confirm (M4)", async () => {
    const { mock, deps } = setup([{ status: 200, body: {} }]);
    const res = await handleConfirm(postReq({ id: "c1", t: await token() }), makeEnv({ RESEND_API_KEY: undefined }), deps);
    expectRedirect(res, "/error");
    expect(mock.calls).toHaveLength(0);
    expect(errorSpy.mock.calls[0].slice(1).join(" ")).toBe("env RESEND_API_KEY");
  });

  it("GET page escapes id and t, has no script", async () => {
    const { deps } = setup([{ status: 200, body: {} }]);
    const id = `a"><i>&'`;
    const t = await token(id);
    const res = await handleConfirm(new Request(url(`?id=${encodeURIComponent(id)}&t=${t}`)), makeEnv(), deps);
    const html = await res.text();
    expect(html).toContain(`value="a&quot;&gt;&lt;i&gt;&amp;&#39;"`);
    expect(html).not.toContain("<i>");
  });
});

describe("confirmPage", () => {
  it("escapes id and t, links the stylesheet, has no script", () => {
    const html = confirmPage(`"><script>x</script>`, `'&<`);
    expect(html).not.toContain("<script");
    expect(html).toContain("&quot;&gt;&lt;script&gt;");
    expect(html).toContain("&#39;&amp;&lt;");
    expect(html).toContain('<link rel="stylesheet" href="/style.css">');
    expect(html).toContain('name="id"');
    expect(html).toContain('type="hidden"');
  });

  it("has the same skip link, brand header and footer as the static pages", () => {
    const html = confirmPage("c1", "t");
    expect(html).toContain('<a class="skip" href="#main">Skip to content</a>');
    expect(html).toContain('<header class="top">');
    expect(html).toContain('<a class="brand" href="/" aria-label="GateCanary, home">');
    expect(html).toContain('<a class="btn" href="/#join">Join the beta</a>');
    expect(html).toContain('<main id="main" class="result">');
    expect(html).toContain("You will get beta invites, product news and occasional requests for feedback or design partners. Unsubscribe in one click.");
    expect(html).toContain('<footer class="site-foot">');
    expect(html).toContain("© 2026 GateCanary. All rights reserved.");
    for (const href of ["/about", "/contact", "/privacy"]) expect(html).toContain(`href="${href}"`);
  });
});
