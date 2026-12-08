export const TOKEN_TTL_SEC = 604800;

const MIN_KEY_BYTES = 32;

const encoder = new TextEncoder();

/** Decodes the base64 secret (at least 32 bytes) into an HMAC-SHA-256 key. Throws on a bad secret. */
export async function importKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  if (secret === "") throw new Error("empty secret");
  const raw = Uint8Array.from(atob(secret), (c) => c.charCodeAt(0));
  if (raw.length < MIN_KEY_BYTES) throw new Error("secret too short");
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

function message(contactId: string, expiresAt: number): Uint8Array {
  return encoder.encode(`${contactId}.${expiresAt}`);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const standard = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(standard + "=".repeat((4 - (standard.length % 4)) % 4)), (c) =>
    c.charCodeAt(0),
  );
}

export async function signToken(
  contactId: string,
  expiresAt: number,
  secret: string,
): Promise<string> {
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) throw new Error("invalid expiresAt");
  const key = await importKey(secret, "sign");
  const mac = await crypto.subtle.sign("HMAC", key, message(contactId, expiresAt));
  return `${expiresAt.toString(36)}.${toBase64Url(new Uint8Array(mac))}`;
}

export async function verifyToken(
  contactId: string,
  token: string,
  nowSec: number,
  secret: string,
): Promise<boolean> {
  if (!Number.isInteger(nowSec)) return false;
  const match = /^([0-9a-z]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const expiresAt = parseInt(match[1] as string, 36);
  if (!Number.isSafeInteger(expiresAt) || expiresAt.toString(36) !== match[1]) return false;
  if (nowSec > expiresAt) return false;
  try {
    const key = await importKey(secret, "verify");
    const mac = fromBase64Url(match[2] as string);
    if (toBase64Url(mac) !== match[2]) return false;
    return await crypto.subtle.verify("HMAC", key, mac, message(contactId, expiresAt));
  } catch {
    return false;
  }
}
