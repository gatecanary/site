import type { Env } from "../../src/env";

const HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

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
