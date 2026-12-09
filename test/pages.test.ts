import { readFileSync } from "node:fs";
import { HtmlValidate } from "html-validate";
import { describe, expect, it } from "vitest";
import { confirmPage } from "../src/confirm-page";

// The confirm page is built by a Function, so `npm run lint:html` does not see it.
describe("confirm page markup", () => {
  it("passes html-validate with the same rules as the static pages", async () => {
    const validator = new HtmlValidate({ extends: ["html-validate:recommended", "html-validate:a11y"] });
    const report = await validator.validateString(confirmPage("abc", "t.o&k\"en"));
    const messages = report.results.flatMap((r) => r.messages.map((m) => `${m.ruleId}: ${m.message}`));
    expect(messages).toEqual([]);
  });
});

// GDPR Art. 13 items the privacy page must carry (review I2).
describe("privacy page", () => {
  const html = readFileSync("public/privacy.html", "utf8");
  it.each([
    ["controller", "Anas El Husseini"],
    ["controller country", "Anas El Husseini, Lebanon (founder of gatecanary)"],
    ["legitimate interest", "legitimate interest (GDPR Art. 6(1)(f))"],
    ["voluntary provision", "Giving your email address is voluntary."],
    ["pseudonymised keys", "pseudonymised, not anonymous"],
    ["throttle lifetimes", "10 minutes"],
    ["recipient: email provider", "the founder's email provider"],
    ["last updated", "Last updated: 2026-12-09"],
    ["legal basis", "Art. 6(1)(a)"],
    ["withdraw consent", "withdraw"],
    ["rights", "data portability"],
    ["complaint", "data protection authority"],
    ["transfers", "United States"],
    ["no automated decisions", "automated decisions"],
  ])("states %s", (_name, text) => {
    expect(html).toContain(text);
  });
  it("names no EU representative, postal address or specific transfer safeguard", () => {
    expect(html).not.toMatch(/representative|Standard Contractual|Privacy Framework|SCC/);
  });
});

describe("landing page copy", () => {
  const html = readFileSync("public/index.html", "utf8");
  it("has the new headline", () => {
    expect(html).toContain("Prove every CI gate can fail.");
  });
  it("states the pain first in the sub", () => {
    expect(html).toContain("stays green on broken code protects nothing");
  });
  it("has exactly one signup form, the hero one", () => {
    expect(html.match(/<form /g)).toHaveLength(1);
    expect(html).toContain('id="join"');
    expect(html).toContain("Free waitlist. No card. Members get early access.");
  });
  it.each(["< 1 s", "~1 min", "0 lines", "0 changes",
    "Measured with the alpha on our 7 test repos. Large repos take longer."])("shows %s", (t) => {
    expect(html).toContain(t.replace("<", "&lt;"));
  });
  it("explains drift alerts in the Team beta section", () => {
    expect(html).toContain('id="beta"');
    expect(html).toContain("stops failing on bad code");
  });
  it("has no price and no free/open-source CLI pitch", () => {
    expect(html).not.toMatch(/\$\d|per repo a month|open[- ]source|alpha CLI/i);
    expect(html).not.toMatch(/\bMIT\b/);
  });
  it("has no inline styles or scripts (CSP)", () => {
    expect(html).not.toMatch(/<style|style=|<script/);
  });
});
