import { describe, expect, it } from "vitest";
import { normalizeEmail } from "../src/email";

describe("normalizeEmail", () => {
  it("trims and lower-cases the whole address", () => {
    expect(normalizeEmail("  Foo@Example.COM ")).toBe("foo@example.com");
  });

  it("accepts plus tags, dots and subdomains", () => {
    expect(normalizeEmail("first.last+tag@sub.example.co.uk")).toBe(
      "first.last+tag@sub.example.co.uk",
    );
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
    ["255-character address", `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(58)}.com`],
    ["65-character local part", `${"a".repeat(65)}@example.com`],
  ])("returns null for %s", (_name, raw) => {
    expect(normalizeEmail(raw)).toBeNull();
  });
});
