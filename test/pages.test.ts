import { existsSync, readFileSync, readdirSync } from "node:fs";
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
    ["controller", "GateCanary (“we”, “us”) runs gatecanary.dev"],
    ["contact", "privacy@gatecanary.dev"],
    ["legal basis consent", "Art. 6(1)(a)"],
    ["legitimate interest", "legitimate interest (GDPR Art. 6(1)(f))"],
    ["voluntary provision", "Giving your email address is voluntary."],
    ["pseudonymised", "pseudonymised form, not anonymous"],
    ["security retention", "deleted automatically within 24 hours"],
    ["recipients", "We use service providers"],
    ["last updated", "Last updated: 2026-12-09"],
    ["withdraw consent", "withdraw"],
    ["rights", "data portability"],
    ["complaint", "data protection authority"],
    ["transfers", "United States"],
    ["automated decisions", "no automated decisions"],
    ["response time", "We answer within one month."],
  ])("states %s", (_name, text) => {
    expect(html).toContain(text);
  });
  it.each(["Anas", "Lebanon", "founder", "Cloudflare", "Resend", "Email Routing", "eu-west", "hello@", "beta@", "KV"])(
    "does not leak internal detail %s", (t) => {
      expect(html).not.toContain(t);
    });
  it("names no EU representative, postal address or specific transfer safeguard", () => {
    expect(html).not.toMatch(/representative|Standard Contractual|Privacy Framework|SCC/);
  });
});

describe("landing page copy", () => {
  const html = readFileSync("public/index.html", "utf8");
  it("has the new headline, with no trailing period", () => {
    expect(html).toContain('<h1 id="h1">Prove every CI gate can fail</h1>');
  });
  it("states the pain first in the sub", () => {
    expect(html).toContain("stays green on broken code protects nothing");
  });
  it("has exactly one signup form, the hero one", () => {
    expect(html.match(/<form /g)).toHaveLength(1);
    expect(html).toContain('id="join"');
    expect(html).toContain("Free waitlist. No card. Members get early access.");
  });
  it.each(["What you get", "JS/TS · Python · Go · Java", "Tests, linters, type checks, formatters and pre-commit hooks",
    "Under 1 s for all your workflows", "Seconds to minutes per repo, in Docker", "Never leaves your machine or your CI",
    "Unchanged after a run", "CLI · GitHub Action · AI agent skill (Claude Code, Codex, Cursor)",
    "Flagged UNSTABLE, never counted as proven", "Signed with cosign, one SBOM per archive"])("shows %s", (t) => {
    expect(html).toContain(t);
  });
  it("does not claim one minute per proof", () => {
    expect(html).not.toContain("About 1 min");
  });
  it("has no spec sheet footnotes", () => {
    expect(html).not.toContain("Measured with the alpha on our 7 test repos");
    expect(html).not.toContain("Go support ships in the next release");
    expect(html).not.toContain("Go*");
    expect(html).not.toContain('class="foot"');
  });
  it("lists the run facts in a description list", () => {
    const dl = /<dl class="facts">[\s\S]*?<\/dl>/.exec(html)?.[0] ?? "";
    expect(dl.match(/<dt>/g)).toHaveLength(9);
    expect(dl.match(/<dd>/g)).toHaveLength(9);
  });
  it("keeps the waitlist form markup the function expects", () => {
    expect(html).toContain('<form class="signup" id="join" method="post" action="/api/waitlist">');
    expect(html).toContain('type="email" name="email"');
    const hp = /<div class="hp"[^>]*>[\s\S]*?<\/div>/.exec(html)?.[0] ?? "";
    expect(hp).toContain('name="gc_hp"');
    expect(hp).toContain('aria-hidden="true"');
  });
  it("reads the tools line as a list to screen readers", () => {
    const line = /<p class="tools">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
    expect(line.replace(/<[^>]+>/g, "")).toBe("Works with Jest, Vitest, ESLint, Prettier, tsc, pytest, unittest, mypy, Pyright, Ruff, Black, go test, go vet, gofmt, golangci-lint, Maven and Gradle in GitHub Actions.");
  });
  it("puts each miss reason in a .why span", () => {
    expect(html.match(/class="dim why"/g)).toHaveLength(3);
  });
  it("shows every failing verdict in the example report", () => {
    for (const v of ["CAUGHT", "MISSED", "MASKED", "BLIND"]) expect(html).toContain(`<span class="v">${v}</span>`);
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
  it("says CI gate canary, not canary release, in the title and description", () => {
    expect(html).toContain("<title>GateCanary: a CI gate canary. Prove every gate can fail</title>");
    const desc = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(desc).toContain("gate canary for CI");
    expect(desc).toContain("not a canary release");
    expect(desc.length).toBeLessThanOrEqual(160);
  });
  it("explains the name under How it works", () => {
    const note = /<p class="name-note">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
    expect(note).toContain("<strong>Why the name.</strong>");
    expect(note).toContain("Miners once took a canary underground.");
    expect(note).toContain("not a canary release tool");
    const how = /<section class="sec" id="how"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
    const tools = how.indexOf('class="tools"');
    expect(tools).toBeGreaterThan(-1);
    expect(how.indexOf('class="name-note"')).toBeGreaterThan(tools);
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
    const footer = /<footer class="site-foot">[\s\S]*?<\/footer>/.exec(html)?.[0] ?? "";
    expect(footer).not.toBe("");
    expect(footer).not.toContain("privacy@gatecanary.dev");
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
  it("has no button in <main>", () => {
    const main = /<main[\s\S]*?<\/main>/.exec(html)?.[0] ?? "";
    expect(main).not.toBe("");
    expect(main).not.toContain('class="btn"');
  });
  it("explains the name", () => {
    expect(html).toContain("<h2>Why the name</h2>");
    expect(html).toContain("GateCanary is not a canary release tool.");
  });
});

describe("public copy", () => {
  // "plant" stays allowed: it is our own verb.
  it.each([...pages.map((f) => `public/${f}`), "src/confirm-page.ts", "src/email.ts"])("%s names no rival", (p) => {
    expect(readFileSync(p, "utf8")).not.toMatch(/CanaryGate|GitHub Next/i);
  });
});

describe("status pages", () => {
  const statusPages = ["thanks", "confirmed", "invalid", "link-invalid", "error", "404"].map((f) => `public/${f}.html`);
  it.each(statusPages)("%s is marked as a status page", (p) => {
    expect(readFileSync(p, "utf8")).toContain('<body class="status">');
  });
  it("the confirm page is marked as a status page too", () => {
    expect(confirmPage("a", "b")).toContain('<body class="status">');
  });
  it.each(pages.filter((f) => !statusPages.includes(`public/${f}`)).map((f) => `public/${f}`))("%s is not marked as a status page", (p) => {
    expect(readFileSync(p, "utf8")).not.toContain('<body class="status">');
  });
  it.each(["thanks", "confirmed", "link-invalid", "404", "privacy"].map((f) => `public/${f}.html`))("%s back link has a 44px target class", (p) => {
    expect(readFileSync(p, "utf8")).toContain('<a class="back" href="/">Back to GateCanary</a>');
  });
});

describe("stylesheet rules", () => {
  const css = readFileSync("public/style.css", "utf8");
  it("makes the header sticky above 599px and static below", () => {
    expect(css).toMatch(/\.top \{[^}]*position: sticky;[^}]*top: 0;[^}]*z-index: 5;[^}]*background: var\(--bg\)/);
    const mobile = css.slice(css.indexOf("@media (max-width: 599px)"));
    expect(mobile).toMatch(/\.top \{[^}]*position: static/);
    expect(css).toMatch(/html \{[^}]*scroll-padding-top: calc\(65px \+ var\(--s3\)\)/);
  });
  it("styles the header button as outline on every page", () => {
    expect(css).toMatch(/^\.top \.btn \{[^}]*background: transparent/m);
  });
  it("limits the fixed th width to row headers", () => {
    expect(css).not.toMatch(/\.prose th \{ width/);
    expect(css.match(/\.prose th\[scope=row\] \{[^}]*width/g)).toHaveLength(2);
  });
  it("keeps the header button hover an outline, not a fill", () => {
    expect(css).toMatch(/^\.top \.btn:hover \{[^}]*background: transparent/m);
  });
  it("loads the mono font from the site itself, with swap", () => {
    expect(css).toMatch(/@font-face \{[^}]*src: url\("\/fonts\/JetBrainsMono-Regular\.woff2"\) format\("woff2"\);[^}]*font-display: swap;/);
    expect(css).not.toMatch(/url\(["']?(https?:)?\/\//);
  });
});

describe("self-hosted font", () => {
  it("ships a real woff2 file and its OFL licence", () => {
    expect(readFileSync("public/fonts/JetBrainsMono-Regular.woff2").subarray(0, 4).toString()).toBe("wOF2");
    expect(readFileSync("public/fonts/OFL.txt", "utf8")).toContain("SIL Open Font License, Version 1.1");
  });
});

// Founder logo: header mark and favicon (PNG, no inline SVG).
describe("logo and favicon", () => {
  const IMG = '<img src="/logo-64.png" srcset="/logo-64.png 1x, /logo-128.png 2x" width="32" height="32" alt="">';
  const headerOf = (html: string) => /<header class="top">[\s\S]*?<\/header>/.exec(html)![0];
  const all: [string, string][] = [
    ...pages.map((p): [string, string] => [p, readFileSync(`public/${p}`, "utf8")]),
    ["confirm page", confirmPage("abc", "tok")],
  ];

  it.each(all)("%s: header uses the PNG logo and no inline svg", (_name, html) => {
    const header = headerOf(html);
    const brand = /<a class="brand"[\s\S]*?<\/a>/.exec(header)![0];
    expect(brand).toContain(IMG);
    expect(header).not.toContain("<svg");
  });

  it.each(all)("%s: PNG favicon and apple-touch-icon, no favicon.svg", (_name, html) => {
    expect(html).toContain('<link rel="icon" href="/favicon-32.png" type="image/png">');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
    expect(html).not.toContain("favicon.svg");
  });

  it.each(["logo-64.png", "logo-128.png", "favicon-32.png", "apple-touch-icon.png"])("public/%s is a PNG", (f) => {
    expect(existsSync(`public/${f}`)).toBe(true);
    expect(readFileSync(`public/${f}`).subarray(1, 4).toString()).toBe("PNG");
  });

  it("favicon.svg is gone and the source logo is kept outside public/", () => {
    expect(existsSync("public/favicon.svg")).toBe(false);
    expect(existsSync("assets/logo/gatecanary-logo.webp")).toBe(true);
  });
});

// Search setup: one canonical URL per public page, listed in the sitemap.
describe("search setup", () => {
  const publicPages: [string, string][] = [
    ["index", "https://gatecanary.dev/"],
    ["about", "https://gatecanary.dev/about"],
    ["privacy", "https://gatecanary.dev/privacy"],
    ["contact", "https://gatecanary.dev/contact"],
  ];
  const sitemap = readFileSync("public/sitemap.xml", "utf8");
  it.each(publicPages)("%s.html has its canonical URL and is in the sitemap", (f, url) => {
    const html = readFileSync(`public/${f}.html`, "utf8");
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html).toContain(`<link rel="canonical" href="${url}">`);
    expect(sitemap).toContain(`<loc>${url}</loc>`);
  });
  it("lists only the public pages in the sitemap", () => {
    expect(sitemap.match(/<loc>/g)).toHaveLength(publicPages.length);
  });
  it.each(pages.filter((f) => !publicPages.some(([p]) => `${p}.html` === f)))("%s has no canonical and stays noindex", (f) => {
    const html = readFileSync(`public/${f}`, "utf8");
    expect(html).not.toContain('rel="canonical"');
    expect(html).toContain('<meta name="robots" content="noindex">');
  });
  it("points robots.txt at the sitemap", () => {
    expect(readFileSync("public/robots.txt", "utf8")).toContain("Sitemap: https://gatecanary.dev/sitemap.xml");
  });
});
