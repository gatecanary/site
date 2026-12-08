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

// Workers KV rejects an expiry less than 60 s ahead.
const KV_MIN_LEAD_SEC = 60;

// The stored windowEnd decides the window. The KV expiry is only cleanup: it is
// relative to the moment of the write (expirationTtl), so a slow request can never
// hand KV a time that is already less than 60 s ahead, and it may outlive windowEnd.
function putWindow(kv: KVNamespace, key: string, w: Window, nowSec: number): Promise<void> {
  return kv.put(key, JSON.stringify(w), {
    expirationTtl: Math.max(KV_MIN_LEAD_SEC, w.windowEnd - nowSec),
  });
}

// The KV write rate limit (about 1 write per second per key) answers 429.
function isWriteRateLimit(error: unknown): boolean {
  return error instanceof Error && /\b429\b|too many requests/i.test(error.message);
}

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
 * A failed `get` always throws (fail closed). A `put` refused by the KV write
 * rate limit (429) means another request is writing this key right now (a double
 * submit): the call is then blocked (returns false) and logged with a fixed label.
 * Any other `put` failure throws. Callers must catch what is thrown and map it to
 * /error with a fixed message; they must not leak the error text.
 */
export async function allow(
  kv: KVNamespace,
  key: string,
  limit: number,
  windowSec: number,
  nowSec: number,
): Promise<boolean> {
  return (await reserve(kv, key, limit, windowSec, nowSec)) !== null;
}

/**
 * Same as `allow`, but returns the reserved window's end (its identity) instead of
 * true, or null when blocked. Pass that end to `release` to give back this reservation.
 */
export async function reserve(
  kv: KVNamespace,
  key: string,
  limit: number,
  windowSec: number,
  nowSec: number,
): Promise<number | null> {
  if (!Number.isSafeInteger(nowSec)) throw new Error("invalid nowSec");
  if (!Number.isSafeInteger(windowSec) || windowSec <= 0) throw new Error("invalid windowSec");
  const stored = parseWindow(await kv.get(key));
  const current = stored !== null && stored.windowEnd > nowSec ? stored : null;
  if (current !== null && current.count >= limit) return null;
  const next: Window = current
    ? { count: current.count + 1, windowEnd: current.windowEnd }
    : { count: 1, windowEnd: nowSec + windowSec };
  try {
    await putWindow(kv, key, next, nowSec);
  } catch (error) {
    if (!isWriteRateLimit(error)) throw error;
    // Fixed label and error name only: never the key, the message or request data.
    console.error("kv put refused", error instanceof Error ? error.name : "unknown");
    return null;
  }
  return next.windowEnd;
}

/**
 * Gives back one call that `reserve` counted (count − 1), so a request that failed
 * after its reservation does not use up the quota. `windowEnd` is what `reserve`
 * returned: a newer window (another request's) is never touched. Nothing happens
 * when the window is gone, empty or a different one. Best effort: errors are swallowed.
 */
export async function release(kv: KVNamespace, key: string, nowSec: number, windowEnd: number): Promise<void> {
  try {
    const stored = parseWindow(await kv.get(key));
    if (stored === null || stored.windowEnd !== windowEnd || stored.windowEnd <= nowSec || stored.count <= 0) return;
    await putWindow(kv, key, { count: stored.count - 1, windowEnd: stored.windowEnd }, nowSec);
  } catch {
    // best effort: a lost release only makes the throttle stricter
  }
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
