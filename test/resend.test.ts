import { describe, expect, it, vi } from "vitest";
import { ResendError, createResend } from "../src/resend";
import { createFetchMock } from "./fakes";

const KEY = "re_test_key_123";
const AUD = "9819957b-37f8-440d-8572-2ba83b11bc9e";
const auth = { Authorization: `Bearer ${KEY}`, "User-Agent": "gatecanary-site/1.0" };

function setup(...responses: Parameters<typeof createFetchMock>[0]) {
  const mock = createFetchMock(responses);
  return { mock, resend: createResend(KEY, mock.fetch) };
}

describe("getContact", () => {
  it("GETs /contacts/<encoded email> and maps the contact", async () => {
    const { mock, resend } = setup({
      status: 200,
      body: {
        object: "contact",
        id: "c1",
        email: "a+b@example.com",
        first_name: null,
        unsubscribed: true,
        created_at: "2026-10-06 23:47:56.678+00",
      },
    });
    const contact = await resend.getContact("a+b@example.com");
    expect(contact).toEqual({
      id: "c1",
      email: "a+b@example.com",
      unsubscribed: true,
      createdAt: "2026-10-06 23:47:56.678+00",
    });
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0].method).toBe("GET");
    expect(mock.calls[0].url).toBe("https://api.resend.com/contacts/a%2Bb%40example.com");
    expect(mock.calls[0].headers).toMatchObject(auth);
  });

  it("sends no Content-Type and no body on GET", async () => {
    const { mock, resend } = setup({ status: 404 });
    await resend.getContact("a@example.com");
    expect(mock.calls[0].headers).not.toHaveProperty("Content-Type");
    expect(mock.calls[0].body).toBeUndefined();
  });

  it.each([
    ["no id", { email: "a@example.com", unsubscribed: true }],
    ["numeric id", { id: 5, email: "a@example.com" }],
    ["no email", { id: "c1" }],
    ["null body", null],
  ])("a 200 contact with %s throws ResendError status 0", async (_name, body) => {
    const { resend } = setup({ status: 200, body });
    const err = await resend.getContact("a@example.com").catch((e) => e);
    expect(err).toBeInstanceOf(ResendError);
    expect(err.status).toBe(0);
    expect(err.message).not.toContain("undefined");
  });

  it("encodes & ' % in the local part", async () => {
    const { mock, resend } = setup({ status: 404 });
    await resend.getContact("o'a&b%c@example.com");
    expect(mock.calls[0].url).toBe("https://api.resend.com/contacts/o'a%26b%25c%40example.com");
  });

  it("maps 404 to null", async () => {
    const { resend } = setup({ status: 404, body: { name: "not_found" } });
    expect(await resend.getContact("x@example.com")).toBeNull();
  });
});

describe("createContact", () => {
  it("POSTs /contacts unsubscribed, in the segment, and returns the id", async () => {
    const { mock, resend } = setup({ status: 201, body: { object: "contact", id: "new-id" } });
    expect(await resend.createContact(AUD, "a@example.com")).toBe("new-id");
    expect(mock.calls[0].method).toBe("POST");
    expect(mock.calls[0].url).toBe("https://api.resend.com/contacts");
    expect(mock.calls[0].headers).toMatchObject({ ...auth, "Content-Type": "application/json" });
    expect(mock.calls[0].body).toEqual({
      email: "a@example.com",
      unsubscribed: true,
      segments: [{ id: AUD }],
    });
  });
});

describe("createContact responses", () => {
  it.each([
    ["no id", { object: "contact" }],
    ["numeric id", { id: 7 }],
    ["null body", null],
  ])("a 2xx with %s throws ResendError status 0", async (_name, body) => {
    const { resend } = setup({ status: 201, body });
    const err = await resend.createContact(AUD, "a@example.com").catch((e) => e);
    expect(err).toBeInstanceOf(ResendError);
    expect(err.status).toBe(0);
  });
});

describe("setSubscribed", () => {
  it("PATCHes /contacts/<id> with unsubscribed = !subscribed", async () => {
    const { mock, resend } = setup({ status: 200, body: { id: "c1" } }, { status: 200, body: {} });
    await resend.setSubscribed("c1", true);
    await resend.setSubscribed("c1", false);
    expect(mock.calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ["PATCH", "https://api.resend.com/contacts/c1", { unsubscribed: false }],
      ["PATCH", "https://api.resend.com/contacts/c1", { unsubscribed: true }],
    ]);
    expect(mock.calls[0].headers).toMatchObject(auth);
  });
});

describe("sendEmail", () => {
  it("POSTs /emails with the message", async () => {
    const { mock, resend } = setup({ status: 200, body: { id: "e1" } });
    const msg = {
      from: "GateCanary <beta@gatecanary.dev>",
      to: "a@example.com",
      subject: "Confirm",
      text: "plain",
      html: "<p>html</p>",
    };
    await resend.sendEmail(msg);
    expect(mock.calls[0].method).toBe("POST");
    expect(mock.calls[0].url).toBe("https://api.resend.com/emails");
    expect(mock.calls[0].body).toEqual(msg);
    expect(mock.calls[0].headers).toMatchObject(auth);
  });
});

describe("2xx with an unreadable body", () => {
  function badJson(): typeof fetch {
    return (async () => new Response("<html>not json", { status: 200 })) as typeof fetch;
  }

  it("getContact and createContact throw ResendError status 0", async () => {
    const resend = createResend(KEY, badJson());
    for (const run of [() => resend.getContact("a@example.com"), () => resend.createContact(AUD, "a@example.com")]) {
      const err = await run().catch((e) => e);
      expect(err).toBeInstanceOf(ResendError);
      expect(err.status).toBe(0);
      expect(err.message).not.toContain("html");
    }
  });

  it("setSubscribed and sendEmail ignore the response body", async () => {
    const resend = createResend(KEY, badJson());
    await expect(resend.setSubscribed("c1", true)).resolves.toBeUndefined();
    await expect(
      resend.sendEmail({ from: "f@example.com", to: "a@example.com", subject: "s", text: "t", html: "h" }),
    ).resolves.toBeUndefined();
  });
});

describe("errors", () => {
  const msg = { from: "f@example.com", to: "a@example.com", subject: "s", text: "t", html: "h" };

  it.each([429, 500, 401, 422])("status %i throws ResendError with that status", async (status) => {
    const { resend } = setup({ status, body: { message: "nope" } });
    const err = await resend.sendEmail(msg).catch((e) => e);
    expect(err).toBeInstanceOf(ResendError);
    expect(err.status).toBe(status);
  });

  it("getContact throws on 500 (only 404 is null)", async () => {
    const { resend } = setup({ status: 500 });
    await expect(resend.getContact("a@example.com")).rejects.toMatchObject({ status: 500 });
  });

  it("createContact and setSubscribed throw on 404", async () => {
    const { resend } = setup({ status: 404 });
    await expect(resend.createContact(AUD, "a@example.com")).rejects.toMatchObject({ status: 404 });
    await expect(resend.setSubscribed("c1", true)).rejects.toMatchObject({ status: 404 });
  });

  it("a rejected fetch becomes ResendError status 0", async () => {
    const { resend } = setup(new TypeError("fetch failed for https://api.resend.com/contacts/a%40example.com"));
    const err = await resend.getContact("a@example.com").catch((e) => e);
    expect(err).toBeInstanceOf(ResendError);
    expect(err.status).toBe(0);
    expect(err.message).toBe("Resend GET /contacts/:email failed: network error or unusable response");
  });

  it("messages hold no email address and no API key", async () => {
    const cases = [
      setup({ status: 500, body: { message: "bad a@example.com" } }),
      setup(new Error(`network ${KEY} a@example.com`)),
    ];
    for (const { resend } of cases) {
      for (const run of [
        () => resend.getContact("a@example.com"),
        () => resend.createContact(AUD, "a@example.com"),
        () => resend.sendEmail({ ...msg, to: "a@example.com" }),
      ]) {
        const err = await run().catch((e) => e);
        expect(err).toBeInstanceOf(ResendError);
        expect(err.message).not.toContain("a@example.com");
        expect(err.message).not.toContain("a%40example.com");
        expect(err.message).not.toContain(KEY);
        expect(err.message).not.toContain(AUD);
      }
    }
  });

  it("message names method, path template and status", async () => {
    const { resend } = setup({ status: 429 });
    const err = await resend.setSubscribed("c1", true).catch((e) => e);
    expect(err.message).toBe("Resend PATCH /contacts/:id failed with status 429");
  });
});

describe("inSegment pagination", () => {
  const ids = Array.from({ length: 45 }, (_, i) => `seg-${i}`);
  const run = (segments: string[], target: string) => {
    const mock = createFetchMock([{ status: 200 }], { segments, segmentPageSize: 20 });
    return { mock, result: createResend(KEY, mock.fetch).inSegment("c1", target) };
  };
  const urls = (m: ReturnType<typeof createFetchMock>) => m.segmentCalls.map((c) => c.url);

  it("follows the after cursor while has_more is true", async () => {
    const { mock, result } = run(ids, "seg-44");
    expect(await result).toBe(true);
    expect(urls(mock)).toEqual([
      "https://api.resend.com/contacts/c1/segments",
      "https://api.resend.com/contacts/c1/segments?after=seg-19",
      "https://api.resend.com/contacts/c1/segments?after=seg-39",
    ]);
  });

  it("stops as soon as the segment is found", async () => {
    const { mock, result } = run(ids, "seg-3");
    expect(await result).toBe(true);
    expect(mock.segmentCalls).toHaveLength(1);
  });

  it("returns false only after the last page", async () => {
    const { mock, result } = run(ids, "missing");
    expect(await result).toBe(false);
    expect(mock.segmentCalls).toHaveLength(3);
  });

  it("a single page without has_more makes one call", async () => {
    const { mock, result } = run(["a"], "missing");
    expect(await result).toBe(false);
    expect(mock.segmentCalls).toHaveLength(1);
  });

  it("has_more with no usable cursor throws ResendError status 0 (no endless loop)", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ data: [], has_more: true }), { status: 200 })) as typeof fetch;
    const err = await createResend(KEY, fetchFn).inSegment("c1", "x").catch((e) => e);
    expect(err).toBeInstanceOf(ResendError);
    expect(err.status).toBe(0);
  });
});

describe("timeout", () => {
  // A fetch that never resolves until its signal aborts, like a hung connection.
  const hanging = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) return; // no signal: hangs forever (the test then times out)
      const fail = () => reject(signal.reason);
      if (signal.aborted) fail();
      else signal.addEventListener("abort", fail, { once: true });
    })) as typeof fetch;

  it("passes an abort signal on every Resend call", async () => {
    const signals: unknown[] = [];
    const fetchFn = (async (_i: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal);
      return new Response(JSON.stringify({ id: "x", email: "a@example.com", data: [], has_more: false }), { status: 200 });
    }) as typeof fetch;
    const r = createResend(KEY, fetchFn);
    await r.getContact("a@example.com");
    await r.createContact(AUD, "a@example.com");
    await r.inSegment("c1", AUD);
    await r.addToSegment("c1", AUD);
    await r.setSubscribed("c1", true);
    await r.sendEmail({ from: "f", to: "t", subject: "s", text: "t", html: "h" });
    expect(signals).toHaveLength(6);
    for (const s of signals) expect(s).toBeInstanceOf(AbortSignal);
  });

  it("a call that never answers fails with ResendError status 0 after the limit", async () => {
    // AbortSignal.timeout ignores fake timers: swap in a signal the test aborts itself.
    const controller = new AbortController();
    const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    try {
      const pending = createResend(KEY, hanging)
        .getContact("a@example.com")
        .catch((e) => e);
      controller.abort(new DOMException("timed out", "TimeoutError"));
      const err = await pending;
      expect(spy).toHaveBeenCalledWith(8000);
      expect(err).toBeInstanceOf(ResendError);
      expect(err.status).toBe(0);
      expect(err.message).not.toContain("a@example.com");
    } finally {
      spy.mockRestore();
    }
  });
});
