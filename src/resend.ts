const API = "https://api.resend.com";

export type Contact = { id: string; email: string; unsubscribed: boolean; createdAt: string };

/**
 * Failed Resend call. status 0 = network error. The message holds only the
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
        ? `Resend ${method} ${template} failed: network error`
        : `Resend ${method} ${template} failed with status ${status}`,
    );
    this.name = "ResendError";
  }
}

export type EmailMessage = { from: string; to: string; subject: string; text: string; html: string };

// Resend contacts are global (docs: "Migrating from Audiences to Segments"):
// the old Audience is now a Segment. Contact calls need no audience in the
// path; the audience id is only used as the segment id when a contact is created.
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
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ResendError(0, method, template);
    }
    if (!res.ok && !okStatuses.includes(res.status)) {
      throw new ResendError(res.status, method, template);
    }
    return res;
  }

  async function json(res: Response, method: string, template: string): Promise<Record<string, unknown>> {
    try {
      return (await res.json()) as Record<string, unknown>;
    } catch {
      throw new ResendError(res.status, method, template);
    }
  }

  return {
    async getContact(_audienceId: string, email: string): Promise<Contact | null> {
      const template = "/contacts/:email";
      const res = await call("GET", `/contacts/${encodeURIComponent(email)}`, template, undefined, [404]);
      if (res.status === 404) return null;
      const c = await json(res, "GET", template);
      return {
        id: String(c.id),
        email: String(c.email),
        unsubscribed: c.unsubscribed === true,
        createdAt: String(c.created_at),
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
      if (typeof id !== "string") throw new ResendError(res.status, "POST", template);
      return id;
    },

    async setSubscribed(_audienceId: string, contactId: string, subscribed: boolean): Promise<void> {
      await call("PATCH", `/contacts/${encodeURIComponent(contactId)}`, "/contacts/:id", {
        unsubscribed: !subscribed,
      });
    },

    async sendEmail(msg: EmailMessage): Promise<void> {
      await call("POST", "/emails", "/emails", msg);
    },
  };
}
