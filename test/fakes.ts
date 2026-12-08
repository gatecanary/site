// Test fakes shared by Task 3 and Task 4. No network, no real KV.
//
// createFakeKV(): KVNamespace subset with get(key) and put(key, value, { expirationTtl }).
//   kv.advance(sec) moves the fake clock forward; entries whose TTL ran out read as null.
//   kv.now is the fake clock in seconds (starts at 0).
//
// createFetchMock(responses): fetch replacement. `responses` is a list; call N
//   returns responses[N] (the last one repeats). A response is { status, body? }
//   (body is JSON-encoded) or an Error (the call rejects).
//   mock.fetch is the fetch function; mock.calls records each call as
//   { method, url, headers, body } with body parsed from JSON (undefined if none).

export type FakeKV = KVNamespace & { now: number; advance(sec: number): void };

export function createFakeKV(): FakeKV {
  const store = new Map<string, { value: string; expiresAt: number | null }>();
  const kv = {
    now: 0,
    advance(sec: number) {
      kv.now += sec;
    },
    async get(key: string): Promise<string | null> {
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt !== null && entry.expiresAt <= kv.now) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
      const ttl = options?.expirationTtl;
      store.set(key, { value, expiresAt: ttl === undefined ? null : kv.now + ttl });
    },
  };
  return kv as unknown as FakeKV;
}

export type FetchCall = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
};
export type MockResponse = { status: number; body?: unknown } | Error;

export function createFetchMock(responses: MockResponse[]) {
  const calls: FetchCall[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const index = Math.min(calls.length, responses.length - 1);
    calls.push({
      method: init?.method ?? "GET",
      url: String(input),
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const response = responses[index];
    if (response instanceof Error) throw response;
    return new Response(response.body === undefined ? null : JSON.stringify(response.body), {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetch: fetchFn, calls };
}
