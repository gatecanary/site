import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Vitest runs from the repo root.
const css: string = readFileSync("public/style.css", "utf8");

const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";

function color(name: string): string {
  const m = new RegExp(`--${name}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(root);
  if (!m) throw new Error(`--${name} is not a 6-digit hex color in :root`);
  return m[1];
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const pairs: [string, string][] = [
  ["fg", "bg"],
  ["accent", "bg"],
  ["muted", "bg"],
  ["accent-fg", "accent"],
  ["term-fg", "term-bg"],
  ["caught", "term-bg"],
  ["missed", "term-bg"],
  ["masked", "term-bg"],
  ["blind", "term-bg"],
];

describe("WCAG AA contrast (text and links >= 4.5:1)", () => {
  it.each(pairs)("--%s on --%s", (fg, bg) => {
    expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it("the input border (--field-border) is >= 3:1 on --bg (UI component)", () => {
    expect(contrast(color("field-border"), color("bg"))).toBeGreaterThanOrEqual(3);
  });
});
