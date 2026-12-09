import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  LIMITS,
  UsageError,
  evaluate,
  fetchUsage,
  formatMarkdown,
  formatTable,
  kvMappingNotes,
  kvNoteLines,
  main,
  parseKvDetails,
  parseKvResponse,
  parseRequestsResponse,
  postGraphql,
  resolveThreshold,
  utcWindow,
} from "../scripts/usage-check.mjs";

// Mock responses shaped like the Cloudflare GraphQL Analytics API (no network).
const kvResponse = (rows: Array<[string, number]>) => ({
  data: {
    viewer: {
      accounts: [
        {
          kvOperationsAdaptiveGroups: rows.map(([actionType, requests]) => ({
            sum: { requests },
            dimensions: { actionType },
          })),
        },
      ],
    },
  },
  errors: null,
});

const requestsResponse = (dataset: string, counts: number[]) => ({
  data: {
    viewer: {
      accounts: [{ [dataset]: counts.map((requests) => ({ sum: { requests } })) }],
    },
  },
  errors: null,
});

const TOKEN = "tok_SECRET_value_123";
const NOW = new Date("2026-12-09T21:47:13.456Z");

describe("utcWindow", () => {
  it("runs from 00:00 UTC of the current UTC day to now", () => {
    expect(utcWindow(NOW)).toEqual({
      date: "2026-12-09",
      start: "2026-12-09T00:00:00Z",
      end: "2026-12-09T21:47:13.456Z",
    });
  });
});

describe("resolveThreshold", () => {
  it("defaults to 0.7", () => {
    expect(resolveThreshold(undefined)).toBe(0.7);
    expect(resolveThreshold("")).toBe(0.7);
    expect(resolveThreshold("  ")).toBe(0.7);
  });
  it("accepts a value in (0, 1]", () => {
    expect(resolveThreshold("0.5")).toBe(0.5);
    expect(resolveThreshold("1")).toBe(1);
  });
  it.each(["0", "-0.1", "1.5", "abc", "NaN"])("rejects %s", (v) => {
    expect(() => resolveThreshold(v)).toThrow(UsageError);
  });
});

describe("parseKvResponse", () => {
  it("maps actionType to reads, writes, deletes, lists", () => {
    const json = kvResponse([
      ["read", 1234],
      ["write", 12],
      ["delete", 3],
      ["list", 4],
    ]);
    expect(parseKvResponse(json)).toEqual({ kvReads: 1234, kvWrites: 12, kvDeletes: 3, kvLists: 4 });
  });
  it("sums rows with the same action and ignores unknown actions", () => {
    const json = kvResponse([
      ["read", 10],
      ["read", 5],
      ["other", 99],
    ]);
    expect(parseKvResponse(json)).toEqual({ kvReads: 15, kvWrites: 0, kvDeletes: 0, kvLists: 0 });
  });
  it("returns zeros for an empty dataset", () => {
    expect(parseKvResponse(kvResponse([]))).toEqual({ kvReads: 0, kvWrites: 0, kvDeletes: 0, kvLists: 0 });
  });
  it("throws with the GraphQL error message", () => {
    const json = { data: null, errors: [{ message: "authentication error" }] };
    expect(() => parseKvResponse(json)).toThrow(/authentication error/);
  });
  it("throws when there is no account data", () => {
    expect(() => parseKvResponse({ data: { viewer: { accounts: [] } }, errors: null })).toThrow(/CF_ACCOUNT_ID/);
  });
  it("throws on a row with a bad count", () => {
    const json = {
      data: { viewer: { accounts: [{ kvOperationsAdaptiveGroups: [{ sum: {}, dimensions: { actionType: "read" } }] }] } },
    };
    expect(() => parseKvResponse(json)).toThrow(/sum\.requests/);
  });
  it("throws on a non-object", () => {
    expect(() => parseKvResponse(null)).toThrow(UsageError);
  });
});

describe("parseRequestsResponse", () => {
  it("sums sum.requests over all rows", () => {
    const json = requestsResponse("workersInvocationsAdaptive", [100, 250, 5]);
    expect(parseRequestsResponse(json, "workersInvocationsAdaptive")).toBe(355);
  });
  it("returns 0 for no rows", () => {
    const d = "pagesFunctionsInvocationsAdaptiveGroups";
    expect(parseRequestsResponse(requestsResponse(d, []), d)).toBe(0);
  });
  it("throws when the dataset list is missing", () => {
    const json = requestsResponse("workersInvocationsAdaptive", [1]);
    expect(() => parseRequestsResponse(json, "pagesFunctionsInvocationsAdaptiveGroups")).toThrow(
      /pagesFunctionsInvocationsAdaptiveGroups/,
    );
  });
});

describe("evaluate", () => {
  const base = { kvReads: 0, kvWrites: 0, kvDeletes: 0, kvLists: 0, requests: 0 };

  it("no alert below the threshold", () => {
    const r = evaluate({ ...base, kvReads: 69_999, kvWrites: 699 }, LIMITS, 0.7);
    expect(r.alert).toBe(false);
    expect(r.rows.every((x) => !x.alert)).toBe(true);
  });
  it("alerts exactly at 70% (>=)", () => {
    expect(evaluate({ ...base, kvWrites: 700 }, LIMITS, 0.7).alert).toBe(true);
    expect(evaluate({ ...base, kvReads: 70_000 }, LIMITS, 0.7).alert).toBe(true);
    expect(evaluate({ ...base, requests: 70_000 }, LIMITS, 0.7).alert).toBe(true);
    expect(evaluate({ ...base, kvDeletes: 700 }, LIMITS, 0.7).alert).toBe(true);
    expect(evaluate({ ...base, kvLists: 700 }, LIMITS, 0.7).alert).toBe(true);
  });
  it("flags only the rows that reached the threshold", () => {
    const r = evaluate({ ...base, kvWrites: 800, kvReads: 10 }, LIMITS, 0.7);
    expect(r.rows.filter((x) => x.alert).map((x) => x.key)).toEqual(["kvWrites"]);
  });
  it("alerts above the limit", () => {
    expect(evaluate({ ...base, kvWrites: 5_000 }).alert).toBe(true);
  });
  it("honours a custom threshold", () => {
    expect(evaluate({ ...base, kvWrites: 500 }, LIMITS, 0.5).alert).toBe(true);
    expect(evaluate({ ...base, kvWrites: 500 }, LIMITS, 0.51).alert).toBe(false);
  });
  it("computes percent and alertAt", () => {
    const row = evaluate({ ...base, kvWrites: 250 }).rows.find((x) => x.key === "kvWrites")!;
    expect(row.percent).toBe(25);
    expect(row.alertAt).toBe(700);
  });
  it("uses the documented Free plan limits", () => {
    expect(LIMITS).toEqual({ kvReads: 100_000, kvWrites: 1_000, kvDeletes: 1_000, kvLists: 1_000, requests: 100_000 });
  });
});

describe("formatting", () => {
  const result = evaluate({ kvReads: 1500, kvWrites: 800, kvDeletes: 0, kvLists: 2, requests: 42 });
  it("plain table lists every metric and marks the alert", () => {
    const text = formatTable(result, { date: "2026-12-09", threshold: 0.7 });
    expect(text).toContain("2026-12-09");
    expect(text).toMatch(/KV writes\s+800\s+1,000\s+80\.0%\s+700\s+ALERT/);
    expect(text).toMatch(/KV reads\s+1,500\s+100,000\s+1\.5%\s+70,000\s+ok/);
  });
  it("markdown table has a header row and one row per metric", () => {
    const md = formatMarkdown(result, { date: "2026-12-09", threshold: 0.7, details: ["note"] });
    expect(md).toContain("| Metric | Used | Limit | Percent | Alert at | Status |");
    expect(md.split("\n").filter((l) => l.startsWith("| KV") || l.startsWith("| Workers")).length).toBe(5);
    expect(md).toContain("- note");
    expect(md).toContain("**At least one value reached it.**");
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Mock fetch that answers by dataset name found in the query text. */
function mockFetch(opts: { kv?: unknown; workers?: unknown; pages?: unknown; status?: number }) {
  return vi.fn(async (_url: unknown, init?: RequestInit) => {
    const { query } = JSON.parse(String(init?.body));
    if (opts.status && opts.status !== 200) return jsonResponse({ errors: [{ message: "denied" }] }, opts.status);
    if (query.includes("kvOperationsAdaptiveGroups")) return jsonResponse(opts.kv);
    if (query.includes("pagesFunctionsInvocationsAdaptiveGroups")) return jsonResponse(opts.pages);
    return jsonResponse(opts.workers);
  }) as unknown as typeof fetch;
}

const okKv = kvResponse([
  ["read", 100],
  ["write", 10],
  ["delete", 1],
  ["list", 2],
]);
const okWorkers = requestsResponse("workersInvocationsAdaptive", [300]);
const okPages = requestsResponse("pagesFunctionsInvocationsAdaptiveGroups", [200]);

describe("postGraphql and fetchUsage (mock fetch)", () => {
  it("sends the token as a Bearer header and the query as JSON to the GraphQL URL", async () => {
    const fetchImpl = mockFetch({ kv: okKv, workers: okWorkers, pages: okPages });
    await postGraphql("query { x }", { a: 1 }, { token: TOKEN, fetchImpl });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.cloudflare.com/client/v4/graphql");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init.body))).toEqual({ query: "query { x }", variables: { a: 1 } });
  });

  it("fetchUsage combines the three datasets", async () => {
    const fetchImpl = mockFetch({ kv: okKv, workers: okWorkers, pages: okPages });
    const out = await fetchUsage({ token: TOKEN, accountId: "acc", now: NOW, fetchImpl });
    expect(out.usage).toEqual({ kvReads: 100, kvWrites: 10, kvDeletes: 1, kvLists: 2, requests: 500 });
    expect(out.workers).toBe(300);
    expect(out.pages).toBe(200);
    const calls = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls as Array<[string, RequestInit]>;
    const vars = calls.map(([, init]) => JSON.parse(String(init.body)).variables);
    expect(vars[0]).toEqual({ accountTag: "acc", start: "2026-12-09", end: "2026-12-09" });
    expect(vars[1]).toEqual({ accountTag: "acc", start: "2026-12-09T00:00:00Z", end: "2026-12-09T21:47:13.456Z" });
  });

  it("maps HTTP 401 and 403 to a token error", async () => {
    for (const status of [401, 403]) {
      const fetchImpl = mockFetch({ status });
      await expect(postGraphql("q", {}, { token: TOKEN, fetchImpl })).rejects.toThrow(/rejected the token/);
    }
  });

  it("maps a network failure to a UsageError without the token", async () => {
    const fetchImpl = (async () => {
      throw new Error(`boom ${TOKEN}`);
    }) as unknown as typeof fetch;
    const err = await postGraphql("q", {}, { token: TOKEN, fetchImpl }).catch((e) => e);
    expect(err).toBeInstanceOf(UsageError);
    expect(String((err as Error).message)).not.toContain(TOKEN);
  });

  it("maps a non-JSON body to a UsageError", async () => {
    const fetchImpl = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    await expect(postGraphql("q", {}, { token: TOKEN, fetchImpl })).rejects.toThrow(/not JSON/);
  });
});

describe("main exit codes", () => {
  const env = { CF_API_TOKEN: TOKEN, CF_ACCOUNT_ID: "acc" };
  const run = async (e: Record<string, string | undefined>, fetchImpl: typeof fetch) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(e, { fetchImpl, now: NOW, log: (m) => out.push(m), logError: (m) => err.push(m) });
    return { code, out, err };
  };

  it("exits 0 and prints a table when usage is low", async () => {
    const { code, out } = await run(env, mockFetch({ kv: okKv, workers: okWorkers, pages: okPages }));
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("KV reads");
  });

  it("exits 1 when a value reaches 70%", async () => {
    const kv = kvResponse([
      ["read", 1],
      ["write", 700],
    ]);
    const { code, err } = await run(env, mockFetch({ kv, workers: okWorkers, pages: okPages }));
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("ALERT");
  });

  it("exits 1 when Workers + Pages requests together reach the threshold", async () => {
    const workers = requestsResponse("workersInvocationsAdaptive", [40_000]);
    const pages = requestsResponse("pagesFunctionsInvocationsAdaptiveGroups", [30_000]);
    const { code } = await run(env, mockFetch({ kv: okKv, workers, pages }));
    expect(code).toBe(1);
  });

  it("USAGE_THRESHOLD changes the alert point", async () => {
    const kv = kvResponse([["write", 500]]);
    const f = () => mockFetch({ kv, workers: okWorkers, pages: okPages });
    expect((await run(env, f())).code).toBe(0);
    expect((await run({ ...env, USAGE_THRESHOLD: "0.5" }, f())).code).toBe(1);
  });

  it("exits 2 on missing env, without calling the network", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const { code, err } = await run({ CF_API_TOKEN: TOKEN }, fetchImpl);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("CF_ACCOUNT_ID");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("exits 2 on a bad USAGE_THRESHOLD", async () => {
    const { code, err } = await run({ ...env, USAGE_THRESHOLD: "2" }, vi.fn() as unknown as typeof fetch);
    expect(code).toBe(2);
    expect(err.join("\n")).toContain("USAGE_THRESHOLD");
  });

  it("exits 2 on an auth error and never prints the token", async () => {
    const { code, out, err } = await run(env, mockFetch({ status: 403 }));
    expect(code).toBe(2);
    expect([...out, ...err].join("\n")).not.toContain(TOKEN);
  });

  it("exits 2 on a GraphQL error and never prints the token", async () => {
    const bad = { data: null, errors: [{ message: `unknown field, token ${TOKEN}` }] };
    const { code, out, err } = await run(env, mockFetch({ kv: bad, workers: okWorkers, pages: okPages }));
    expect(code).toBe(2);
    expect([...out, ...err].join("\n")).not.toContain(TOKEN);
  });
});

describe("unknown KV action types", () => {
  it("parseKvDetails collects unknown types with counts and keeps known ones", () => {
    const d = parseKvDetails(
      kvResponse([
        ["read", 5],
        ["purge", 3],
        ["purge", 4],
        ["batch", 1],
      ]),
    );
    expect(d.counts.kvReads).toBe(5);
    expect(d.unknown).toEqual({ purge: 7, batch: 1 });
    expect(d.rowCount).toBe(4);
  });
  it("names a row without actionType as (missing) and ignores Object.prototype names", () => {
    const json = {
      data: { viewer: { accounts: [{ kvOperationsAdaptiveGroups: [{ sum: { requests: 2 }, dimensions: {} }, { sum: { requests: 1 }, dimensions: { actionType: "constructor" } }] }] } },
    };
    expect(parseKvDetails(json).unknown).toEqual({ "(missing)": 2, constructor: 1 });
  });
  it("kvMappingNotes sorts unknown types and warns only when known types are all 0 with rows present", () => {
    const some = kvMappingNotes(parseKvDetails(kvResponse([["write", 1], ["zeta", 2], ["alpha", 3]])));
    expect(some.unknown).toEqual([["alpha", 3], ["zeta", 2]]);
    expect(some.warning).toBeNull();
    const none = kvMappingNotes(parseKvDetails(kvResponse([["Read", 9]])));
    expect(none.warning).toMatch(/all four known action types/);
    const empty = kvMappingNotes(parseKvDetails(kvResponse([])));
    expect(empty.warning).toBeNull();
    expect(empty.unknown).toEqual([]);
  });
  it("kvNoteLines prints the title, name + count and the warning", () => {
    const lines = kvNoteLines(kvMappingNotes(parseKvDetails(kvResponse([["Read", 1500]]))));
    expect(lines[0]).toBe("Unknown KV action types (check the mapping):");
    expect(lines[1]).toBe("  Read: 1,500");
    expect(lines[2]).toMatch(/^WARNING/);
    expect(kvNoteLines({ unknown: [], warning: null })).toEqual([]);
  });
  it("markdown summary has the section only when there are unknown types", () => {
    const result = evaluate({ kvReads: 0, kvWrites: 0, kvDeletes: 0, kvLists: 0, requests: 0 });
    const notes = kvMappingNotes(parseKvDetails(kvResponse([["Read", 1500]])));
    const md = formatMarkdown(result, { date: "2026-12-09", threshold: 0.7, kvNotes: notes });
    expect(md).toContain("#### Unknown KV action types (check the mapping)");
    expect(md).toContain("- `Read`: 1,500");
    expect(md).toContain("**WARNING");
    const clean = formatMarkdown(result, { date: "2026-12-09", threshold: 0.7, kvNotes: { unknown: [], warning: null } });
    expect(clean).not.toContain("Unknown KV action types");
  });
  it("main logs unknown types and the warning, the exit code stays 0", async () => {
    const dir = mkdtempSync(join(tmpdir(), "usage-"));
    const summary = join(dir, "summary.md");
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(
      { CF_API_TOKEN: TOKEN, CF_ACCOUNT_ID: "acc", GITHUB_STEP_SUMMARY: summary },
      {
        fetchImpl: mockFetch({ kv: kvResponse([["Read", 1500]]), workers: okWorkers, pages: okPages }),
        now: NOW,
        log: (m) => out.push(m),
        logError: (m) => err.push(m),
      },
    );
    expect(code).toBe(0);
    const log = out.join("\n");
    expect(log).toContain("Unknown KV action types (check the mapping):");
    expect(log).toContain("  Read: 1,500");
    expect(log).toContain("WARNING");
    const md = readFileSync(summary, "utf8");
    expect(md).toContain("#### Unknown KV action types (check the mapping)");
    expect(md).toContain("- `Read`: 1,500");
    rmSync(dir, { recursive: true });
  });
  it("main prints no notes for a clean response", async () => {
    const out: string[] = [];
    await main(
      { CF_API_TOKEN: TOKEN, CF_ACCOUNT_ID: "acc" },
      { fetchImpl: mockFetch({ kv: okKv, workers: okWorkers, pages: okPages }), now: NOW, log: (m) => out.push(m), logError: () => {} },
    );
    expect(out.join("\n")).not.toMatch(/Unknown KV|WARNING/);
  });
});
