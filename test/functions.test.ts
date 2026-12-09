import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestGet, onRequestPost as confirmPost } from "../functions/api/confirm";
import { onRequestPost as waitlistPost } from "../functions/api/waitlist";
import { signToken } from "../src/token";
import { createFakeKV } from "./fakes";

// The Pages Function files only wire deps (real Resend client, Date.now, real sleep) into the
// handlers. These tests call them with a minimal context and a stubbed global fetch: no network.

const SECRET = btoa("0123456789abcdef0123456789abcdef");
const API_KEY = "re_test_key_do_not_leak";
const SITE = "https://gatecanary.dev";

const env = () => ({
  RESEND_API_KEY: API_KEY,
  RESEND_AUDIENCE_ID: "aud-1",
  CONFIRM_SECRET: SECRET,
  SITE_URL: SITE,
  FROM_EMAIL: "gatecanary <beta@gatecanary.dev>",
  WAITLIST_KV: createFakeKV(),
});

// The Functions runtime passes more fields; the wrappers read only request and env.
const ctx = (request: Request) => ({ request, env: env() }) as never;

type Call = { method: string; url: string; auth: string | null };
let calls: Call[];

function stubFetch(responder: (url: URL, method: string) => { status: number; body?: unknown }) {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({ method, url: url.href, auth: new Headers(init?.headers).get("Authorization") });
    const r = responder(url, method);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
  });
}

const redirectTo = (res: Response, path: string) => {
  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe(path);
};

beforeEach(() => stubFetch(() => ({ status: 500 })));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("functions/api/waitlist onRequestPost", () => {
  it("invalid email: 303 /invalid, no Resend call", async () => {
    const req = new Request(`${SITE}/api/waitlist`, { method: "POST", body: new URLSearchParams({ email: "nope" }) });
    redirectTo(await waitlistPost(ctx(req)), "/invalid");
    expect(calls).toHaveLength(0);
  });

  it("valid email: wires the Resend client (key, global fetch) and returns 303 /thanks", async () => {
    stubFetch((url, method) => {
      if (method === "GET" && url.pathname.startsWith("/contacts/")) return { status: 404 };
      if (url.pathname === "/contacts") return { status: 200, body: { id: "c1" } };
      return { status: 200, body: { id: "mail" } };
    });
    // The handler pads /thanks to a minimum time with the real sleep: skip the wait.
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const req = new Request(`${SITE}/api/waitlist`, {
      method: "POST",
      headers: { "CF-Connecting-IP": "203.0.113.7" },
      body: new URLSearchParams({ email: "foo@example.com" }),
    });
    const pending = waitlistPost(ctx(req));
    await vi.advanceTimersByTimeAsync(5_000);
    redirectTo(await pending, "/thanks");
    expect(calls.map((c) => `${c.method} ${new URL(c.url).origin}${new URL(c.url).pathname}`)).toEqual([
      "GET https://api.resend.com/contacts/foo%40example.com",
      "POST https://api.resend.com/contacts",
      "POST https://api.resend.com/emails",
    ]);
    for (const c of calls) expect(c.auth).toBe(`Bearer ${API_KEY}`);
  });

  it("a Resend failure: 303 /error", async () => {
    stubFetch(() => ({ status: 503 }));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const req = new Request(`${SITE}/api/waitlist`, {
        method: "POST",
        body: new URLSearchParams({ email: "foo@example.com" }),
      });
      redirectTo(await waitlistPost(ctx(req)), "/error");
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("functions/api/confirm", () => {
  it("GET with a bad token: 303 /link-invalid, no Resend call", async () => {
    const req = new Request(`${SITE}/api/confirm?id=c1&t=bad`);
    redirectTo(await onRequestGet(ctx(req)), "/link-invalid");
    expect(calls).toHaveLength(0);
  });

  it("POST with a bad token: 303 /link-invalid", async () => {
    const req = new Request(`${SITE}/api/confirm`, { method: "POST", body: new URLSearchParams({ id: "c1", t: "bad" }) });
    redirectTo(await confirmPost(ctx(req)), "/link-invalid");
    expect(calls).toHaveLength(0);
  });

  it("GET with a valid token: 200 confirm page (verifies with env.CONFIRM_SECRET and Date.now)", async () => {
    const t = await signToken("c1", Math.floor(Date.now() / 1000) + 600, SECRET);
    const res = await onRequestGet(ctx(new Request(`${SITE}/api/confirm?id=c1&t=${t}`)));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(calls).toHaveLength(0);
  });

  it("POST with a valid token: wires the Resend client and 303s to /confirmed", async () => {
    stubFetch((url, method) =>
      method === "GET" && url.pathname === "/contacts/c1/segments"
        ? { status: 200, body: { object: "list", data: [{ id: "aud-1" }], has_more: false } }
        : { status: 200, body: { id: "c1" } },
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const t = await signToken("c1", Math.floor(Date.now() / 1000) + 600, SECRET);
    const req = new Request(`${SITE}/api/confirm`, { method: "POST", body: new URLSearchParams({ id: "c1", t }) });
    const pending = confirmPost(ctx(req));
    await vi.advanceTimersByTimeAsync(5_000);
    const res = await pending;
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/confirmed");
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "GET /contacts/c1/segments",
      "PATCH /contacts/c1",
    ]);
    for (const c of calls) {
      expect(new URL(c.url).origin).toBe("https://api.resend.com");
      expect(c.auth).toBe(`Bearer ${API_KEY}`);
    }
  });
});
