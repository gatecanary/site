export const GRAPHQL_URL: string;
export const DEFAULT_THRESHOLD: number;
export type UsageKey = "kvReads" | "kvWrites" | "kvDeletes" | "kvLists" | "requests";
export type Limits = Record<UsageKey, number>;
export type Usage = Record<UsageKey, number>;
export const LIMITS: Limits;
export const LABELS: Record<UsageKey, string>;
export const KV_QUERY: string;
export const WORKERS_QUERY: string;
export const PAGES_QUERY: string;
export class UsageError extends Error {}
export interface UsageRow {
  key: UsageKey;
  label: string;
  used: number;
  limit: number;
  percent: number;
  alertAt: number;
  alert: boolean;
}
export interface EvalResult {
  rows: UsageRow[];
  alert: boolean;
}
export function utcWindow(now?: Date): { date: string; start: string; end: string };
export function resolveThreshold(raw?: string | null): number;
export interface KvDetails {
  counts: Omit<Usage, "requests">;
  unknown: Record<string, number>;
  rowCount: number;
}
export interface KvNotes {
  unknown: Array<[string, number]>;
  warning: string | null;
}
export const UNKNOWN_KV_TITLE: string;
export function parseKvDetails(json: unknown): KvDetails;
export function kvMappingNotes(details: KvDetails): KvNotes;
export function kvNoteLines(notes: KvNotes): string[];
export function parseKvResponse(json: unknown): Omit<Usage, "requests">;
export function parseRequestsResponse(json: unknown, dataset: string): number;
export function evaluate(usage: Partial<Usage>, limits?: Limits, threshold?: number): EvalResult;
export function formatTable(result: EvalResult, ctx: { date: string; threshold: number }): string;
export function formatMarkdown(
  result: EvalResult,
  ctx: { date: string; threshold: number; details?: string[]; kvNotes?: KvNotes },
): string;
export function postGraphql(
  query: string,
  variables: Record<string, unknown>,
  opts: { token: string; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<unknown>;
export function fetchUsage(opts: {
  token: string;
  accountId: string;
  now?: Date;
  fetchImpl?: typeof fetch;
}): Promise<{ usage: Usage; workers: number; pages: number; kvDetails: KvDetails; window: { date: string; start: string; end: string } }>;
export function main(
  env?: Record<string, string | undefined>,
  opts?: {
    fetchImpl?: typeof fetch;
    now?: Date;
    log?: (m: string) => void;
    logError?: (m: string) => void;
  },
): Promise<number>;
