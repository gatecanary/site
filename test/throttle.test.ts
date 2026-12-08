import { describe, expect, it, vi } from "vitest";
import { allow, hashKey, release, reserve } from "../src/throttle";
import { createFakeKV } from "./fakes";

const SECRET = btoa("0123456789abcdef0123456789abcdef");
const OTHER_SECRET = btoa("fedcba9876543210fedcba9876543210");

describe("fake KV (mirrors real KV limits)", () => {
  it("throws for expirationTtl < 60 and expiration < now + 60", async () => {
    const kv = createFakeKV();
    kv.advance(1000);
    await expect(kv.put("k", "v", { expirationTtl: 59 })).rejects.toThrow();
    await expect(kv.put("k", "v", { expiration: 1059 })).rejects.toThrow();
    await kv.put("k", "v", { expirationTtl: 60 });
    await kv.put("k2", "v", { expiration: 1060 });
    expect(await kv.get("k")).toBe("v");
  });
});

describe("allow", () => {
  it("limit 1: first true, second false", async () => {
    const kv = createFakeKV();
    expect(await allow(kv, "k", 1, 600, kv.now)).toBe(true);
    expect(await allow(kv, "k", 1, 600, kv.now)).toBe(false);
  });

  it("allows up to the limit, then blocks", async () => {
    const kv = createFakeKV();
    const results = [];
    for (let i = 0; i < 7; i++) {
      results.push(await allow(kv, "ip", 5, 600, kv.now));
      kv.advance(1); // real KV allows 1 write per second per key
    }
    expect(results).toEqual([true, true, true, true, true, false, false]);
  });

  it("is a fixed window: 6 posts, one every 540 s, limit 5 / 600 s, are all allowed", async () => {
    const kv = createFakeKV();
    kv.advance(1_000_000);
    const results = [];
    for (let i = 0; i < 6; i++) {
      results.push(await allow(kv, "ip", 5, 600, kv.now));
      kv.advance(540);
    }
    // t = 0, 540, 1080, 1620, 2160, 2700. Windows: [0,600) holds t0 and t540; the next
    // opens at t1080 (ends 1680) and holds t1080 and t1620; then [2160,2760) holds the
    // last two. No window holds more than 2 posts. A sliding window (TTL refreshed on
    // each allowed call) never expires here and blocks the 6th post.
    expect(results).toEqual([true, true, true, true, true, true]);
  });

  it("6 posts inside one 600 s window: the 6th is blocked", async () => {
    const kv = createFakeKV();
    kv.advance(1_000_000);
    const results = [];
    for (let i = 0; i < 6; i++) {
      results.push(await allow(kv, "ip", 5, 600, kv.now));
      kv.advance(100);
    }
    expect(results).toEqual([true, true, true, true, true, false]);
  });

  it("later calls keep the window end set by the first call", async () => {
    const kv = createFakeKV();
    kv.advance(1_000_000);
    await allow(kv, "ip", 5, 600, kv.now); // windowEnd = start + 600
    kv.advance(300);
    await allow(kv, "ip", 5, 600, kv.now);
    kv.advance(299); // 1 s before windowEnd
    expect(await allow(kv, "ip", 1, 600, kv.now)).toBe(false); // count 2 >= 1
    expect(JSON.parse((await kv.get("ip")) as string)).toEqual({ count: 2, windowEnd: 1_000_600 });
  });

  it("starts a new window at windowEnd", async () => {
    const kv = createFakeKV();
    expect(await allow(kv, "k", 1, 600, kv.now)).toBe(true);
    kv.advance(599);
    expect(await allow(kv, "k", 1, 600, kv.now)).toBe(false);
    kv.advance(1);
    expect(await allow(kv, "k", 1, 600, kv.now)).toBe(true);
  });

  it("a new window starts even when KV still holds the old entry (clock vs. KV expiry skew)", async () => {
    const kv = createFakeKV();
    await allow(kv, "k", 1, 600, 0);
    kv.advance(1);
    // KV entry is still there (fake clock did not move) but nowSec is past windowEnd
    expect(await allow(kv, "k", 1, 600, 600)).toBe(true);
  });

  it("blocked calls do not write", async () => {
    const kv = createFakeKV();
    await allow(kv, "k", 1, 600, kv.now);
    expect(kv.puts).toBe(1);
    kv.advance(300);
    expect(await allow(kv, "k", 1, 600, kv.now)).toBe(false);
    expect(kv.puts).toBe(1);
    kv.advance(300);
    expect(await allow(kv, "k", 1, 600, kv.now)).toBe(true);
  });

  it("writes a TTL relative to the write (window end − now), never an absolute time", async () => {
    const kv = createFakeKV();
    kv.advance(5000);
    const calls: unknown[] = [];
    const spy = { ...kv, get: kv.get, put: async (k: string, v: string, o?: unknown) => { calls.push(o); return kv.put(k, v, o as never); } } as unknown as typeof kv;
    await allow(spy, "k", 5, 600, 5000);
    kv.advance(200);
    await allow(spy, "k", 5, 600, 5200);
    expect(calls).toEqual([{ expirationTtl: 600 }, { expirationTtl: 400 }]);
  });

  it("a slow request (clock read long before the write) still writes a TTL KV accepts", async () => {
    const kv = createFakeKV();
    kv.advance(5000);
    await allow(kv, "k", 5, 600, 5000); // windowEnd 5600
    kv.advance(700); // the KV clock is past windowEnd; the request still uses its old nowSec 5590
    expect(await allow(kv, "k", 5, 600, 5590)).toBe(true);
  });

  it("near the end of a window the KV expiry is pushed to 60 s, the window end stays", async () => {
    const kv = createFakeKV();
    kv.advance(5000);
    await allow(kv, "k", 5, 600, 5000); // windowEnd 5600
    kv.advance(570); // 30 s left: KV would reject expiration 5600
    expect(await allow(kv, "k", 5, 600, kv.now)).toBe(true);
    expect(JSON.parse((await kv.get("k")) as string)).toEqual({ count: 2, windowEnd: 5600 });
    kv.advance(30);
    expect(await allow(kv, "k", 2, 600, kv.now)).toBe(true); // new window
  });

  it("a window shorter than 60 s does not make KV throw", async () => {
    const kv = createFakeKV();
    kv.advance(5000);
    expect(await allow(kv, "k", 1, 30, kv.now)).toBe(true);
    kv.advance(10);
    expect(await allow(kv, "k", 1, 30, kv.now)).toBe(false);
    kv.advance(20);
    expect(await allow(kv, "k", 1, 30, kv.now)).toBe(true);
  });

  it.each(["garbage", "NaN", "{}", '{"count":"x","windowEnd":9999}', '{"count":-1,"windowEnd":9999}', '{"count":1}', "null", "3", '{"count":1.5,"windowEnd":9999}'])(
    "a stored value %j starts a fresh window",
    async (stored) => {
      const kv = createFakeKV();
      await kv.put("k", stored, { expirationTtl: 600 });
      kv.advance(1);
      expect(await allow(kv, "k", 1, 600, 0)).toBe(true);
      expect(JSON.parse((await kv.get("k")) as string)).toEqual({ count: 1, windowEnd: 600 });
      expect(await allow(kv, "k", 1, 600, 0)).toBe(false);
    },
  );

  it("rejects a non-integer clock or a non-positive window", async () => {
    const kv = createFakeKV();
    await expect(allow(kv, "k", 1, 600, 1.5)).rejects.toThrow();
    await expect(allow(kv, "k", 1, 600, Number.NaN)).rejects.toThrow();
    await expect(allow(kv, "k", 1, 0, 0)).rejects.toThrow();
  });

  it("propagates KV errors other than the write rate limit (callers map them to /error)", async () => {
    const failing = { get: async () => null, put: async () => { throw new Error("KV PUT failed: 500 Internal Error"); } } as unknown as KVNamespace;
    await expect(allow(failing, "k", 1, 600, 0)).rejects.toThrow("500");
  });

  describe("a put that throws after a successful get", () => {
    const refusing = (message: string) =>
      ({ get: async () => null, put: async () => { throw new Error(message); } }) as unknown as KVNamespace;

    it.each(["KV PUT failed: 429 Too Many Requests", "too many requests"])(
      "the write rate limit (%j) blocks the call and logs a fixed label",
      async (message) => {
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        expect(await allow(refusing(message), "k", 5, 600, 0)).toBe(false);
        expect(spy.mock.calls).toEqual([["kv put refused", "Error"]]);
        spy.mockRestore();
      },
    );

    it("any other put error throws (fail closed)", async () => {
      await expect(allow(refusing("KV PUT failed: 503 unavailable"), "k", 5, 600, 0)).rejects.toThrow("503");
    });

    it("a throwing get is never swallowed", async () => {
      const failing = { get: async () => { throw new Error("KV down"); }, put: async () => {} } as unknown as KVNamespace;
      await expect(allow(failing, "k", 5, 600, 0)).rejects.toThrow("KV down");
    });

    it("the fake KV throws on a second put to one key within 1 s, and not for another key or after 1 s", async () => {
      const kv = createFakeKV();
      await kv.put("k", "v", { expirationTtl: 60 });
      await expect(kv.put("k", "v", { expirationTtl: 60 })).rejects.toThrow("429");
      await kv.put("other", "v", { expirationTtl: 60 });
      kv.advance(1);
      await kv.put("k", "v", { expirationTtl: 60 });
    });
  });

  it("keeps keys apart", async () => {
    const kv = createFakeKV();
    expect(await allow(kv, "a", 1, 600, kv.now)).toBe(true);
    expect(await allow(kv, "b", 1, 600, kv.now)).toBe(true);
  });
});

describe("release", () => {
  it("gives back exactly one call, not the whole window", async () => {
    const kv = createFakeKV();
    let end: number | null = null;
    for (let i = 0; i < 3; i++) {
      end = await reserve(kv, "day", 3, 86400, kv.now);
      kv.advance(1);
    }
    expect(end).toBe(86400);
    await release(kv, "day", kv.now, end as number);
    expect(JSON.parse((await kv.get("day")) as string)).toEqual({ count: 2, windowEnd: 86400 });
    kv.advance(1);
    expect(await allow(kv, "day", 3, 86400, kv.now)).toBe(true);
    kv.advance(1);
    expect(await allow(kv, "day", 3, 86400, kv.now)).toBe(false);
  });

  it("never decrements a newer window (another request's reservation)", async () => {
    const kv = createFakeKV();
    kv.advance(599);
    const a = await reserve(kv, "mail", 1, 600, 0); // A's window ends at 600
    kv.advance(2); // t = 601: A's window is over
    const b = await reserve(kv, "mail", 1, 600, 601); // B opens a new window
    expect(b).toBe(1201);
    kv.advance(3);
    await release(kv, "mail", 604, a as number); // A rolls back late
    expect(JSON.parse((await kv.get("mail")) as string)).toEqual({ count: 1, windowEnd: 1201 });
  });

  it("does nothing for a missing, expired or empty window", async () => {
    const kv = createFakeKV();
    await release(kv, "none", 0, 600);
    expect(kv.puts).toBe(0);
    const end = await reserve(kv, "k", 1, 600, 0);
    kv.advance(600);
    await release(kv, "k", 600, end as number);
    expect(kv.puts).toBe(1);
  });

  it("reserve returns null when blocked", async () => {
    const kv = createFakeKV();
    expect(await reserve(kv, "k", 1, 600, 0)).toBe(600);
    kv.advance(1);
    expect(await reserve(kv, "k", 1, 600, 1)).toBeNull();
  });

  it("is best effort: KV errors are swallowed", async () => {
    const failing = { get: async () => { throw new Error("KV down"); }, put: async () => {} } as unknown as KVNamespace;
    await expect(release(failing, "k", 0, 600)).resolves.toBeUndefined();
  });
});

describe("hashKey", () => {
  it("is prefix:hex(HMAC-SHA256) without the raw value", async () => {
    const key = await hashKey("email", "a@b.co", SECRET);
    expect(key).toMatch(/^email:[0-9a-f]{64}$/);
    expect(key).not.toContain("@");
  });

  it("matches an independent HMAC-SHA256 computation", async () => {
    const raw = Uint8Array.from(atob(SECRET), (c) => c.charCodeAt(0));
    const k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("email\0a@b.co")));
    const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
    expect(await hashKey("email", "a@b.co", SECRET)).toBe(`email:${hex}`);
  });

  it("separates domains: the prefix is part of the MAC input", async () => {
    const hex = (key: string) => key.slice(key.indexOf(":") + 1);
    expect(hex(await hashKey("ip", "x", SECRET))).not.toBe(hex(await hashKey("email", "x", SECRET)));
    // the NUL separator keeps ("a", "bc") and ("ab", "c") apart
    expect(hex(await hashKey("a", "bc", SECRET))).not.toBe(hex(await hashKey("ab", "c", SECRET)));
  });

  it("is stable and differs per value, prefix and secret", async () => {
    const base = await hashKey("email", "a@b.co", SECRET);
    expect(await hashKey("email", "a@b.co", SECRET)).toBe(base);
    expect(await hashKey("email", "c@b.co", SECRET)).not.toBe(base);
    expect(await hashKey("ip", "a@b.co", SECRET)).not.toBe(base);
    expect(await hashKey("email", "a@b.co", OTHER_SECRET)).not.toBe(base);
  });

  it("is not a plain SHA-256 of the value", async () => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("a@b.co")));
    const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    expect(await hashKey("email", "a@b.co", SECRET)).not.toBe(`email:${hex}`);
  });

  it("rejects an empty, short or invalid-base64 secret like token.ts", async () => {
    await expect(hashKey("email", "a@b.co", "")).rejects.toThrow();
    await expect(hashKey("email", "a@b.co", btoa("0123456789abcdef"))).rejects.toThrow();
    await expect(hashKey("email", "a@b.co", "***not base64***")).rejects.toThrow();
  });
});
