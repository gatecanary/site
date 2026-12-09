#!/usr/bin/env node
// Daily usage check for the Cloudflare FREE plan (KV + Pages Functions / Workers).
// Reads CF_API_TOKEN, CF_ACCOUNT_ID, optional USAGE_THRESHOLD (default 0.7).
// Exit 0: all below threshold. Exit 1: a value reached the threshold. Exit 2: error.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";
export const DEFAULT_THRESHOLD = 0.7;

/** Cloudflare Free plan daily limits. All reset at 00:00 UTC. */
export const LIMITS = {
  kvReads: 100_000,
  kvWrites: 1_000,
  kvDeletes: 1_000,
  kvLists: 1_000,
  requests: 100_000,
};

export const LABELS = {
  kvReads: "KV reads",
  kvWrites: "KV writes",
  kvDeletes: "KV deletes",
  kvLists: "KV lists",
  requests: "Workers + Pages Functions requests",
};

const KV_ACTIONS = {
  read: "kvReads",
  write: "kvWrites",
  delete: "kvDeletes",
  list: "kvLists",
};

/** An expected failure (bad config, API or auth error). Maps to exit code 2. */
export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

// Queries. Dataset names: see README "Usage check" and the report for doc URLs.
export const KV_QUERY = `query KvOperationsAllSample($accountTag: string!, $start: Date, $end: Date) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      kvOperationsAdaptiveGroups(filter: { date_geq: $start, date_leq: $end }, limit: 10000) {
        sum { requests }
        dimensions { actionType }
      }
    }
  }
}`;

export const WORKERS_QUERY = `query WorkersRequests($accountTag: string!, $start: string, $end: string) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      workersInvocationsAdaptive(filter: { datetime_geq: $start, datetime_leq: $end }, limit: 10000) {
        sum { requests }
      }
    }
  }
}`;

export const PAGES_QUERY = `query PagesFunctionsRequests($accountTag: string!, $start: string, $end: string) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      pagesFunctionsInvocationsAdaptiveGroups(filter: { datetime_geq: $start, datetime_leq: $end }, limit: 10000) {
        sum { requests }
      }
    }
  }
}`;

/** Current UTC day as a date and a datetime window (00:00 UTC to now). */
export function utcWindow(now = new Date()) {
  const iso = now.toISOString();
  const date = iso.slice(0, 10);
  return { date, start: `${date}T00:00:00Z`, end: iso };
}

/** Threshold from env text. Empty or missing gives the default. Must be in (0, 1]. */
export function resolveThreshold(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return DEFAULT_THRESHOLD;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new UsageError(
      `USAGE_THRESHOLD must be a number above 0 and at most 1 (for example 0.7). Got: ${JSON.stringify(String(raw))}`,
    );
  }
  return value;
}

function graphqlErrorText(errors) {
  return errors
    .map((e) => (e && typeof e.message === "string" ? e.message : "unknown error"))
    .join("; ");
}

/** Return the rows of one dataset from a GraphQL response. Throws UsageError on any problem. */
function datasetRows(json, dataset) {
  if (!json || typeof json !== "object") {
    throw new UsageError(`GraphQL response for ${dataset} is not a JSON object.`);
  }
  if (Array.isArray(json.errors) && json.errors.length > 0) {
    throw new UsageError(`GraphQL error for ${dataset}: ${graphqlErrorText(json.errors)}`);
  }
  const accounts = json.data?.viewer?.accounts;
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new UsageError(
      `GraphQL response for ${dataset} has no account data. Check CF_ACCOUNT_ID and the token scope (Account Analytics: Read).`,
    );
  }
  const rows = accounts[0]?.[dataset];
  if (!Array.isArray(rows)) {
    throw new UsageError(`GraphQL response for ${dataset} has no "${dataset}" list.`);
  }
  return rows;
}

function requestCount(row, dataset) {
  const n = row?.sum?.requests;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {
    throw new UsageError(`GraphQL response for ${dataset} has a row without a valid sum.requests.`);
  }
  return n;
}

/**
 * KV response details: known counts, unknown action types (name to count) and the row count.
 * Unknown types are collected, not dropped, so a wrong mapping is visible.
 */
export function parseKvDetails(json) {
  const rows = datasetRows(json, "kvOperationsAdaptiveGroups");
  const counts = { kvReads: 0, kvWrites: 0, kvDeletes: 0, kvLists: 0 };
  const unknown = Object.create(null);
  for (const row of rows) {
    const n = requestCount(row, "kvOperationsAdaptiveGroups");
    const action = row?.dimensions?.actionType;
    const key = Object.hasOwn(KV_ACTIONS, action) ? KV_ACTIONS[action] : undefined;
    if (key) {
      counts[key] += n;
    } else {
      const name = typeof action === "string" ? action : "(missing)";
      unknown[name] = (unknown[name] ?? 0) + n;
    }
  }
  return { counts, unknown, rowCount: rows.length };
}

/** KV response to { kvReads, kvWrites, kvDeletes, kvLists }. */
export function parseKvResponse(json) {
  return parseKvDetails(json).counts;
}

/** Lines about the KV action type mapping: unknown types, and a warning when nothing matched. */
export function kvMappingNotes({ counts, unknown, rowCount }) {
  const unknownList = Object.entries(unknown).sort((a, b) => a[0].localeCompare(b[0]));
  const allZero = Object.values(counts).every((n) => n === 0);
  const warning =
    allZero && rowCount > 0
      ? `WARNING: the KV response had ${rowCount} row(s) but all four known action types (read, write, delete, list) are 0. The actionType mapping is probably wrong.`
      : null;
  return { unknown: unknownList, warning };
}

/** Sum of sum.requests over all rows of one request dataset. */
export function parseRequestsResponse(json, dataset) {
  return datasetRows(json, dataset).reduce((sum, row) => sum + requestCount(row, dataset), 0);
}

/**
 * Compare usage with limits.
 * usage: { kvReads, kvWrites, kvDeletes, kvLists, requests }.
 * A value alerts when used >= ceil(threshold * limit).
 */
export function evaluate(usage, limits = LIMITS, threshold = DEFAULT_THRESHOLD) {
  const rows = Object.keys(limits).map((key) => {
    const limit = limits[key];
    const used = usage[key] ?? 0;
    // The 1e-9 guard keeps 0.7 * 1000 style products from rounding up by one.
    const alertAt = Math.ceil(threshold * limit - 1e-9);
    return {
      key,
      label: LABELS[key] ?? key,
      used,
      limit,
      percent: (used / limit) * 100,
      alertAt,
      alert: used >= alertAt,
    };
  });
  return { rows, alert: rows.some((r) => r.alert) };
}

const nf = new Intl.NumberFormat("en-US");
const pct = (r) => `${r.percent.toFixed(1)}%`;

/** Plain-text table for the log. */
export function formatTable(result, { date, threshold }) {
  const head = ["Metric", "Used", "Limit", "Percent", "Alert at", "Status"];
  const body = result.rows.map((r) => [
    r.label,
    nf.format(r.used),
    nf.format(r.limit),
    pct(r),
    nf.format(r.alertAt),
    r.alert ? "ALERT" : "ok",
  ]);
  const all = [head, ...body];
  const widths = head.map((_, i) => Math.max(...all.map((row) => row[i].length)));
  const line = (row) =>
    row.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join("  ");
  const title = `Cloudflare Free plan usage, UTC day ${date} (alert at ${Math.round(threshold * 100)}% of limit)`;
  return [title, line(head), widths.map((w) => "-".repeat(w)).join("  "), ...body.map(line)].join("\n");
}

export const UNKNOWN_KV_TITLE = "Unknown KV action types (check the mapping)";

/** Log lines for the KV mapping notes. Empty when there is nothing to report. */
export function kvNoteLines({ unknown, warning }) {
  const lines = [];
  if (unknown.length > 0) {
    lines.push(`${UNKNOWN_KV_TITLE}:`);
    for (const [name, count] of unknown) lines.push(`  ${name}: ${nf.format(count)}`);
  }
  if (warning) lines.push(warning);
  return lines;
}

/** Markdown table for the GitHub step summary. */
export function formatMarkdown(result, { date, threshold, details = [], kvNotes }) {
  const lines = [
    `### Cloudflare usage check, UTC day ${date}`,
    "",
    `Alert at ${Math.round(threshold * 100)}% of the Free plan limit. ${result.alert ? "**At least one value reached it.**" : "All values are below it."}`,
    "",
    "| Metric | Used | Limit | Percent | Alert at | Status |",
    "| --- | ---: | ---: | ---: | ---: | --- |",
    ...result.rows.map(
      (r) =>
        `| ${r.label} | ${nf.format(r.used)} | ${nf.format(r.limit)} | ${pct(r)} | ${nf.format(r.alertAt)} | ${r.alert ? "ALERT" : "ok"} |`,
    ),
  ];
  if (details.length > 0) {
    lines.push("", ...details.map((d) => `- ${d}`));
  }
  if (kvNotes && kvNotes.unknown.length > 0) {
    lines.push("", `#### ${UNKNOWN_KV_TITLE}`, "");
    for (const [name, count] of kvNotes.unknown) lines.push(`- \`${name}\`: ${nf.format(count)}`);
  }
  if (kvNotes?.warning) lines.push("", `**${kvNotes.warning}**`);
  return lines.join("\n") + "\n";
}

/** POST one GraphQL query. Errors never include the token. */
export async function postGraphql(query, variables, { token, fetchImpl = fetch, timeoutMs = 20_000 }) {
  let res;
  try {
    res = await fetchImpl(GRAPHQL_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.name : "unknown";
    throw new UsageError(`Request to the Cloudflare GraphQL API failed (${reason}).`);
  }
  let json = null;
  try {
    json = await res.json();
  } catch {
    // Body is not JSON. Handled below.
  }
  if (res.status === 401 || res.status === 403) {
    throw new UsageError(
      `Cloudflare rejected the token (HTTP ${res.status}). Check CF_API_TOKEN: it needs Account > Account Analytics > Read for this account.`,
    );
  }
  if (!res.ok) {
    const detail = Array.isArray(json?.errors) ? `: ${graphqlErrorText(json.errors)}` : "";
    throw new UsageError(`Cloudflare GraphQL API returned HTTP ${res.status}${detail}`);
  }
  if (json === null) {
    throw new UsageError("Cloudflare GraphQL API returned a body that is not JSON.");
  }
  return json;
}

/** Run all queries and return the usage numbers plus the request breakdown. */
export async function fetchUsage({ token, accountId, now = new Date(), fetchImpl = fetch }) {
  const win = utcWindow(now);
  const opts = { token, fetchImpl };
  const kvJson = await postGraphql(KV_QUERY, { accountTag: accountId, start: win.date, end: win.date }, opts);
  const timeVars = { accountTag: accountId, start: win.start, end: win.end };
  const workersJson = await postGraphql(WORKERS_QUERY, timeVars, opts);
  const pagesJson = await postGraphql(PAGES_QUERY, timeVars, opts);
  const kvDetails = parseKvDetails(kvJson);
  const kv = kvDetails.counts;
  const workers = parseRequestsResponse(workersJson, "workersInvocationsAdaptive");
  const pages = parseRequestsResponse(pagesJson, "pagesFunctionsInvocationsAdaptiveGroups");
  // Free plan counts Pages Functions as Workers requests. If the Workers dataset already
  // contains Pages Functions, this sum counts them twice (safe side: may alert early).
  return { usage: { ...kv, requests: workers + pages }, workers, pages, kvDetails, window: win };
}

/** CLI entry. Returns the exit code. */
export async function main(env = process.env, { fetchImpl = fetch, now = new Date(), log = console.log, logError = console.error } = {}) {
  try {
    const token = env.CF_API_TOKEN;
    const accountId = env.CF_ACCOUNT_ID;
    const missing = ["CF_API_TOKEN", "CF_ACCOUNT_ID"].filter((n) => !env[n] || !String(env[n]).trim());
    if (missing.length > 0) {
      throw new UsageError(`Missing environment variable(s): ${missing.join(", ")}.`);
    }
    const threshold = resolveThreshold(env.USAGE_THRESHOLD);
    const { usage, workers, pages, kvDetails, window: win } = await fetchUsage({
      token: token.trim(),
      accountId: accountId.trim(),
      now,
      fetchImpl,
    });
    const result = evaluate(usage, LIMITS, threshold);
    const kvNotes = kvMappingNotes(kvDetails);
    const ctx = {
      date: win.date,
      threshold,
      kvNotes,
      details: [
        `Requests = ${nf.format(workers)} (workersInvocationsAdaptive) + ${nf.format(pages)} (pagesFunctionsInvocationsAdaptiveGroups).`,
        `Window: ${win.start} to ${win.end}. Analytics can lag a few minutes.`,
      ],
    };
    log(formatTable(result, ctx));
    log(`Requests = ${workers} (workers dataset) + ${pages} (pages functions dataset).`);
    for (const line of kvNoteLines(kvNotes)) log(line);
    if (env.GITHUB_STEP_SUMMARY) {
      try {
        appendFileSync(env.GITHUB_STEP_SUMMARY, formatMarkdown(result, ctx));
      } catch {
        logError("Could not write the step summary.");
      }
    }
    if (result.alert) {
      logError(`ALERT: at least one value is at or above ${Math.round(threshold * 100)}% of its Free plan limit.`);
      return 1;
    }
    return 0;
  } catch (err) {
    const message = err instanceof UsageError ? err.message : "Unexpected error while checking usage.";
    const token = env.CF_API_TOKEN;
    logError(`usage-check error: ${token && token.length >= 8 ? message.split(token).join("[redacted]") : message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
