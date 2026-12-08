import { describe, expect, it } from "vitest";
import { TOKEN_TTL_SEC, signToken, verifyToken } from "../src/token";

const secret = btoa("0123456789abcdef0123456789abcdef");
const shortSecret = btoa("0123456789abcdef");
const otherSecret = btoa("fedcba9876543210fedcba9876543210");
const contactId = "b7f1c2d4-1111-4222-8333-944455556666";
const expiresAt = 1_800_000_000;

describe("TOKEN_TTL_SEC", () => {
  it("is 7 days", () => {
    expect(TOKEN_TTL_SEC).toBe(604800);
  });
});

describe("signToken", () => {
  it("has the form <expiresAt base36>.<base64url mac>", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    const [exp, mac, ...rest] = token.split(".");
    expect(rest).toEqual([]);
    expect(parseInt(exp as string, 36)).toBe(expiresAt);
    expect(mac).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("contains no +, / or =", async () => {
    for (let i = 0; i < 50; i++) {
      const token = await signToken(`${contactId}-${i}`, expiresAt + i, secret);
      expect(token).not.toMatch(/[+/=]/);
    }
  });

  it("throws on a secret whose decoded key is shorter than 32 bytes", async () => {
    await expect(signToken(contactId, expiresAt, shortSecret)).rejects.toThrow();
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 1.5, 0, -5])(
    "throws on expiresAt %s",
    async (bad) => {
      await expect(signToken(contactId, bad, secret)).rejects.toThrow();
    },
  );

  it("throws on an empty secret", async () => {
    await expect(signToken(contactId, expiresAt, "")).rejects.toThrow();
  });

  it("throws on a secret that is not valid base64", async () => {
    await expect(signToken(contactId, expiresAt, "not base64!!")).rejects.toThrow();
  });
});

describe("verifyToken", () => {
  it("accepts a fresh token (round trip)", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    expect(await verifyToken(contactId, token, expiresAt - 10, secret)).toBe(true);
  });

  it("accepts a token exactly at its expiry second", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    expect(await verifyToken(contactId, token, expiresAt, secret)).toBe(true);
  });

  it("rejects a token expired by 1 second", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    expect(await verifyToken(contactId, token, expiresAt + 1, secret)).toBe(false);
  });

  it("rejects a token for another contact id", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    expect(await verifyToken("other-id", token, expiresAt - 10, secret)).toBe(false);
  });

  it("rejects a token checked with another secret", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    expect(await verifyToken(contactId, token, expiresAt - 10, otherSecret)).toBe(false);
  });

  it("rejects a token whose MAC has one changed character (middle)", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    const i = token.indexOf(".") + 1 + 20;
    const tampered = token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1);
    expect(tampered).not.toBe(token);
    expect(await verifyToken(contactId, tampered, expiresAt - 10, secret)).toBe(false);
  });

  it("rejects a leading-zero expiry carrying the valid MAC (canonical guard)", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    const [exp, mac] = token.split(".") as [string, string];
    expect(await verifyToken(contactId, `0${exp}.${mac}`, expiresAt - 10, secret)).toBe(false);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1.5])(
    "rejects a non-integer nowSec %s",
    async (now) => {
      const token = await signToken(contactId, expiresAt, secret);
      expect(await verifyToken(contactId, token, now, secret)).toBe(false);
    },
  );

  it("rejects a secret whose decoded key is shorter than 32 bytes", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    expect(await verifyToken(contactId, token, expiresAt - 10, shortSecret)).toBe(false);
  });

  it("rejects a non-canonical MAC (same bytes, different trailing bits)", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const last = token.slice(-1);
    const base = alphabet.indexOf(last) & ~3; // the last char has 2 unused low bits
    for (let low = 0; low < 4; low++) {
      const variant = token.slice(0, -1) + alphabet[base + low];
      const expected = variant === token;
      expect(await verifyToken(contactId, variant, expiresAt - 10, secret)).toBe(expected);
    }
  });

  it("rejects a token whose expiry was extended", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    const mac = token.split(".")[1] as string;
    const forged = `${(expiresAt + 1_000_000).toString(36)}.${mac}`;
    expect(await verifyToken(contactId, forged, expiresAt + 10, secret)).toBe(false);
  });

  it.each(["", "abc", "x.y.z", "zz.", ".abc", "!!.abc", "1.2.3.4"])(
    "rejects malformed token %j",
    async (bad) => {
      expect(await verifyToken(contactId, bad, 0, secret)).toBe(false);
    },
  );

  it("rejects a non-numeric expiry", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    const mac = token.split(".")[1] as string;
    expect(await verifyToken(contactId, `not-a-number.${mac}`, 0, secret)).toBe(false);
  });

  it("returns false (does not throw) on an empty secret", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    expect(await verifyToken(contactId, token, expiresAt - 10, "")).toBe(false);
  });

  it("returns false (does not throw) on a secret that is not valid base64", async () => {
    const token = await signToken(contactId, expiresAt, secret);
    expect(await verifyToken(contactId, token, expiresAt - 10, "not base64!!")).toBe(false);
  });
});
