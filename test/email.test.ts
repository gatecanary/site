import { describe, expect, it } from "vitest";
import { normalizeEmail } from "../src/email";

describe("normalizeEmail", () => {
  it("trims and lower-cases the whole address", () => {
    expect(normalizeEmail("  Foo@Example.COM ")).toBe("foo@example.com");
  });

  it("accepts ASCII K and surrounding spaces", () => {
    expect(normalizeEmail("  K@Example.com ")).toBe("k@example.com");
  });

  it("accepts plus tags, dots and subdomains", () => {
    expect(normalizeEmail("first.last+tag@sub.example.co.uk")).toBe(
      "first.last+tag@sub.example.co.uk",
    );
  });

  it("accepts all allowed local-part specials", () => {
    const address = "a.b!#$%&'*+/=?^_`{|}~-c@example.com";
    expect(normalizeEmail(address)).toBe(address);
  });

  it("accepts a 63-character domain label and hyphens inside labels", () => {
    const address = `a@${"b".repeat(63)}.x-y.example.com`;
    expect(normalizeEmail(address)).toBe(address);
  });

  it("accepts a 64-character local part", () => {
    const local = "a".repeat(64);
    expect(normalizeEmail(`${local}@example.com`)).toBe(`${local}@example.com`);
  });

  it("accepts a 254-character address", () => {
    // 64 + "@" + 63 + "." + 63 + "." + 57 + ".com" = 254
    const address = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(57)}.com`;
    expect(address.length).toBe(254);
    expect(normalizeEmail(address)).toBe(address);
  });

  it.each([
    ["empty string", ""],
    ["whitespace only", "   "],
    ["no at sign", "foo"],
    ["no domain", "foo@"],
    ["no local part", "@example.com"],
    ["domain without a dot", "foo@example"],
    ["space in local part", "a b@example.com"],
    ["space in domain", "foo@exa mple.com"],
    ["two at signs", "foo@@example.com"],
    ["empty domain label", "foo@example..com"],
    ["leading dot in domain", "foo@.example.com"],
    ["trailing dot in domain", "foo@example.com."],
    ["control character", "foo\u0007@example.com"],
    ["newline inside", "foo\n@example.com"],
    ["angle brackets (display-name form)", "evil<victim@example.com>"],
    ["quoted local part", '"a"@example.com'],
    ["comma in local part", "a,b@example.com"],
    ["parentheses in local part", "a(b)@example.com"],
    ["semicolon in local part", "a;b@example.com"],
    ["colon in local part", "a:b@example.com"],
    ["backslash in local part", "a\\b@example.com"],
    ["square brackets in local part", "a[b]@example.com"],
    ["IP-literal domain", "a@[127.0.0.1]"],
    ["double dot in local part", "a..b@example.com"],
    ["leading dot in local part", ".a@example.com"],
    ["trailing dot in local part", "a.@example.com"],
    ["domain label with leading hyphen", "a@-example.com"],
    ["domain label with trailing hyphen", "a@example-.com"],
    ["domain label with underscore", "a@a_b.example.com"],
    ["one-letter TLD", "a@example.c"],
    ["numeric TLD", "a@example.123"],
    ["64-character domain label", `a@${"b".repeat(64)}.com`],
    ["non-breaking space inside", "a\u00a0b@example.com"],
    ["DEL character", "a\u007f@example.com"],
    ["C1 control character", "a\u0085b@example.com"],
    ["non-ASCII local part", "jos\u00e9@example.com"],
    ["non-ASCII (IDN) domain", "a@b\u00fccher.example"],
    ["Kelvin sign (lower-cases to k) in local part", "\u212A@example.com"],
    ["Kelvin sign (lower-cases to k) in domain", "a@\u212Aexample.com"],
    ["Kelvin sign inside a longer local part", "a\u212Ab@example.com"],
    ["dotted capital I (lower-cases to i + combining dot)", "\u0130@example.com"],
    ["dotted capital I in domain", "a@\u0130example.com"],
    ["255-character address", `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(58)}.com`],
    ["65-character local part", `${"a".repeat(65)}@example.com`],
  ])("returns null for %s", (_name, raw) => {
    expect(normalizeEmail(raw)).toBeNull();
  });
});
