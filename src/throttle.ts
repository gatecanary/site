import { importKey } from "./token";

type Window = { count: number; windowEnd: number };

function parseWindow(stored: string | null): Window | null {
  if (stored === null) return null;
  try {
    const v = JSON.parse(stored) as Partial<Window> | null;
    if (
      v !== null &&
      typeof v === "object" &&
      Number.isSafeInteger(v.count) &&
      (v.count as number) >= 0 &&
      Number.isSafeInteger(v.windowEnd)
    ) {
      return v as Window;
    }
  } catch {
    // fall through: an unreadable value means no window
  }
  return null;
}

// Workers KV rejects an `expiration` less than 60 s ahead.
const KV_MIN_LEAD_SEC = 60;

/**
 * Best-effort fixed-window counter in Workers KV (reads and writes are not
 * atomic, so two parallel requests can both pass). `nowSec` is the current
 * Unix time in whole seconds. Returns true while the count, including this
 * call, is at most `limit`.
 *
 * The first allowed call opens a window that ends at `nowSec + windowSec`;
 * later calls keep that end, so a slow trickle is never blocked below the rate.
 * Calls over the limit write nothing. A missing, expired or unreadable stored
 * value starts a fresh window.
 *
 * A failed `get` always throws (fail closed). A failed `put` after a successful
 * `get` is the KV write rate limit (about 1 write per second per key, error 429):
 * another request is writing this key right now. `onPutError` is then returned
 * (true: let this call through, false: block it). Without `onPutError` the error
 * is thrown. Callers must catch what is thrown and map it to /error with a fixed
 * message; they must not leak the error text.
 */
export async function allow(
  kv: KVNamespace,
  key: string,
  limit: number,
  windowSec: number,
  nowSec: number,
  onPutError?: boolean,
): Promise<boolean> {
  if (!Number.isSafeInteger(nowSec)) throw new Error("invalid nowSec");
  if (!Number.isSafeInteger(windowSec) || windowSec <= 0) throw new Error("invalid windowSec");
  const stored = parseWindow(await kv.get(key));
  const current = stored !== null && stored.windowEnd > nowSec ? stored : null;
  if (current !== null && current.count >= limit) return false;
  const next: Window = current
    ? { count: current.count + 1, windowEnd: current.windowEnd }
    : { count: 1, windowEnd: nowSec + windowSec };
  // The stored windowEnd decides the window. The KV expiry is only cleanup, so
  // it may be later than windowEnd when KV would reject an earlier time.
  try {
    await kv.put(key, JSON.stringify(next), {
      expiration: Math.max(next.windowEnd, nowSec + KV_MIN_LEAD_SEC),
    });
  } catch (error) {
    if (onPutError === undefined) throw error;
    // Fixed label and error name only: never the key, the message or request data.
    console.error("kv put refused", error instanceof Error ? error.name : "unknown");
    return onPutError;
  }
  return true;
}

/**
 * `prefix:` + lower-case hex HMAC-SHA-256(secret, prefix + NUL + `value`). The prefix is
 * in the MAC input (domain separation), so the same value gives different keys per prefix.
 * Keeps raw emails and IPs out of KV keys, and the hash cannot be brute-forced without the secret.
 * `secret` is decoded like src/token.ts (base64, at least 32 bytes); throws otherwise.
 */
export async function hashKey(prefix: string, value: string, secret: string): Promise<string> {
  const key = await importKey(secret, "sign");
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${prefix}\0${value}`));
  const hex = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}:${hex}`;
}
