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
  it("keeps the tagline", () => {
    expect(html).toContain("<h1>Your CI is green. Can it fail?</h1>");
  });
  it("states the pain first in the lead", () => {
    expect(html).toContain("stays green on broken code protects nothing");
  });
  it("shows the early-access note under both forms", () => {
    const note = "Waitlist members get the alpha CLI first.";
    expect(html.split(note)).toHaveLength(3);
    expect(html.split("Joining the waitlist is free. No card.")).toHaveLength(3);
  });
  it("explains drift alerts in the paid beta section", () => {
    expect(html).toContain("stops failing on bad code");
  });
});
