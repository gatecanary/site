import { describe, expect, it } from "vitest";
import { allow, hashKey } from "../src/throttle";
import { createFakeKV } from "./fakes";

describe("allow", () => {
  it("limit 1: first true, second false", async () => {
    const kv = createFakeKV();
    expect(await allow(kv, "k", 1, 600)).toBe(true);
    expect(await allow(kv, "k", 1, 600)).toBe(false);
  });

  it("allows up to the limit, then blocks", async () => {
    const kv = createFakeKV();
    const results = [];
    for (let i = 0; i < 7; i++) results.push(await allow(kv, "ip", 5, 600));
    expect(results).toEqual([true, true, true, true, true, false, false]);
  });

  it("starts a new window once the TTL ran out", async () => {
    const kv = createFakeKV();
    expect(await allow(kv, "k", 1, 600)).toBe(true);
    kv.advance(599);
    expect(await allow(kv, "k", 1, 600)).toBe(false);
    kv.advance(1);
    expect(await allow(kv, "k", 1, 600)).toBe(true);
  });

  it("blocked calls do not extend the window", async () => {
    const kv = createFakeKV();
    await allow(kv, "k", 1, 600);
    kv.advance(300);
    expect(await allow(kv, "k", 1, 600)).toBe(false);
    kv.advance(300);
    expect(await allow(kv, "k", 1, 600)).toBe(true);
  });

  it("keeps keys apart", async () => {
    const kv = createFakeKV();
    expect(await allow(kv, "a", 1, 600)).toBe(true);
    expect(await allow(kv, "b", 1, 600)).toBe(true);
  });
});

describe("hashKey", () => {
  it("is prefix:hex(SHA-256) without the raw value", async () => {
    const key = await hashKey("email", "a@b.co");
    expect(key).toMatch(/^email:[0-9a-f]{64}$/);
    expect(key).not.toContain("@");
  });

  it("is stable and differs per value and prefix", async () => {
    expect(await hashKey("email", "a@b.co")).toBe(await hashKey("email", "a@b.co"));
    expect(await hashKey("email", "a@b.co")).not.toBe(await hashKey("email", "c@b.co"));
    expect(await hashKey("email", "a@b.co")).not.toBe(await hashKey("ip", "a@b.co"));
  });
});
