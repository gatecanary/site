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
    ["legal basis", "Art. 6(1)(a)"],
    ["withdraw consent", "withdraw"],
    ["rights", "data portability"],
    ["complaint", "data protection authority"],
    ["transfers", "United States"],
    ["no automated decisions", "automated decisions"],
  ])("states %s", (_name, text) => {
    expect(html).toContain(text);
  });
});
