const MAX_TOTAL = 254;
const MAX_LOCAL = 64;

// Conservative plain addr-spec only. Quoted strings, comments, display names,
// IP literals and non-ASCII (IDN) addresses are rejected on purpose, so the
// result is always a bare address that is safe to pass on as a recipient.
// Local part: dot-separated atoms, no leading, trailing or double dot.
const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
// Domain: labels of 1-63 characters [a-z0-9-], no leading or trailing hyphen.
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// Top-level domain: letters only, at least 2.
const TLD = /^[a-z]{2,}$/;

/**
 * Trim and lower-case an address. Returns null when it is not a plain
 * addr-spec: exactly one "@", local part 1-64 characters from a conservative
 * set, domain of at least two valid labels ending in a letter-only TLD, total
 * at most 254 characters.
 */
export function normalizeEmail(raw: string): string | null {
  const trimmed = raw.trim();
  // Reject non-ASCII before lower-casing: some characters lower-case into ASCII
  // (U+212A KELVIN SIGN becomes "k") and would otherwise slip through.
  if (/[^\x00-\x7f]/.test(trimmed)) return null;
  const email = trimmed.toLowerCase();
  if (email.length === 0 || email.length > MAX_TOTAL) return null;

  const parts = email.split("@");
  if (parts.length !== 2) return null;
  const [local, domain] = parts;
  if (local.length > MAX_LOCAL || !LOCAL.test(local)) return null;

  const labels = domain.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((label) => LABEL.test(label))) return null;
  if (!TLD.test(labels[labels.length - 1])) return null;

  return email;
}
