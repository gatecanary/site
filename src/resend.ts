const API = "https://api.resend.com";
export const USER_AGENT = "gatecanary-site/1.0";

// Time limit for one Resend call. A timeout is a network error (status 0, fail closed).
export const RESEND_TIMEOUT_MS = 8000;

export type Contact = { id: string; email: string; unsubscribed: boolean; createdAt: string };

/**
 * Failed Resend call. status 0 = network error or unusable response
 * (a 2xx body that is not the expected JSON). The message holds only the
 * method, a path template and the status: never an address, id or key.
 */
export class ResendError extends Error {
  constructor(
    readonly status: number,
    method: string,
    template: string,
  ) {
    super(
      status === 0
        ? `Resend ${method} ${template} failed: network error or unusable response`
        : `Resend ${method} ${template} failed with status ${status}`,
    );
    this.name = "ResendError";
  }
}

// Upper bound on segment pages followed (20 per page): a runaway cursor fails closed.
const MAX_SEGMENT_PAGES = 50;

export type EmailMessage = { from: string; to: string; subject: string; text: string; html: string };

// Resend contacts are global (docs: "Migrating from Audiences to Segments"):
// the old Audience is now a Segment. Contact calls need no audience in the
// path; the audience id is used as the segment id when a contact is created
// (createContact) or added to the segment (addToSegment).
export function createResend(apiKey: string, fetchFn: typeof fetch = fetch) {
  async function call(
    method: string,
    path: string,
    template: string,
    body?: unknown,
    okStatuses: number[] = [],
  ): Promise<Response> {
    let res: Response;
    try {
      res = await fetchFn(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          // Resend rejects requests without a User-Agent; Workers fetch sends none.
          "User-Agent": USER_AGENT,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        // A hung Resend call must not hold the request: the abort rejects, so it maps to status 0.
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      });
    } catch {
      throw new ResendError(0, method, template);
    }
    if (!res.ok && !okStatuses.includes(res.status)) {
      throw new ResendError(res.status, method, template);
    }
    return res;
  }

  // A 2xx whose body is unreadable or not a JSON object is a protocol failure:
  // status 0, like a network error, so callers treat it as "no usable answer".
  async function json(res: Response, method: string, template: string): Promise<Record<string, unknown>> {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new ResendError(0, method, template);
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new ResendError(0, method, template);
    }
    return body as Record<string, unknown>;
  }

  return {
    async getContact(email: string): Promise<Contact | null> {
      const template = "/contacts/:email";
      const res = await call("GET", `/contacts/${encodeURIComponent(email)}`, template, undefined, [404]);
      if (res.status === 404) return null;
      const c = await json(res, "GET", template);
      if (typeof c.id !== "string" || typeof c.email !== "string") {
        throw new ResendError(0, "GET", template);
      }
      return {
        id: c.id,
        email: c.email,
        unsubscribed: c.unsubscribed === true,
        createdAt: typeof c.created_at === "string" ? c.created_at : "",
      };
    },

    async createContact(audienceId: string, email: string): Promise<string> {
      const template = "/contacts";
      const res = await call("POST", "/contacts", template, {
        email,
        unsubscribed: true,
        segments: [{ id: audienceId }],
      });
      const { id } = await json(res, "POST", template);
      if (typeof id !== "string") throw new ResendError(0, "POST", template);
      return id;
    },

    // Contacts are global and can be outside the waitlist segment. Resend lists 20 segments
    // per page: follow the `after` cursor (id of the last item) while `has_more` is true.
    async inSegment(contactId: string, segmentId: string): Promise<boolean> {
      const template = "/contacts/:id/segments";
      const base = `/contacts/${encodeURIComponent(contactId)}/segments`;
      let after: string | null = null;
      for (let page = 0; page < MAX_SEGMENT_PAGES; page++) {
        const path = after === null ? base : `${base}?after=${encodeURIComponent(after)}`;
        const list = await json(await call("GET", path, template), "GET", template);
        if (!Array.isArray(list.data)) throw new ResendError(0, "GET", template);
        const ids = list.data.map((s: unknown) =>
          s !== null && typeof s === "object" ? (s as { id?: unknown }).id : undefined,
        );
        if (ids.includes(segmentId)) return true;
        if (list.has_more !== true) return false;
        const last = ids[ids.length - 1];
        // has_more without a usable, advancing cursor is a protocol failure: never loop on it.
        if (typeof last !== "string" || last === after) throw new ResendError(0, "GET", template);
        after = last;
      }
      throw new ResendError(0, "GET", template);
    },

    async addToSegment(contactId: string, segmentId: string): Promise<void> {
      await call(
        "POST",
        `/contacts/${encodeURIComponent(contactId)}/segments/${encodeURIComponent(segmentId)}`,
        "/contacts/:id/segments/:segment",
      );
    },

    async setSubscribed(contactId: string, subscribed: boolean): Promise<void> {
      await call("PATCH", `/contacts/${encodeURIComponent(contactId)}`, "/contacts/:id", {
        unsubscribed: !subscribed,
      });
    },

    async sendEmail(msg: EmailMessage): Promise<void> {
      await call("POST", "/emails", "/emails", msg);
    },
  };
}
