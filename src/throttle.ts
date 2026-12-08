/**
 * Best-effort counter in Workers KV (reads and writes are not atomic, so two
 * parallel requests can both pass). Returns true while the count, including
 * this call, is at most `limit`. The count expires `windowSec` seconds after
 * the last counted call; calls over the limit are not written, so they do
 * not extend the window.
 */
export async function allow(
  kv: KVNamespace,
  key: string,
  limit: number,
  windowSec: number,
): Promise<boolean> {
  const count = Number((await kv.get(key)) ?? 0);
  if (count >= limit) return false;
  await kv.put(key, String(count + 1), { expirationTtl: windowSec });
  return true;
}

/** `prefix:` + lower-case hex SHA-256 of `value`; keeps raw emails and IPs out of KV keys. */
export async function hashKey(prefix: string, value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}:${hex}`;
}
