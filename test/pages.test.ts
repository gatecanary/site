import { readFileSync, readdirSync } from "node:fs";
import { HtmlValidate } from "html-validate";
import { describe, expect, it } from "vitest";
import { confirmPage } from "../src/confirm-page";

const pages = readdirSync("public").filter((f) => f.endsWith(".html"));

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
    ["controller country", "Anas El Husseini, Lebanon (founder of GateCanary)"],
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

describe("shared shell", () => {
  it("includes about and contact pages", () => {
    expect(pages).toEqual(expect.arrayContaining(["about.html", "contact.html", "privacy.html"]));
  });
  it.each(pages)("%s has the shared header and footer", (f) => {
    const html = readFileSync(`public/${f}`, "utf8");
    expect(html).toContain('<a class="btn" href="/#join">Join the beta</a>');
    expect(html).toContain("© 2026 GateCanary. All rights reserved.");
    for (const href of ["/about", "/contact", "/privacy"]) expect(html).toContain(`href="${href}"`);
    expect(html).not.toContain("mailto:privacy@gatecanary.dev\">privacy@gatecanary.dev</a></li>");
  });
  it.each([...pages.map((f) => `public/${f}`), "src/confirm-page.ts"])("%s spells the brand GateCanary", (p) => {
    const text = readFileSync(p, "utf8");
    expect(text).not.toMatch(/>gatecanary<|- gatecanary<\/title>|© gatecanary| gatecanary beta|of gatecanary\)/);
  });
});

describe("beta wording", () => {
  it.each([...pages.map((f) => `public/${f}`), "src/confirm-page.ts"])("%s never says paid beta", (p) => {
    expect(readFileSync(p, "utf8")).not.toMatch(/paid beta/i);
  });
});

describe("contact page", () => {
  const html = readFileSync("public/contact.html", "utf8");
  it("shows hello@ as link and text", () => {
    expect(html).toContain('<a href="mailto:hello@gatecanary.dev">hello@gatecanary.dev</a>');
  });
});

describe("about page", () => {
  const html = readFileSync("public/about.html", "utf8");
  it("names no person", () => {
    expect(html).not.toContain("Anas");
  });
});
