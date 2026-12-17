import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchWithTimeout = vi.fn();
const mockResendSend = vi.fn();
// C3 and C4's switch (features/email-journeys): off unless a test turns it on.
const mockSwitchOn = vi.fn(async (_key: string) => false);

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: Parameters<typeof mockFetchWithTimeout>) =>
    mockFetchWithTimeout(...args),
}));

vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
}));

vi.mock("@shared/http/ratelimit", () => ({
  checkCooldown: vi.fn().mockResolvedValue({ allowed: true }),
}));

vi.mock("@shared/emails/suppression", () => ({
  isEmailSuppressed: vi.fn().mockResolvedValue(false),
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: mockResendSend } }),
}));

vi.mock("@features/email-journeys/logic/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@features/email-journeys/logic/catalog")>()),
  isEmailSwitchOn: (key: string) => mockSwitchOn(key),
}));

// Bypass the prod-cron-host gate in unit tests.
vi.mock("@shared/http/is-prod-cron-host", () => ({
  isProdCronHost: () => true,
}));

import { GET } from "@/app/api/cron/invite-reminders/route";

const ORIGINAL_ENV = { ...process.env };

function makeRequest(token?: string): Request {
  return new Request("https://example.test/api/cron/invite-reminders", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

describe("GET /api/cron/invite-reminders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env = {
      ...ORIGINAL_ENV,
      CRON_SECRET: "test-cron-secret",
      SES_ACCESS_KEY_ID: "test",
      SES_SECRET_ACCESS_KEY: "test",
      SUPABASE_URL: "https://test.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-key",
      NEXT_PUBLIC_SITE_URL: "https://test.loveiq.org",
    };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("returns 503 when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;
    const res = await GET(makeRequest("anything"));
    expect(res.status).toBe(503);
  });

  it("returns 401 when authorization is missing", async () => {
    const res = await GET(makeRequest());
    expect(res.status).toBe(401);
  });

  it("returns 401 when bearer token is wrong", async () => {
    const res = await GET(makeRequest("wrong-secret"));
    expect(res.status).toBe(401);
  });

  it("returns 503 when an SES key is unset", async () => {
    delete process.env.SES_SECRET_ACCESS_KEY;
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(503);
  });

  it("returns 200 with zero summary when no paid users qualify", async () => {
    mockFetchWithTimeout.mockResolvedValueOnce({
      ok: true,
      json: async () => [], // no paid candidates
    });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.candidates).toBe(0);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  // ─── Candidate-loop depth tests ─────────────────────────────────────────────
  // Cover the per-row skip paths in the route:
  //   plan check → email check → suppressed → age window → already-invited → cooldown

  function paidRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 1,
      payment_date_time: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
      metadata: { plan: "full_report" },
      app_user: { email: "buyer@example.com", first_name: "Buyer" },
      ...overrides,
    };
  }

  function mockSupabaseSequence(
    opts: {
      candidates?: Array<ReturnType<typeof paidRow>>;
      hasInvite?: boolean;
      submissionToken?: string | null;
      /** The token recorded on the payment has been revoked since. */
      recordedRevoked?: boolean;
      /** How the submission's token lookup answers: a status, or "throw". */
      submissionLookup?: number | "throw";
    } = {}
  ) {
    const candidates = opts.candidates ?? [paidRow()];
    mockFetchWithTimeout.mockImplementation(async (url: string) => {
      if (typeof url === "string" && url.includes("/rest/v1/payment")) {
        return { ok: true, json: async () => candidates };
      }
      if (typeof url === "string" && url.includes("/rest/v1/invite_event")) {
        return { ok: true, json: async () => (opts.hasInvite ? [{ id: 1 }] : []) };
      }
      if (typeof url === "string" && url.includes("/rest/v1/personal_report")) {
        return { ok: true, json: async () => [{ survey_submission_id: 555 }] };
      }
      if (typeof url === "string" && url.includes("/rest/v1/report_access_token")) {
        const recorded = /[?&]token=eq\.([^&]+)/.exec(url)?.[1];
        if (recorded) {
          return {
            ok: true,
            json: async () =>
              opts.recordedRevoked ? [] : [{ token: decodeURIComponent(recorded) }],
          };
        }
        if (opts.submissionLookup === "throw") throw new Error("Request timeout after 8000ms");
        if (typeof opts.submissionLookup === "number") {
          return { ok: false, status: opts.submissionLookup, json: async () => ({}) };
        }
        return {
          ok: true,
          json: async () => (opts.submissionToken ? [{ token: opts.submissionToken }] : []),
        };
      }
      throw new Error(`Unexpected fetchWithTimeout call: ${url}`);
    });
  }

  // Regression, 2026-10-04: every reminder linked to bare /report, which works only in the
  // browser that took the survey. Anywhere else it was "Can't find your report", and on a
  // shared device it could open another person's report.
  it("links the reminder to the buyer's own report", async () => {
    mockResendSend.mockResolvedValue({ data: { id: "e1" } });
    mockSupabaseSequence({
      candidates: [
        paidRow({ metadata: { plan: "full_report", reportToken: "rpt_AbCdEfGhIjKlMnOpQrSt" } }),
      ],
    });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.reminder2Sent + body.reminder1Sent).toBe(1);
    const html = mockResendSend.mock.calls[0]![0].html as string;
    expect(html).toContain("/report/rpt_AbCdEfGhIjKlMnOpQrSt?invite=1&amp;from=email");
    expect(html).not.toMatch(/\/report\?invite=1/);
    // Tagged with the reminder it is, so a return through it is named.
    const reminder = body.reminder1Sent === 1 ? 1 : 2;
    expect(html).toContain(
      `?invite=1&amp;from=email&amp;utm_source=email&amp;utm_medium=nurture&amp;utm_campaign=invite_reminder_${reminder}`
    );
  });

  it("reads only full-report and All 14 payments, so EUR 1.99 rows never take the 200 slots", async () => {
    mockSupabaseSequence();
    await GET(makeRequest("test-cron-secret"));
    const query = mockFetchWithTimeout.mock.calls
      .map(([url]) => String(url))
      .find((url) => url.includes("/rest/v1/payment"));
    expect(query).toContain("metadata->>plan=in.(full_report,all_reports)");
  });

  it("finds an older buyer's link through their report's submission", async () => {
    mockResendSend.mockResolvedValue({ data: { id: "e1" } });
    mockSupabaseSequence({
      candidates: [paidRow({ personal_report_id: 42 })],
      submissionToken: "rpt_ZyXwVuTsRqPoNmLkJiHg",
    });
    await GET(makeRequest("test-cron-secret"));
    expect(mockResendSend.mock.calls[0]![0].html as string).toContain(
      "/report/rpt_ZyXwVuTsRqPoNmLkJiHg?invite=1"
    );
  });

  // checkCooldown sets the year-long key as it checks. Called before the lookup, a buyer
  // whose link was not found lost their reminder for a year without being sent anything.
  it("spends the reminder's cooldown only once a link is found", async () => {
    const { checkCooldown } = await import("@shared/http/ratelimit");
    vi.mocked(checkCooldown).mockClear();
    mockSupabaseSequence({
      candidates: [paidRow({ personal_report_id: 42 })],
      submissionToken: null,
    });
    await GET(makeRequest("test-cron-secret"));
    expect(checkCooldown).not.toHaveBeenCalled();
  });

  it("falls back to the submission's live link when the recorded one was revoked", async () => {
    mockResendSend.mockResolvedValue({ data: { id: "e1" } });
    mockSupabaseSequence({
      candidates: [
        paidRow({
          personal_report_id: 42,
          metadata: { plan: "full_report", reportToken: "rpt_AbCdEfGhIjKlMnOpQrSt" },
        }),
      ],
      recordedRevoked: true,
      submissionToken: "rpt_ZyXwVuTsRqPoNmLkJiHg",
    });
    await GET(makeRequest("test-cron-secret"));
    const html = mockResendSend.mock.calls[0]![0].html as string;
    expect(html).toContain("/report/rpt_ZyXwVuTsRqPoNmLkJiHg?invite=1");
    expect(html).not.toContain("rpt_AbCdEfGhIjKlMnOpQrSt");
  });

  it("asks only for links /api/report would still open (not revoked, not expired)", async () => {
    mockResendSend.mockResolvedValue({ data: { id: "e1" } });
    mockSupabaseSequence({
      candidates: [
        paidRow({
          personal_report_id: 42,
          metadata: { plan: "full_report", reportToken: "rpt_AbCdEfGhIjKlMnOpQrSt" },
        }),
      ],
      recordedRevoked: true,
      submissionToken: "rpt_ZyXwVuTsRqPoNmLkJiHg",
    });
    await GET(makeRequest("test-cron-secret"));
    const lookups = mockFetchWithTimeout.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes("/rest/v1/report_access_token"));
    expect(lookups).toHaveLength(2);
    for (const u of lookups) {
      expect(u).toContain("revoked_at=is.null");
      expect(u).toContain("or=(expires_at.is.null,expires_at.gt.");
    }
  });

  it("counts a refused link lookup as an error, not as a buyer with no link", async () => {
    mockSupabaseSequence({
      candidates: [paidRow({ personal_report_id: 42 })],
      submissionLookup: 503,
    });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.errors).toBe(1);
    expect(body.skippedNoToken).toBe(0);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("carries on with the other buyers when one lookup throws", async () => {
    mockResendSend.mockResolvedValue({ data: { id: "e1" } });
    mockSupabaseSequence({
      candidates: [
        paidRow({ id: 1, personal_report_id: 42 }),
        paidRow({
          id: 2,
          app_user: { email: "second@example.com", first_name: "Second" },
          metadata: { plan: "full_report", reportToken: "rpt_AbCdEfGhIjKlMnOpQrSt" },
        }),
      ],
      submissionLookup: "throw",
    });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.errors).toBe(1);
    expect(body.reminder1Sent + body.reminder2Sent).toBe(1);
    expect(mockResendSend.mock.calls[0]![0].to).toBe("second@example.com");
  });

  it("sends nothing to a buyer whose link cannot be found, rather than a dead link", async () => {
    mockSupabaseSequence({
      candidates: [paidRow({ personal_report_id: 42 })],
      submissionToken: null,
    });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.skippedNoToken).toBe(1);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("skips rows whose metadata.plan is not full_report or all_reports", async () => {
    mockSupabaseSequence({ candidates: [paidRow({ metadata: { plan: "essentials" } })] });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.candidates).toBe(1);
    expect(body.skippedWrongPlan).toBe(1);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("skips rows with no email", async () => {
    mockSupabaseSequence({
      candidates: [paidRow({ app_user: { email: null, first_name: null } })],
    });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.skippedNoEmail).toBe(1);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("skips rows whose payment_date_time falls outside the reminder window", async () => {
    // Use a very recent payment so reminderForAge returns null (under Reminder 1 min days).
    const tooRecent = paidRow({ payment_date_time: new Date().toISOString() });
    mockSupabaseSequence({ candidates: [tooRecent] });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.skippedOutOfWindow).toBe(1);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("skips rows where the user has already sent an invite", async () => {
    mockSupabaseSequence({ hasInvite: true });
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.skippedAlreadyInvited).toBe(1);
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  // ─── C3 and C4 redesigned (features/email-journeys) ─────────────────────────────

  describe("with C3 and C4's switch on", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const daysAgo = (d: number) => new Date(Date.now() - d * DAY).toISOString();
    const withToken = (d: number) =>
      paidRow({
        payment_date_time: daysAgo(d),
        personal_report_id: 77,
        metadata: { plan: "full_report", reportToken: "rpt_AbCdEfGhIjKlMnOpQrSt" },
      });

    beforeEach(() => {
      mockSwitchOn.mockImplementation(async (key: string) => key === "c3c4");
      mockResendSend.mockResolvedValue({ data: { id: "e1" } });
    });
    afterEach(() => {
      mockSwitchOn.mockImplementation(async () => false);
    });

    it.each([
      [3.2, 1],
      [4.9, 1],
      [5.1, 2],
      [20.5, 2],
    ])(
      "day %s gets reminder %s, the new design, tagged with its stage and reader",
      async (age, expected) => {
        mockSupabaseSequence({ candidates: [withToken(age)] });
        const body = await (await GET(makeRequest("test-cron-secret"))).json();
        expect(expected === 1 ? body.reminder1Sent : body.reminder2Sent).toBe(1);
        const payload = mockResendSend.mock.calls[0]![0] as {
          subject: string;
          html: string;
          tags: unknown;
        };
        expect(payload.subject).toBe(
          expected === 1 ? "Could this help a friend?" : "Why keep this to yourself?"
        );
        expect(payload.html).toContain(
          expected === 1 ? "Yours stays private" : "One invite, their own report"
        );
        expect(payload.html).toContain(`utm_campaign=invite_reminder_${expected}`);
        expect(payload.tags).toEqual([
          { name: "template", value: `invite_reminder_${expected}` },
          { name: "stage", value: `invite_reminder_${expected}` },
          { name: "sub", value: "555" },
        ]);
      }
    );

    it("sends nothing before day 3 or from day 21", async () => {
      mockSupabaseSequence({ candidates: [withToken(2.5), withToken(21.5)] });
      const body = await (await GET(makeRequest("test-cron-secret"))).json();
      expect(body.reminder1Sent + body.reminder2Sent).toBe(0);
      expect(body.skippedOutOfWindow).toBe(2);
    });
  });

  it("keeps today's days (3 to 7, then 7 to 21) and emails while the switch is off, tagged with its stage and reader", async () => {
    mockResendSend.mockResolvedValue({ data: { id: "e1" } });
    mockSupabaseSequence({
      candidates: [
        paidRow({
          payment_date_time: new Date(Date.now() - 5.5 * 24 * 60 * 60 * 1000).toISOString(),
          personal_report_id: 9,
          metadata: { plan: "full_report", reportToken: "rpt_AbCdEfGhIjKlMnOpQrSt" },
        }),
      ],
    });
    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.reminder1Sent).toBe(1);
    const payload = mockResendSend.mock.calls[0]![0] as { html: string; tags?: unknown };
    expect(payload.tags).toEqual([
      { name: "template", value: "invite_reminder_1" },
      { name: "stage", value: "invite_reminder_1" },
      { name: "sub", value: "555" },
    ]);
    expect(payload.html).not.toContain("Yours stays private");
  });
});
