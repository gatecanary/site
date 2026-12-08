// Test fakes shared by Task 3 and Task 4. No network, no real KV.
//
// createFakeKV(): KVNamespace subset with get(key) and
//   put(key, value, { expirationTtl } | { expiration }) (expiration = absolute Unix seconds).
//   kv.advance(sec) moves the fake clock forward; entries whose expiry passed read as null.
//   kv.now is the fake clock in seconds (starts at 0).
//   Like real Workers KV, put throws when expirationTtl < 60 or expiration < now + 60,
//   and throws (429) on a second put to the same key less than 1 s of fake time after the last one.
//   kv.puts counts successful put calls.
//   delete(key) removes an entry.
//
// createFetchMock(responses): fetch replacement. `responses` is a list; call N
//   returns responses[N] (the last one repeats). A response is { status, body? }
//   (body is JSON-encoded) or an Error (the call rejects).
//   mock.fetch is the fetch function; mock.calls records each call as
//   { method, url, headers, body } with body parsed from JSON (undefined if none).

export type FakeKV = KVNamespace & { now: number; puts: number; advance(sec: number): void };

export function createFakeKV(): FakeKV {
  const store = new Map<string, { value: string; expiresAt: number | null }>();
  const lastPut = new Map<string, number>();
  const kv = {
    now: 0,
    puts: 0,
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
    async delete(key: string): Promise<void> {
      store.delete(key);
    },
    async put(
      key: string,
      value: string,
      options?: { expirationTtl?: number; expiration?: number },
    ): Promise<void> {
      const { expirationTtl: ttl, expiration } = options ?? {};
      if (ttl !== undefined && !(ttl >= 60)) {
        throw new Error("KV PUT failed: 400 Invalid expiration_ttl of " + ttl + ". Expiration TTL must be at least 60.");
      }
      if (expiration !== undefined && !(expiration >= kv.now + 60)) {
        throw new Error("KV PUT failed: 400 Invalid expiration of " + expiration + ". Expiration times must be at least 60 seconds in the future.");
      }
      const last = lastPut.get(key);
      if (last !== undefined && kv.now - last < 1) {
        throw new Error("KV PUT failed: 429 Too Many Requests (1 write per second to the same key)");
      }
      lastPut.set(key, kv.now);
      kv.puts++;
      store.set(key, {
        value,
        expiresAt: expiration ?? (ttl === undefined ? null : kv.now + ttl),
      });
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

// Segment-membership calls (GET /contacts/:id/segments, POST /contacts/:id/segments/:segment)
// are answered by the mock itself from `opts.segments` (default: the test audience "aud-1"),
// recorded in `segmentCalls` and NOT in `calls`, so the ordered `responses` stay about contacts and mail.
const SEGMENT_URL = /\/contacts\/[^/]+\/segments(\/[^/]+)?$/;

export function createFetchMock(responses: MockResponse[], opts: { segments?: string[] } = {}) {
  const calls: FetchCall[] = [];
  const segmentCalls: FetchCall[] = [];
  const segments = opts.segments ?? ["aud-1"];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    if (SEGMENT_URL.test(call.url)) {
      segmentCalls.push(call);
      const body = call.method === "GET" ? { object: "list", data: segments.map((id) => ({ id })) } : { id: "ok" };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }
    const index = Math.min(calls.length, responses.length - 1);
    calls.push(call);
    const response = responses[index];
    if (response instanceof Error) throw response;
    return new Response(response.body === undefined ? null : JSON.stringify(response.body), {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fetch: fetchFn, calls, segmentCalls };
}
