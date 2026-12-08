import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { onRequest } from "../functions/api/_middleware";

const call = (next: () => Promise<Response>) =>
  (onRequest as unknown as (ctx: { next: () => Promise<Response> }) => Promise<Response>)({ next });

const staticHeaders = readFileSync("public/_headers", "utf8");
const staticValue = (name: string): string => {
  const m = new RegExp(`^\\s+${name}:\\s*(.+)$`, "m").exec(staticHeaders);
  if (!m) throw new Error(`${name} missing in public/_headers`);
  return m[1].trim();
};

describe("/api middleware", () => {
  it("sets CSP, nosniff and Permissions-Policy like public/_headers, with frame-ancestors none", async () => {
    for (const status of [200, 303, 405]) {
      const res = await call(async () => new Response("x", { status }));
      const csp = res.headers.get("Content-Security-Policy");
      expect(csp).toBe(staticValue("Content-Security-Policy"));
      expect(csp).toContain("frame-ancestors 'none'");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Permissions-Policy")).toBe(staticValue("Permissions-Policy"));
    }
  });

  it("overrides a weaker CSP set by a handler", async () => {
    const res = await call(async () => new Response("x", { headers: { "Content-Security-Policy": "default-src *" } }));
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });

  it("a 500 from a throw also carries the security headers", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(async () => {
      throw new Error("x");
    });
    spy.mockRestore();
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });

  it("adds no-store and no-referrer to a 405, a 404 and a 200, and keeps status, body and other headers", async () => {
    for (const status of [200, 404, 405]) {
      const res = await call(async () => new Response(`body ${status}`, { status, headers: { Allow: "POST", "X-Test": "1" } }));
      expect(res.status).toBe(status);
      expect(await res.text()).toBe(`body ${status}`);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(res.headers.get("X-Test")).toBe("1");
    }
  });

  it("overrides a weaker Cache-Control", async () => {
    const res = await call(async () => new Response("x", { headers: { "Cache-Control": "public, max-age=60" } }));
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("works on a response with immutable headers (redirect)", async () => {
    const res = await call(async () => Response.redirect("https://gatecanary.dev/x", 302));
    expect(res.status).toBe(302);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("a throw from next() gives a 500 with the headers and no error text", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(async () => {
      throw new Error("secret stack text");
    });
    expect(spy).toHaveBeenCalledWith("api middleware failure", "Error");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("secret");
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(await res.text()).not.toContain("secret");
  });
});
