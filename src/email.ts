const MAX_TOTAL = 254;
const MAX_LOCAL = 64;

// Whitespace and control characters (C0, DEL, C1) are never valid in an address.
const FORBIDDEN = /[\s\u0000-\u001f\u007f-\u009f]/;

/**
 * Trim and lower-case an address. Returns null when it is not a plausible
 * address: exactly one "@", local part 1-64 characters, domain with a dot and
 * no empty label, total at most 254 characters, no whitespace or control
 * characters.
 */
export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_TOTAL) return null;
  if (FORBIDDEN.test(email)) return null;

  const parts = email.split("@");
  if (parts.length !== 2) return null;
  const [local, domain] = parts;
  if (local.length < 1 || local.length > MAX_LOCAL) return null;
  if (!domain.includes(".")) return null;
  if (domain.split(".").some((label) => label.length === 0)) return null;

  return email;
}
