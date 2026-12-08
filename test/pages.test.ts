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
