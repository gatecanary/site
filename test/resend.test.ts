import { describe, expect, it } from "vitest";
import { ResendError, createResend } from "../src/resend";
import { createFetchMock } from "./fakes";

const KEY = "re_test_key_123";
const AUD = "9819957b-37f8-440d-8572-2ba83b11bc9e";
const auth = { Authorization: `Bearer ${KEY}` };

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
    const contact = await resend.getContact(AUD, "a+b@example.com");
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

  it("encodes & ' % in the local part", async () => {
    const { mock, resend } = setup({ status: 404 });
    await resend.getContact(AUD, "o'a&b%c@example.com");
    expect(mock.calls[0].url).toBe("https://api.resend.com/contacts/o'a%26b%25c%40example.com");
  });

  it("maps 404 to null", async () => {
    const { resend } = setup({ status: 404, body: { name: "not_found" } });
    expect(await resend.getContact(AUD, "x@example.com")).toBeNull();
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

describe("setSubscribed", () => {
  it("PATCHes /contacts/<id> with unsubscribed = !subscribed", async () => {
    const { mock, resend } = setup({ status: 200, body: { id: "c1" } }, { status: 200, body: {} });
    await resend.setSubscribed(AUD, "c1", true);
    await resend.setSubscribed(AUD, "c1", false);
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
      from: "gatecanary <beta@gatecanary.dev>",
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
    await expect(resend.getContact(AUD, "a@example.com")).rejects.toMatchObject({ status: 500 });
  });

  it("createContact and setSubscribed throw on 404", async () => {
    const { resend } = setup({ status: 404 });
    await expect(resend.createContact(AUD, "a@example.com")).rejects.toMatchObject({ status: 404 });
    await expect(resend.setSubscribed(AUD, "c1", true)).rejects.toMatchObject({ status: 404 });
  });

  it("a rejected fetch becomes ResendError status 0", async () => {
    const { resend } = setup(new TypeError("fetch failed for https://api.resend.com/contacts/a%40example.com"));
    const err = await resend.getContact(AUD, "a@example.com").catch((e) => e);
    expect(err).toBeInstanceOf(ResendError);
    expect(err.status).toBe(0);
  });

  it("messages hold no email address and no API key", async () => {
    const cases = [
      setup({ status: 500, body: { message: "bad a@example.com" } }),
      setup(new Error(`network ${KEY} a@example.com`)),
    ];
    for (const { resend } of cases) {
      for (const run of [
        () => resend.getContact(AUD, "a@example.com"),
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
    const err = await resend.setSubscribed(AUD, "c1", true).catch((e) => e);
    expect(err.message).toBe("Resend PATCH /contacts/:id failed with status 429");
  });
});
