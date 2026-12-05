import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Resend webhook recording which A/B arm an email was sent with.
 *
 * This is the whole mechanism that makes the five email experiments readable.
 * Before 2026-09-19 `pickEmailVariant` picked a template and that was the end of
 * it — no column, no analytics property, no tag — so Marcus's "daily chart with
 * CVR per experiment" could only ever have shown the one landing test and
 * silently omitted five others.
 */
const {
  mockFetch,
  mockVerify,
  mockNotifySlack,
  mockAddToSuppression,
  mockWarn,
  mockNoteReaderReturn,
} = vi.hoisted(() => ({
  mockFetch: vi.fn(),
  mockVerify: vi.fn(),
  mockNotifySlack: vi.fn(),
  mockAddToSuppression: vi.fn(),
  mockWarn: vi.fn(),
  mockNoteReaderReturn: vi.fn(),
}));

vi.mock("svix", () => ({
  Webhook: class {
    verify(...args: unknown[]) {
      return mockVerify(...args);
    }
  },
}));
vi.mock("@upstash/redis", () => ({ Redis: class {} }));
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetch(...args),
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: (...a: unknown[]) => mockWarn(...a), error: vi.fn() },
}));
vi.mock("@shared/observability/slack", () => ({
  notifySlack: (...args: unknown[]) => mockNotifySlack(...args),
  maskEmail: (e: string) => e,
  escapeSlack: (s: string) => s,
}));
vi.mock("@shared/emails/suppression", () => ({
  addToSuppression: (...args: unknown[]) => mockAddToSuppression(...args),
}));
// The "Came back" thread reply a click sets off: what it is handed (its rules are its own tests').
vi.mock("@features/attribution/server/return-ping", () => ({
  noteReaderReturn: (...args: unknown[]) => mockNoteReaderReturn(...args),
}));

import { POST } from "@/app/api/resend/webhook/route";
import { flushAfterResponse } from "@shared/http/after-response";

function request() {
  return new Request("https://www.loveiq.org/api/resend/webhook", {
    method: "POST",
    headers: {
      "svix-id": `msg_${Math.random().toString(36).slice(2)}`,
      "svix-timestamp": "1",
      "svix-signature": "v1,x",
    },
    body: "{}",
  });
}

/** The RPC call the webhook makes to bump a counter, if it made one. */
function counterCall(): Record<string, unknown> | null {
  const call = mockFetch.mock.calls.find((c) =>
    String(c[0]).includes("rpc/bump_email_experiment_event")
  );
  if (!call) return null;
  return JSON.parse((call[1] as { body: string }).body) as Record<string, unknown>;
}

describe("resend webhook: per-arm experiment counters", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_WEBHOOK_SECRET = "whsec_test";
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
    // The idempotency claim and the counter both go through fetchWithTimeout.
    mockFetch.mockResolvedValue({ ok: true, status: 201, headers: new Headers() });
    mockAddToSuppression.mockResolvedValue(true);
  });

  it("records the arm Resend echoes back, stripping the email. prefix", async () => {
    mockVerify.mockReturnValue({
      type: "email.opened",
      data: {
        to: ["a@example.com"],
        tags: [
          { name: "exp", value: "survey-complete" },
          { name: "arm", value: "b" },
        ],
      },
    });
    const res = await POST(request());
    expect(res.status).toBe(200);
    const body = counterCall();
    expect(body, "the counter RPC must have been called").not.toBeNull();
    expect(body!.p_experiment).toBe("survey-complete");
    expect(body!.p_arm).toBe("b");
    // "opened", not "email.opened" — the readout groups on the bare type.
    expect(body!.p_event_type).toBe("opened");
  });

  it("counts delivered, which is the denominator", async () => {
    /**
     * An email that never arrived cannot be opened, so counting sends instead
     * would penalise whichever arm happened to draw more dead addresses — noise
     * with nothing to do with the copy under test.
     */
    mockVerify.mockReturnValue({
      type: "email.delivered",
      data: {
        to: ["a@example.com"],
        tags: [
          { name: "exp", value: "invite" },
          { name: "arm", value: "a" },
        ],
      },
    });
    await POST(request());
    expect(counterCall()?.p_event_type).toBe("delivered");
  });

  it("counts a complaint against its arm too", async () => {
    // A variant that gets marked as spam more often is a result, not noise.
    mockVerify.mockReturnValue({
      type: "email.complained",
      data: {
        to: ["a@example.com"],
        tags: [
          { name: "exp", value: "report-share" },
          { name: "arm", value: "c" },
        ],
      },
    });
    await POST(request());
    expect(counterCall()?.p_event_type).toBe("complained");
    // …and the suppression behaviour it already had is untouched.
    expect(mockAddToSuppression).toHaveBeenCalled();
  });

  it("records nothing for an untagged email", async () => {
    /**
     * Every transactional send is untagged, as is every A/B email sent before
     * this shipped. Bucketing those into a default arm would invent data, and
     * the arm they would land in is the one that looks like a winner.
     */
    mockVerify.mockReturnValue({ type: "email.opened", data: { to: ["a@example.com"] } });
    await POST(request());
    expect(counterCall()).toBeNull();
  });

  it("records nothing when only one of the two tags is present", async () => {
    mockVerify.mockReturnValue({
      type: "email.opened",
      data: { to: ["a@example.com"], tags: [{ name: "exp", value: "survey-paused" }] },
    });
    await POST(request());
    expect(counterCall()).toBeNull();
  });

  it("counts no test send: staging mails Resend's test addresses through this same webhook", async () => {
    const tagged = (to: string) => ({
      type: "email.sent",
      data: {
        to: [to],
        tags: [
          { name: "exp", value: "survey-complete" },
          { name: "arm", value: "a" },
        ],
      },
    });
    mockVerify.mockReturnValue(tagged(" Delivered@Resend.dev"));
    await POST(request());
    expect(counterCall(), "a resend.dev recipient is a test send").toBeNull();
    for (const reader of ["reader@resend.dev.example.com", "reader@notresend.dev"]) {
      mockFetch.mockClear();
      mockVerify.mockReturnValue(tagged(reader));
      await POST(request());
      expect(counterCall(), `only the resend.dev domain itself, not ${reader}`).not.toBeNull();
    }
  });

  it("accepts tags as a plain object as well as an array", async () => {
    // Resend has shipped both shapes depending on the API version that created
    // the send; handling one silently records nothing the day they change it.
    mockVerify.mockReturnValue({
      type: "email.clicked",
      data: { to: ["a@example.com"], tags: { exp: "survey-paused", arm: "a" } },
    });
    await POST(request());
    expect(counterCall()?.p_experiment).toBe("survey-paused");
    expect(counterCall()?.p_arm).toBe("a");
  });

  it("buckets the day in Berlin, not UTC", async () => {
    /**
     * PINNED TO A MOMENT WHERE THE TWO DIFFER. Written first as
     * `expect(day).toBe(<Berlin today>)`, which passes for 22 hours a day
     * whichever timezone the code uses — a mutation swapping Berlin for UTC
     * survived it. 22:30 UTC is already the next day in Berlin, so the two
     * answers are different strings and the assertion has something to catch.
     */
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-09-19T22:30:00.000Z"));
      mockVerify.mockReturnValue({
        type: "email.opened",
        data: { to: ["a@example.com"], tags: { exp: "invite", arm: "a" } },
      });
      await POST(request());
      const day = counterCall()?.p_day as string;
      expect(day).toBe("2026-09-20"); // Berlin
      expect(day).not.toBe("2026-09-19"); // UTC
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not double-count when Resend retries the same event", async () => {
    /**
     * LOAD-BEARING ORDERING. `recordExperimentEvent` runs AFTER the svix_id
     * claim, which returns early on a replay — so a retry cannot inflate a
     * counter. Move the call three lines up and every Resend retry inflates the
     * arm it belongs to, which can flip which variant the digest calls a winner.
     * Nothing else in the suite pins that order.
     *
     * The claim is a POST to resend_webhook_event that answers 409 on a
     * duplicate, which is what the second call simulates here.
     */
    const tagged = {
      type: "email.opened",
      data: { to: ["a@example.com"], tags: { exp: "survey-complete", arm: "b" } },
    };
    mockVerify.mockReturnValue(tagged);

    // First delivery: claim succeeds (201), counter is written.
    mockFetch.mockResolvedValue({ ok: true, status: 201, headers: new Headers() });
    await POST(request());
    expect(counterCall(), "first delivery must count").not.toBeNull();

    // Retry of the SAME svix_id: the claim 409s and the handler returns early.
    vi.clearAllMocks();
    mockVerify.mockReturnValue(tagged);
    mockFetch.mockResolvedValue({ ok: false, status: 409, headers: new Headers() });
    const res = await POST(request());
    expect(res.status).toBe(200);
    expect(counterCall(), "a replay must not count again").toBeNull();
  });

  it("skips the counter when the replay guard failed open", async () => {
    /**
     * `claimResendEvent` fails OPEN on a Supabase error, which was harmless while
     * every downstream effect was idempotent. A counter is an INCREMENT: fail
     * open, Supabase recovers, Resend retries, the claim commits the second time
     * — and one click is counted twice, asymmetrically across arms, during
     * exactly the incident where nobody is reading the digest closely.
     *
     * A missed count is recoverable (both arms lose in expectation, the rate is
     * unchanged); a double count is not, because afterwards nothing distinguishes
     * the duplicate row.
     */
    mockVerify.mockReturnValue({
      type: "email.clicked",
      data: { to: ["a@example.com"], tags: { exp: "invite", arm: "b" } },
    });
    // The claim POST returns 500 → fail open → the handler proceeds…
    mockFetch.mockImplementation((url: string) =>
      String(url).includes("resend_webhook_event")
        ? Promise.resolve({ ok: false, status: 500, headers: new Headers() })
        : Promise.resolve({ ok: true, status: 200, headers: new Headers() })
    );
    const res = await POST(request());
    expect(res.status).toBe(200);
    // …but does not increment anything.
    expect(counterCall()).toBeNull();
  });

  it("skips the counter when there is no svix id to dedupe on", async () => {
    // No claim at all means no replay protection, so an increment behind it
    // would inflate on every Resend retry.
    mockVerify.mockReturnValue({
      type: "email.clicked",
      data: { to: ["a@example.com"], tags: { exp: "invite", arm: "a" } },
    });
    const noId = new Request("https://www.loveiq.org/api/resend/webhook", {
      method: "POST",
      headers: { "svix-timestamp": "1", "svix-signature": "v1,x" },
      body: "{}",
    });
    const res = await POST(noId);
    expect(res.status).toBe(200);
    expect(counterCall()).toBeNull();
  });

  it("does not throw on a verified payload with no type", async () => {
    /**
     * This handler is the first place that DEREFERENCES payload.type rather than
     * comparing it. Before the counter, a payload missing the field fell through
     * every branch to a 200; a bare `.replace()` on it would throw a TypeError
     * outside any try/catch, 500, and start a Resend retry storm.
     */
    mockVerify.mockReturnValue({ data: { to: ["a@example.com"] } });
    const res = await POST(request());
    expect(res.status).toBe(200);
  });

  it("warns when the counter RPC answers non-ok", async () => {
    /**
     * THE MOST LIKELY WAY THIS FEATURE NEVER WORKS. `fetchWithTimeout` resolves
     * on any HTTP status and only throws on abort or a network error, so
     * discarding the Response made every failure silent — including deploying
     * this code before applying the migration, which answers 404 PGRST202. Every
     * counter write would be dropped, the digest would print "results start
     * accumulating from this deploy" every morning forever, and nothing anywhere
     * would say so.
     */
    mockVerify.mockReturnValue({
      type: "email.clicked",
      data: { to: ["a@example.com"], tags: { exp: "invite", arm: "a" } },
    });
    mockFetch.mockImplementation((url: string) =>
      String(url).includes("bump_email_experiment_event")
        ? Promise.resolve({ ok: false, status: 404, headers: new Headers() })
        : Promise.resolve({ ok: true, status: 201, headers: new Headers() })
    );
    const res = await POST(request());
    expect(res.status).toBe(200);
    const warned = mockWarn.mock.calls.some((c) =>
      String(c[1] ?? "").includes("email experiment counter non-ok")
    );
    expect(warned, "a 404 from the counter RPC must be logged, not swallowed").toBe(true);
  });

  it("does not fail the webhook when the counter write throws", async () => {
    /**
     * The webhook's real job is suppressing bounces and complaints. An
     * experiment counter is not worth a non-200 that makes Resend retry, or a
     * hard bounce that never gets suppressed.
     */
    mockVerify.mockReturnValue({
      type: "email.bounced",
      data: { to: ["a@example.com"], tags: { exp: "invite", arm: "b" } },
    });
    mockFetch.mockImplementation((url: string) =>
      String(url).includes("bump_email_experiment_event")
        ? Promise.reject(new Error("counter is down"))
        : Promise.resolve({ ok: true, status: 201, headers: new Headers() })
    );
    const res = await POST(request());
    expect(res.status).toBe(200);
    // The suppression still happened — the point of the whole endpoint.
    expect(mockAddToSuppression).toHaveBeenCalled();
  });
});

describe("resend webhook: a send Resend suppressed", () => {
  /**
   * Resend refuses to send to an address on its account suppression list and
   * reports it as email.suppressed. The event was ignored, so the address never
   * reached email_suppression and every later email to it was sent and refused.
   */
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_WEBHOOK_SECRET = "whsec_test";
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
    mockFetch.mockResolvedValue({ ok: true, status: 201, headers: new Headers() });
    mockAddToSuppression.mockResolvedValue(true);
    mockVerify.mockReturnValue({
      type: "email.suppressed",
      data: { to: ["Fake@Example.com"], suppressed: { type: "OnAccountSuppressionList" } },
    });
  });

  it("records the address as undeliverable, only if absent, without a Slack ping", async () => {
    const res = await POST(request());
    expect(res.status).toBe(200);
    // ifAbsent: an address already recorded as a complaint keeps that label.
    expect(mockAddToSuppression).toHaveBeenCalledWith("fake@example.com", "hard_bounce", {
      ifAbsent: true,
    });
    expect(mockNotifySlack).not.toHaveBeenCalled();
  });
});

describe("resend webhook: a suppression write that fails", () => {
  /**
   * The write used to come after the replay guard, and its failure was swallowed: the
   * event was claimed and answered 200, so Resend never retried, and a complaint lost
   * to a Supabase blip left the address on every list.
   */
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_WEBHOOK_SECRET = "whsec_test";
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
    mockFetch.mockResolvedValue({ ok: true, status: 201, headers: new Headers() });
    mockVerify.mockReturnValue({
      type: "email.complained",
      data: { to: ["a@example.com"], tags: { exp: "invite", arm: "b" } },
    });
  });

  const claimed = () =>
    mockFetch.mock.calls.filter((c) => String(c[0]).includes("resend_webhook_event")).length;

  it("answers 503 before claiming the event, so Resend redelivers it", async () => {
    mockAddToSuppression.mockResolvedValue(false);
    const res = await POST(request());
    expect(res.status).toBe(503);
    expect(claimed()).toBe(0);
    expect(counterCall()).toBeNull();
    expect(mockNotifySlack).not.toHaveBeenCalled();
  });

  it("processes the redelivery in full, once", async () => {
    mockAddToSuppression.mockResolvedValueOnce(false).mockResolvedValue(true);
    const req = request();
    const retry = new Request(req.url, { method: "POST", headers: req.headers, body: "{}" });
    expect((await POST(req)).status).toBe(503);
    expect((await POST(retry)).status).toBe(200);
    expect(mockAddToSuppression).toHaveBeenCalledTimes(2);
    expect(mockAddToSuppression).toHaveBeenLastCalledWith("a@example.com", "complaint");
    expect(claimed()).toBe(1);
    expect(counterCall()).toMatchObject({ p_event_type: "complained" });
    expect(mockNotifySlack).toHaveBeenCalledTimes(1);
  });

  it("does not hold up events that call for no suppression", async () => {
    mockAddToSuppression.mockResolvedValue(false);
    mockVerify.mockReturnValue({ type: "email.delivered", data: { to: ["a@example.com"] } });
    expect((await POST(request())).status).toBe(200);
    expect(mockAddToSuppression).not.toHaveBeenCalled();
  });
});

describe("resend webhook: which reason a suppression keeps", () => {
  /**
   * The upsert merges, so a bounce after a complaint used to relabel the address
   * "hard_bounce" and the complaint, the reason that matters, was lost.
   */
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_WEBHOOK_SECRET = "whsec_test";
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
    mockFetch.mockResolvedValue({ ok: true, status: 201, headers: new Headers() });
    mockAddToSuppression.mockResolvedValue(true);
  });

  it("a bounce only records an address not listed yet", async () => {
    mockVerify.mockReturnValue({ type: "email.bounced", data: { to: ["a@example.com"] } });
    expect((await POST(request())).status).toBe(200);
    expect(mockAddToSuppression).toHaveBeenCalledWith("a@example.com", "hard_bounce", {
      ifAbsent: true,
    });
  });

  it("a complaint overwrites whatever was recorded", async () => {
    mockVerify.mockReturnValue({ type: "email.complained", data: { to: ["a@example.com"] } });
    expect((await POST(request())).status).toBe(200);
    expect(mockAddToSuppression).toHaveBeenCalledWith("a@example.com", "complaint");
  });
});

describe("resend webhook: each nurture email's own events", () => {
  /**
   * The nurture send tags every email with its stage and the reader's submission, and the
   * webhook keeps the email's delivery, opens and clicks by them (email_message_event): the
   * campaign table on the admin's Report page counts those.
   */
  /**
   * Production's backend: the reader lookup answers the submission's owner (as stored: case and
   * spaces kept), or fails; the insert and the replay guard answer as asked.
   */
  const route = (
    opts: {
      owner?: string | null;
      lookup?: number | "throw";
      insert?: number | "throw";
      claim?: number;
    } = {}
  ) =>
    mockFetch.mockImplementation((url: string) => {
      const u = String(url);
      const fail = (status: number) =>
        Promise.resolve({ ok: false, status, headers: new Headers() });
      if (u.includes("/rest/v1/survey_submission?")) {
        if (opts.lookup === "throw") return Promise.reject(new Error("down"));
        if (opts.lookup) return fail(opts.lookup);
        const owner = opts.owner === undefined ? "Reader@Example.com " : opts.owner;
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => (owner === null ? [] : [{ app_user: { email: owner } }]),
        });
      }
      if (u.endsWith("/rest/v1/email_message_event")) {
        if (opts.insert === "throw") return Promise.reject(new Error("down"));
        if (opts.insert) return fail(opts.insert);
      }
      if (u.includes("resend_webhook_event") && opts.claim) return fail(opts.claim);
      return Promise.resolve({ ok: true, status: 201, headers: new Headers() });
    });

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_WEBHOOK_SECRET = "whsec_test";
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
    route();
    mockAddToSuppression.mockResolvedValue(true);
  });

  const EMAIL_ID = "4ef9a417-02e9-4d39-ad75-9611e0fcc33c";
  const nurture = (
    type: string,
    data: Record<string, unknown> = {},
    tags: unknown = { stage: "72h_no_unlock", sub: "42" }
  ) => ({
    type,
    created_at: "2026-10-15T09:30:00.000Z",
    data: {
      email_id: EMAIL_ID,
      // When the email was created, the same for all its events: not the event's time.
      created_at: "2026-10-15T08:00:00.000Z",
      to: ["reader@example.com"],
      tags,
      ...data,
    },
  });
  /** The insert the webhook made, if it made one. */
  const insert = () => {
    const call = mockFetch.mock.calls.find((c) =>
      String(c[0]).endsWith("/rest/v1/email_message_event")
    );
    return call ? (call[1] as { body: string; headers: Record<string, string> }) : null;
  };

  it.each(["sent", "delivered", "opened", "clicked", "bounced", "complained"])(
    "keeps an email's %s by the tags its send carried",
    async (kind) => {
      mockVerify.mockReturnValue(nurture(`email.${kind}`));
      expect((await POST(request())).status).toBe(200);
      const call = insert();
      expect(call, "the event must be inserted").not.toBeNull();
      expect(JSON.parse(call!.body)).toEqual({
        resend_id: EMAIL_ID,
        event_type: kind,
        stage: "72h_no_unlock",
        survey_submission_id: 42,
        first_at: "2026-10-15T09:30:00.000Z",
      });
      // The key (email, kind) keeps the first: a retry or a second open adds nothing.
      expect(call!.headers.Prefer).toContain("resolution=ignore-duplicates");
    }
  );

  it("reads the tags in either shape Resend sends", async () => {
    mockVerify.mockReturnValue(
      nurture("email.opened", {}, [
        { name: "stage", value: "72h_no_unlock" },
        { name: "sub", value: "42" },
      ])
    );
    await POST(request());
    expect(JSON.parse(insert()!.body)).toMatchObject({
      stage: "72h_no_unlock",
      survey_submission_id: 42,
    });
  });

  it("never stores the address, the IP, the user agent or the clicked link", async () => {
    mockVerify.mockReturnValue(
      nurture("email.clicked", {
        click: {
          ipAddress: "203.0.113.7",
          userAgent: "Mozilla/5.0 (iPhone)",
          link: "https://www.loveiq.org/report/rpt_SECRET?promo=LIQ-50-ABCDEFGH",
          timestamp: "2026-10-15T09:30:00.000Z",
        },
      })
    );
    await POST(request());
    const body = insert()!.body;
    expect(Object.keys(JSON.parse(body)).sort()).toEqual([
      "event_type",
      "first_at",
      "resend_id",
      "stage",
      "survey_submission_id",
    ]);
    for (const kept of ["reader@example.com", "203.0.113.7", "iPhone", "rpt_SECRET", "LIQ-50"]) {
      expect(body).not.toContain(kept);
    }
  });

  it.each([
    // null, not undefined: undefined would take the helper's default tags.
    ["no tags", null],
    ["an A/B arm's tags", { exp: "invite", arm: "a" }],
    ["a submission that is not a number", { stage: "72h_no_unlock", sub: "42 or 1=1" }],
    ["a stage outside Resend's characters", { stage: "72h no unlock", sub: "42" }],
  ])("keeps nothing for %s", async (_label, tags) => {
    mockVerify.mockReturnValue(nurture("email.opened", {}, tags));
    expect((await POST(request())).status).toBe(200);
    expect(insert()).toBeNull();
  });

  it("keeps nothing without Resend's id for the email, or for an event it does not keep", async () => {
    mockVerify.mockReturnValue(nurture("email.opened", { email_id: undefined }));
    await POST(request());
    mockVerify.mockReturnValue(nurture("email.delivery_delayed"));
    await POST(request());
    mockVerify.mockReturnValue(nurture("email.failed"));
    await POST(request());
    expect(insert()).toBeNull();
  });

  it("keeps the A/B version the send carried as its variant", async () => {
    mockVerify.mockReturnValue(
      nurture(
        "email.delivered",
        {},
        { stage: "report_ready", sub: "42", exp: "survey-complete", arm: "b" }
      )
    );
    await POST(request());
    expect(JSON.parse(insert()!.body)).toMatchObject({ stage: "report_ready", variant: "b" });
  });

  it.each([
    ["a version outside Resend's characters", "b or 1"],
    ["a version too long to be one", "a".repeat(17)],
  ])("keeps the email but no variant for %s", async (_label, arm) => {
    mockVerify.mockReturnValue(
      nurture("email.delivered", {}, { stage: "report_ready", sub: "42", arm })
    );
    await POST(request());
    const body = JSON.parse(insert()!.body) as Record<string, unknown>;
    expect(body.stage).toBe("report_ready");
    expect(body).not.toHaveProperty("variant");
  });

  /**
   * Production's webhook gets staging's emails too (one Resend account), and staging's
   * submission ids are real readers' ids on production: an event is kept only when the email
   * went to that submission's own reader.
   */
  it.each([
    ["someone else", "someone@example.com"],
    ["no reader at all", null],
  ])("keeps nothing when the email went to %s, not the submission's reader", async (_l, owner) => {
    route({ owner });
    mockVerify.mockReturnValue(nurture("email.opened"));
    expect((await POST(request())).status).toBe(200);
    expect(insert()).toBeNull();
  });

  it.each([500, "throw"] as const)(
    "keeps nothing when the reader can't be looked up (%s), and says so",
    async (lookup) => {
      route({ lookup });
      mockVerify.mockReturnValue(nurture("email.clicked"));
      expect((await POST(request())).status).toBe(200);
      expect(insert()).toBeNull();
      expect(mockWarn.mock.calls.some((c) => String(c[1] ?? "").includes("reader lookup"))).toBe(
        true
      );
    }
  );

  it("matches the reader's address whatever its case and spaces, by the submission alone", async () => {
    route({ owner: "  READER@example.COM " });
    mockVerify.mockReturnValue(nurture("email.opened", { to: [" Reader@Example.com"] }));
    await POST(request());
    expect(insert()).not.toBeNull();
    const lookup = mockFetch.mock.calls.find((c) =>
      String(c[0]).includes("/rest/v1/survey_submission?")
    );
    // The submission's id goes to the lookup, never the address.
    expect(String(lookup![0])).toContain("id=eq.42");
    expect(JSON.stringify(mockFetch.mock.calls)).not.toMatch(/reader@example\.com/i);
  });

  it("keeps no test send, without even looking the reader up", async () => {
    route({ owner: "delivered@resend.dev" });
    mockVerify.mockReturnValue(nurture("email.delivered", { to: ["delivered@resend.dev"] }));
    expect((await POST(request())).status).toBe(200);
    expect(insert()).toBeNull();
    expect(
      mockFetch.mock.calls.some((c) => String(c[0]).includes("/rest/v1/survey_submission?"))
    ).toBe(false);
  });

  it("takes the time it arrived when the event carries no valid time", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-10-15T10:00:00.000Z"));
      mockVerify.mockReturnValue({ ...nurture("email.opened"), created_at: "not a date" });
      await POST(request());
      expect(JSON.parse(insert()!.body).first_at).toBe("2026-10-15T10:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("needs no certain claim: the key is what dedupes", async () => {
    mockVerify.mockReturnValue(nurture("email.opened"));
    // The replay guard fails open on a Supabase error…
    route({ claim: 500 });
    expect((await POST(request())).status).toBe(200);
    // …and the event is still kept.
    expect(insert()).not.toBeNull();
  });

  it("is best effort: a failed insert is logged and the webhook still answers 200", async () => {
    mockVerify.mockReturnValue(nurture("email.bounced"));
    route({ insert: 404 });
    expect((await POST(request())).status).toBe(200);
    const warned = mockWarn.mock.calls.some((c) =>
      String(c[1] ?? "").includes("email message event non-ok")
    );
    expect(warned, "a non-ok insert must be logged, not swallowed").toBe(true);
    // The bounce is still suppressed: the point of the whole endpoint.
    expect(mockAddToSuppression).toHaveBeenCalled();

    route({ insert: "throw" });
    expect((await POST(request())).status).toBe(200);
  });

  describe("a click is the reader coming back", () => {
    it("hands the click to the 'Came back' reply: its email, its time and the send's", async () => {
      mockVerify.mockReturnValue(
        nurture("email.clicked", {}, { stage: "initial_gift", sub: "42" })
      );
      expect((await POST(request())).status).toBe(200);
      await flushAfterResponse();
      expect(mockNoteReaderReturn.mock.calls).toEqual([
        [
          {
            submissionId: 42,
            source: "email",
            at: new Date("2026-10-15T09:30:00.000Z"),
            via: "initial_gift",
            // The email's own creation: a click seconds after it is a scanner's.
            sentAt: "2026-10-15T08:00:00.000Z",
            userAgent: null,
          },
        ],
      ]);
    });

    it("hands over the click's own user agent, for the reply to tell a scanner by", async () => {
      mockVerify.mockReturnValue(
        nurture("email.clicked", {
          click: {
            link: "https://www.loveiq.org/report/rpt_SECRET?utm_source=email",
            userAgent: "Mozilla/5.0 (X11) HeadlessChrome/120.0",
          },
        })
      );
      await POST(request());
      await flushAfterResponse();
      expect(mockNoteReaderReturn.mock.calls[0]![0]).toMatchObject({
        userAgent: "Mozilla/5.0 (X11) HeadlessChrome/120.0",
      });
      // The link it opened is never handed on: it carries the report's token.
      expect(JSON.stringify(mockNoteReaderReturn.mock.calls[0]![0])).not.toContain("rpt_SECRET");
    });

    it("no other event is a return", async () => {
      for (const kind of ["sent", "delivered", "opened", "bounced", "complained"]) {
        mockVerify.mockReturnValue(nurture(`email.${kind}`));
        await POST(request());
      }
      await flushAfterResponse();
      expect(mockNoteReaderReturn).not.toHaveBeenCalled();
    });

    it("a click on an email sent to anyone but the submission's reader is none of theirs", async () => {
      route({ owner: "someone.else@example.com" });
      mockVerify.mockReturnValue(nurture("email.clicked"));
      await POST(request());
      mockVerify.mockReturnValue(
        nurture("email.clicked", { to: ["delivered@resend.dev"] }, { stage: "x", sub: "42" })
      );
      await POST(request());
      await flushAfterResponse();
      expect(mockNoteReaderReturn).not.toHaveBeenCalled();
    });

    it("a click on the unsubscribe link is leaving, not coming back", async () => {
      mockVerify.mockReturnValue(
        nurture("email.clicked", {
          click: { link: "https://www.loveiq.org/api/unsubscribe?token=abc&src=initial_gift" },
        })
      );
      await POST(request());
      await flushAfterResponse();
      expect(mockNoteReaderReturn).not.toHaveBeenCalled();
      // Its click is still kept as the email's own event.
      expect(insert()).not.toBeNull();
    });

    it("the webhook answers 200 whatever the reply does", async () => {
      mockNoteReaderReturn.mockRejectedValue(new Error("slack down"));
      mockVerify.mockReturnValue(nurture("email.clicked"));
      expect((await POST(request())).status).toBe(200);
      await flushAfterResponse();
      expect(mockNoteReaderReturn).toHaveBeenCalledTimes(1);
    });
  });
});

describe("resend webhook: Mira nudge delivery and opens", () => {
  const NUDGE = "3f2b6c1e-8d4a-4b7e-9a10-2c5d6e7f8a9b";
  const nudgeCall = () =>
    mockFetch.mock.calls.find((c) => String(c[0]).includes("/rest/v1/mira_nudge?"));

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_WEBHOOK_SECRET = "whsec_test";
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
    mockFetch.mockResolvedValue({ ok: true, status: 201, headers: new Headers() });
    mockAddToSuppression.mockResolvedValue(true);
  });

  it("fills the first open on the nudge's own row, once", async () => {
    mockVerify.mockReturnValue({
      type: "email.opened",
      created_at: "2026-11-20T07:05:00.000Z",
      data: { to: ["a@example.com"], tags: [{ name: "mira_nudge", value: NUDGE }] },
    });
    await POST(request());
    const call = nudgeCall();
    expect(call?.[0]).toBe(
      `https://test.supabase.co/rest/v1/mira_nudge?id=eq.${NUDGE}&opened_at=is.null`
    );
    expect(JSON.parse((call?.[1] as { body: string }).body)).toEqual({
      opened_at: "2026-11-20T07:05:00.000Z",
    });
  });

  it("fills delivered_at for a delivery", async () => {
    mockVerify.mockReturnValue({
      type: "email.delivered",
      data: { to: ["a@example.com"], tags: { mira_nudge: NUDGE } },
    });
    await POST(request());
    expect(String(nudgeCall()?.[0])).toContain("&delivered_at=is.null");
  });

  it("ignores other events, other emails and a tag that isn't a row id", async () => {
    for (const payload of [
      { type: "email.clicked", data: { to: ["a@example.com"], tags: { mira_nudge: NUDGE } } },
      { type: "email.opened", data: { to: ["a@example.com"], tags: { sub: "1" } } },
      { type: "email.opened", data: { to: ["a@example.com"], tags: { mira_nudge: "x&id=gt.0" } } },
    ]) {
      mockVerify.mockReturnValue(payload);
      await POST(request());
    }
    expect(nudgeCall()).toBeUndefined();
  });

  it("still answers 200 when the row can't be written", async () => {
    mockFetch.mockImplementation(async (url: string) =>
      String(url).includes("mira_nudge")
        ? { ok: false, status: 500, headers: new Headers() }
        : { ok: true, status: 201, headers: new Headers() }
    );
    mockVerify.mockReturnValue({
      type: "email.opened",
      data: { to: ["a@example.com"], tags: { mira_nudge: NUDGE } },
    });
    expect((await POST(request())).status).toBe(200);
  });
});

describe("resend webhook: the claim names its email", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.RESEND_WEBHOOK_SECRET = "whsec_test";
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
    mockFetch.mockResolvedValue({ ok: true, status: 201, headers: new Headers() });
    mockAddToSuppression.mockResolvedValue(true);
  });

  it("keeps Resend's email id and the send's template tag, and nothing of the reader", async () => {
    mockVerify.mockReturnValue({
      type: "email.clicked",
      data: {
        email_id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c",
        to: ["reader@example.com"],
        tags: { template: "invite", exp: "invite", arm: "b" },
        click: { link: "https://www.loveiq.org/report/rpt_SECRET", userAgent: "Mozilla/5.0" },
      },
    });
    expect((await POST(request())).status).toBe(200);
    const claim = mockFetch.mock.calls.find((c) => String(c[0]).includes("resend_webhook_event"));
    expect(JSON.parse((claim![1] as { body: string }).body)).toEqual({
      svix_id: expect.stringMatching(/^msg_/),
      event_type: "email.clicked",
      message_id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c",
      template: "invite",
    });
  });
});
