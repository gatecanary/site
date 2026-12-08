import type { Env } from "../../src/env";

// Pages `_headers` applies to static files only, so Function responses (the confirm page)
// need their own copy. Keep the CSP and Permissions-Policy equal to public/_headers (a test checks this).
const HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; connect-src 'self' https://cloudflareinsights.com; img-src 'self' data:; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

// Runs for every /api/* request, including methods the route files do not handle (404/405).
export const onRequest: PagesFunction<Env> = async ({ next }) => {
  let res: Response;
  try {
    res = await next();
  } catch (error) {
    // Label and error name only: never the message or request data.
    console.error("api middleware failure", error instanceof Error ? error.name : "unknown");
    res = new Response("Internal Server Error", { status: 500 });
  }
  const out = new Response(res.body, res);
  for (const [name, value] of Object.entries(HEADERS)) out.headers.set(name, value);
  return out;
};
