import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockFetchWithTimeout = vi.fn();
const mockIsEmailSuppressed = vi.fn();
const mockResendSend = vi.fn();
const mockStripePromoCreate = vi.fn();
const mockStripePromoUpdate = vi.fn();
const mockGetReportPlan = vi.fn();
const mockHasInitialUnlock = vi.fn();
const mockGetStripeClient = vi.fn();
const mockGetCouponIdForStage = vi.fn();

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetchWithTimeout(...args),
}));

vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
}));

vi.mock("@shared/emails/suppression", () => ({
  isEmailSuppressed: (...args: unknown[]) => mockIsEmailSuppressed(...args),
}));

vi.mock("@shared/emails/unsubscribe-token", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/unsubscribe-token")>()),
  buildUnsubscribeUrl: () => "https://test.loveiq.org/api/unsubscribe?token=x",
}));

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@features/report/server/planAccess", () => ({
  getReportPlanByPersonalReportId: (...args: unknown[]) => mockGetReportPlan(...args),
  hasInitialUnlockByPersonalReportId: (...args: unknown[]) => mockHasInitialUnlock(...args),
}));

vi.mock("@features/checkout/server/stripeCheckout", () => ({
  getStripeServerClient: () => mockGetStripeClient(),
}));

vi.mock("@features/checkout/server/promoCodes", () => ({
  getCouponIdForStage: (...args: unknown[]) => mockGetCouponIdForStage(...args),
}));

vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: mockResendSend } }),
}));

// Bypass the prod-cron-host gate in unit tests.
vi.mock("@shared/http/is-prod-cron-host", () => ({
  isProdCronHost: () => true,
}));

import { GET } from "@/app/api/cron/nurture-sequence/route";
import { __resetSystemFlagsCacheForTests } from "@shared/flags/system-flags";

const ORIGINAL_ENV = { ...process.env };

function makeRequest(token?: string): Request {
  return new Request("https://example.test/api/cron/nurture-sequence", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

interface MockFetchCall {
  match: (url: string, init?: { method?: string }) => boolean;
  respond: () => unknown;
}

/**
 * Build a fetch handler that scans `calls` for the first matching entry per
 * request. PATCH responses don't matter to the test (return-minimal).
 */
function buildFetchHandler(calls: MockFetchCall[]) {
  return (url: string, init?: { method?: string }) => {
    for (const c of calls) {
      if (c.match(url, init)) return Promise.resolve(c.respond());
    }
    // Default: empty list (lets the route harmlessly find "no candidates").
    return Promise.resolve(jsonResponse([]));
  };
}

describe("GET /api/cron/nurture-sequence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset the system-flags in-process cache (30s TTL) so a value cached by one
    // test can't leak into the next; seed nurture_sequence=enabled so the
    // kill-switch gate passes without depending on a mocked fetch round-trip.
    __resetSystemFlagsCacheForTests({ nurture_sequence: true });
    process.env = {
      ...ORIGINAL_ENV,
      CRON_SECRET: "test-cron-secret",
      SES_ACCESS_KEY_ID: "test",
      SES_SECRET_ACCESS_KEY: "test",
      SUPABASE_URL: "https://test.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-key",
      STRIPE_COUPON_50: "nurture_50",
      NEXT_PUBLIC_SITE_URL: "https://test.loveiq.org",
    };
    mockGetReportPlan.mockResolvedValue(null);
    mockHasInitialUnlock.mockResolvedValue(false);
    mockIsEmailSuppressed.mockResolvedValue(false);
    mockResendSend.mockResolvedValue({ data: { id: "msg_1" }, error: null });
    // Pricing 2.0: the single nurture discount stage is 72h → 50% off.
    mockGetCouponIdForStage.mockImplementation((stage: string) =>
      stage === "72h_no_unlock" ? "nurture_50" : null
    );
    mockGetStripeClient.mockReturnValue({
      promotionCodes: {
        create: (args: unknown) => mockStripePromoCreate(args),
        update: (id: string, args: unknown) => mockStripePromoUpdate(id, args),
      },
    });
    mockStripePromoCreate.mockResolvedValue({ id: "promo_xyz" });
    mockStripePromoUpdate.mockResolvedValue({});
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("returns 401 when authorization is wrong", async () => {
    const res = await GET(makeRequest("wrong"));
    expect(res.status).toBe(401);
  });

  it("returns 503 without CRON_SECRET", async () => {
    delete process.env.CRON_SECRET;
    const res = await GET(makeRequest("anything"));
    expect(res.status).toBe(503);
  });

  it("returns success with zero candidates across all windows", async () => {
    mockFetchWithTimeout.mockImplementation(buildFetchHandler([]));
    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.summaries["72h_no_unlock"].sent).toBe(0);
  });

  // ONE candidate window remains. The 78h call-invite stage was removed with the
  // Calendly integration on 2026-09-14, so `fetchCandidatesByAge` is called once
  // rather than dispatched through Promise.all. Still mocked by call-index, which
  // is robust against URL encoding of the timestamp.
  function mockCandidateWindows({
    seventyTwoHour,
    quoteMetadata = {},
    accessToken = "rpt_AbCdEfGhIjKlMnOpQrSt",
    patchSpy,
    unlockFeedback = jsonResponse([]),
    cohortIds,
    gateSwitchDown = false,
  }: {
    seventyTwoHour: unknown[];
    quoteMetadata?: Record<string, unknown>;
    accessToken?: string | null;
    patchSpy?: () => unknown;
    unlockFeedback?: unknown;
    /** The EUR 1.99 gate's cohort among the candidates; null answers the read with a 500. */
    cohortIds?: number[] | null;
    /** The gate's switch can't be read (its system_flags read answers 503). */
    gateSwitchDown?: boolean;
  }) {
    let personalReportCalls = 0;
    mockFetchWithTimeout.mockImplementation((url: string, init?: { method?: string }) => {
      if (
        gateSwitchDown &&
        url.includes("/rest/v1/system_flags") &&
        url.includes("report_initial_unlock_gate")
      ) {
        return Promise.resolve(jsonResponse({ message: "slow" }, 503));
      }
      if (url.includes("/rest/v1/personal_report") && url.includes("initial_gate_cohort_at")) {
        if (cohortIds === null) return Promise.resolve(jsonResponse({ message: "boom" }, 500));
        return Promise.resolve(jsonResponse((cohortIds ?? []).map((id) => ({ id }))));
      }
      if (url.includes("/rest/v1/personal_report")) {
        personalReportCalls += 1;
        if (personalReportCalls === 1) return Promise.resolve(jsonResponse(seventyTwoHour));
        return Promise.resolve(jsonResponse([]));
      }
      if (url.includes("/rest/v1/unlock_feedback")) return Promise.resolve(unlockFeedback);
      if (url.includes("/rest/v1/report_price_quote") && init?.method !== "PATCH") {
        return Promise.resolve(jsonResponse([{ id: 101, metadata: quoteMetadata }]));
      }
      if (url.includes("/rest/v1/report_access_token")) {
        return Promise.resolve(jsonResponse(accessToken ? [{ token: accessToken }] : []));
      }
      if (init?.method === "PATCH") {
        return Promise.resolve(patchSpy ? patchSpy() : jsonResponse({}, 204));
      }
      return Promise.resolve(jsonResponse([]));
    });
  }

  it("routes a 72h candidate through promo creation + send + metadata write", async () => {
    const candidate = {
      id: 42,
      survey_submission_id: 7,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "user@example.com", first_name: "Sam" } },
    };
    const patchSpy = vi.fn(() => jsonResponse({}, 204));

    mockCandidateWindows({
      seventyTwoHour: [candidate],
      quoteMetadata: { nurtureEmailsSent: [] },
      patchSpy,
    });

    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summaries["72h_no_unlock"].sent).toBe(1);

    expect(mockStripePromoCreate).toHaveBeenCalledTimes(1);
    const stripeArgs = mockStripePromoCreate.mock.calls[0][0];
    expect(stripeArgs.promotion).toEqual({ type: "coupon", coupon: "nurture_50" });
    expect(stripeArgs.max_redemptions).toBe(1);
    expect(stripeArgs.code).toMatch(/^LIQ-50-[A-Za-z0-9]{8}$/);

    expect(mockResendSend).toHaveBeenCalledTimes(1);
    const sent = mockResendSend.mock.calls[0][0];
    expect(sent.to).toBe("user@example.com");
    expect(sent.subject).toMatch(/50%.*expires/i);
    expect(sent.html).toContain(stripeArgs.code);
    // The report CTA carries from=email so a forced-paywall user who clicks it
    // gets the soft, dismissible blurred-preview experience, not the hard wall.
    expect(sent.html).toContain("from=email");
    // The webhook keeps this email's opens and clicks by these two tags: ids, no address.
    expect(sent.tags).toEqual([
      { name: "template", value: "72h_no_unlock" },
      { name: "stage", value: "72h_no_unlock" },
      { name: "sub", value: "7" },
    ]);

    expect(patchSpy).toHaveBeenCalled();
  });

  it("skips a candidate whose nurtureEmailsSent already includes the stage", async () => {
    const candidate = {
      id: 99,
      survey_submission_id: 9,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "already@example.com", first_name: "Al" } },
    };
    mockCandidateWindows({
      seventyTwoHour: [candidate],
      quoteMetadata: { nurtureEmailsSent: ["72h_no_unlock"] },
    });

    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summaries["72h_no_unlock"].sent).toBe(0);
    expect(body.summaries["72h_no_unlock"].skippedAlreadySent).toBe(1);
    expect(mockStripePromoCreate).not.toHaveBeenCalled();
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("skips a reader the unlock-feedback email went to, before any code or send", async () => {
    const candidate = {
      id: 60,
      survey_submission_id: 6,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "asked@example.com", first_name: "As" } },
    };
    mockCandidateWindows({
      seventyTwoHour: [candidate],
      unlockFeedback: jsonResponse([{ id: 1 }]),
    });

    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.summaries["72h_no_unlock"].skippedUnlockFeedback).toBe(1);
    expect(body.summaries["72h_no_unlock"].sent).toBe(0);
    expect(mockStripePromoCreate).not.toHaveBeenCalled();
    expect(mockResendSend).not.toHaveBeenCalled();
    // Only an email that went counts: a claim whose send failed has no sent_at.
    const [lookup] = mockFetchWithTimeout.mock.calls.find(([u]) =>
      String(u).includes("/rest/v1/unlock_feedback")
    )!;
    expect(String(lookup)).toContain("unlock_feedback?survey_submission_id=eq.6&select=id");
    expect(String(lookup)).not.toContain("sent_at");
  });

  it("still sends the 72h email when the unlock-feedback lookup fails", async () => {
    const candidate = {
      id: 61,
      survey_submission_id: 16,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "blip@example.com", first_name: "Bl" } },
    };
    mockCandidateWindows({
      seventyTwoHour: [candidate],
      quoteMetadata: { nurtureEmailsSent: [] },
      unlockFeedback: jsonResponse({ message: "boom" }, 503),
    });

    const body = await (await GET(makeRequest("test-cron-secret"))).json();
    expect(body.summaries["72h_no_unlock"].sent).toBe(1);
    expect(body.summaries["72h_no_unlock"].skippedUnlockFeedback).toBe(0);
  });

  it("skips a candidate who already has a paid plan", async () => {
    mockGetReportPlan.mockResolvedValueOnce("full_report");
    const candidate = {
      id: 50,
      survey_submission_id: 5,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "paid@example.com", first_name: "Pay" } },
    };
    mockCandidateWindows({
      seventyTwoHour: [candidate],
      quoteMetadata: {},
    });

    const res = await GET(makeRequest("test-cron-secret"));
    const body = await res.json();
    expect(body.summaries["72h_no_unlock"].skippedPaid).toBe(1);
    expect(mockStripePromoCreate).not.toHaveBeenCalled();
  });

  it("skips a buyer of the EUR 1.99 initial report: no 50% code beside their EUR 10 off", async () => {
    // `initial` is no report plan, so the plan check alone took them for unpaid.
    mockHasInitialUnlock.mockResolvedValueOnce(true);
    const candidate = {
      id: 51,
      survey_submission_id: 6,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "initial@example.com", first_name: "Ini" } },
    };
    mockCandidateWindows({
      seventyTwoHour: [candidate],
      quoteMetadata: {},
    });

    const res = await GET(makeRequest("test-cron-secret"));
    const body = await res.json();
    expect(mockHasInitialUnlock).toHaveBeenCalledWith(51);
    expect(body.summaries["72h_no_unlock"].skippedPaid).toBe(1);
    expect(body.summaries["72h_no_unlock"].sent).toBe(0);
    expect(mockStripePromoCreate).not.toHaveBeenCalled();
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("F-06: persists idempotency marker BEFORE Resend send", async () => {
    // Tracks the order of two operations: the PATCH on report_price_quote
    // (marker write) and the Resend send. The audit fix requires the PATCH
    // to land first so a crash mid-send does not double-deliver next hour.
    const callOrder: string[] = [];
    const patchSpy = vi.fn(() => {
      callOrder.push("patch");
      return jsonResponse({}, 204);
    });
    mockResendSend.mockImplementation(() => {
      callOrder.push("send");
      return Promise.resolve({ data: { id: "msg_1" }, error: null });
    });

    const candidate = {
      id: 7,
      survey_submission_id: 70,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "order@example.com", first_name: "Or" } },
    };
    mockCandidateWindows({
      seventyTwoHour: [candidate],
      quoteMetadata: { nurtureEmailsSent: [] },
      patchSpy,
    });

    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    expect(callOrder).toEqual(["patch", "send"]);
  });

  it("F-06: when Resend fails, marker is still persisted so retry does not double-send", async () => {
    // Simulates the "send fails after marker write" branch. Verifies:
    //  (a) the PATCH did fire (marker is written)
    //  (b) the candidate is counted in `failed`, not `sent`
    // A second cron run would now see nurtureEmailsSent include the stage and
    // skip it — the retry-safety guarantee F-06 was built for.
    const patchSpy = vi.fn(() => jsonResponse({}, 204));
    mockResendSend.mockResolvedValueOnce({
      data: null,
      error: { name: "ResendError", message: "boom" },
    });

    const candidate = {
      id: 8,
      survey_submission_id: 80,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "boom@example.com", first_name: "Bo" } },
    };
    mockCandidateWindows({
      seventyTwoHour: [candidate],
      quoteMetadata: { nurtureEmailsSent: [] },
      patchSpy,
    });

    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    expect(patchSpy).toHaveBeenCalledTimes(1);

    const body = await res.json();
    expect(body.summaries["72h_no_unlock"].sent).toBe(0);
    expect(body.summaries["72h_no_unlock"].failed).toBe(1);
  });

  describe("readers behind the EUR 1.99 gate", () => {
    const candidate = {
      id: 42,
      survey_submission_id: 7,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "gate@example.com", first_name: "Ga" } },
    };
    const urls = () => mockFetchWithTimeout.mock.calls.map((call) => String(call[0]));
    const gateOn = () =>
      __resetSystemFlagsCacheForTests({ nurture_sequence: true, report_initial_unlock_gate: true });

    it("skips the gate's cohort: no promo, no email, no quote made for them", async () => {
      gateOn();
      mockCandidateWindows({
        seventyTwoHour: [candidate],
        quoteMetadata: { nurtureEmailsSent: [] },
        cohortIds: [42],
      });

      const res = await GET(makeRequest("test-cron-secret"));
      const body = await res.json();
      expect(body.summaries["72h_no_unlock"].skippedInitialGate).toBe(1);
      expect(body.summaries["72h_no_unlock"].sent).toBe(0);
      expect(mockStripePromoCreate).not.toHaveBeenCalled();
      expect(mockResendSend).not.toHaveBeenCalled();
      expect(urls().some((url) => url.includes("/rest/v1/report_access_token"))).toBe(false);
      expect(urls().some((url) => url.includes("/rest/v1/report_price_quote"))).toBe(false);
    });

    it("emails everyone outside the cohort as today", async () => {
      gateOn();
      mockCandidateWindows({
        seventyTwoHour: [candidate],
        quoteMetadata: { nurtureEmailsSent: [] },
        cohortIds: [],
      });

      const res = await GET(makeRequest("test-cron-secret"));
      const body = await res.json();
      expect(body.summaries["72h_no_unlock"].sent).toBe(1);
      expect(body.summaries["72h_no_unlock"].skippedInitialGate).toBe(0);
    });

    it("reads the cohort as if the gate were on when its switch can't be read", async () => {
      mockCandidateWindows({
        seventyTwoHour: [candidate],
        quoteMetadata: { nurtureEmailsSent: [] },
        cohortIds: [42],
        gateSwitchDown: true,
      });

      const res = await GET(makeRequest("test-cron-secret"));
      const body = await res.json();
      expect(body.summaries["72h_no_unlock"].skippedInitialGate).toBe(1);
      expect(mockResendSend).not.toHaveBeenCalled();
    });

    it("still emails a reader outside the cohort when only the switch can't be read", async () => {
      mockCandidateWindows({
        seventyTwoHour: [candidate],
        quoteMetadata: { nurtureEmailsSent: [] },
        cohortIds: [],
        gateSwitchDown: true,
      });

      const res = await GET(makeRequest("test-cron-secret"));
      const body = await res.json();
      expect(body.summaries["72h_no_unlock"].sent).toBe(1);
    });

    it("reads no cohort while the gate is switched off", async () => {
      mockCandidateWindows({
        seventyTwoHour: [candidate],
        quoteMetadata: { nurtureEmailsSent: [] },
        cohortIds: [42],
      });

      const res = await GET(makeRequest("test-cron-secret"));
      const body = await res.json();
      expect(body.summaries["72h_no_unlock"].sent).toBe(1);
      expect(urls().some((url) => url.includes("initial_gate_cohort_at"))).toBe(false);
    });

    it("sends nothing when the cohort can't be read, and fails the run for the next to retry", async () => {
      gateOn();
      mockCandidateWindows({
        seventyTwoHour: [candidate],
        quoteMetadata: { nurtureEmailsSent: [] },
        cohortIds: null,
      });

      const res = await GET(makeRequest("test-cron-secret"));
      expect(res.status).toBe(500);
      expect(mockStripePromoCreate).not.toHaveBeenCalled();
      expect(mockResendSend).not.toHaveBeenCalled();
      // Nothing marked sent, so the reader is still a candidate on the next run.
      expect(urls().some((url) => url.includes("/rest/v1/report_price_quote"))).toBe(false);
    });
  });

  it("time-budget guard: defers all candidates when the wall-clock budget is exhausted", async () => {
    // NURTURE_TIME_BUDGET_MS=0 makes the deadline equal startMs, so the first
    // loop iteration is already past budget → no candidate is processed. Proves
    // the guard prevents work (and the Vercel timeout 5xx) under load; deferred
    // rows roll to the next hourly run (2h-wide age windows keep them eligible).
    process.env.NURTURE_TIME_BUDGET_MS = "0";
    const candidate = {
      id: 11,
      survey_submission_id: 110,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "deferred@example.com", first_name: "De" } },
    };
    mockCandidateWindows({
      seventyTwoHour: [candidate],
      quoteMetadata: { nurtureEmailsSent: [] },
    });

    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    // Candidate counted (set before the loop) but never processed → no send/promo.
    expect(body.summaries["72h_no_unlock"].candidates).toBe(1);
    expect(body.summaries["72h_no_unlock"].sent).toBe(0);
    expect(mockStripePromoCreate).not.toHaveBeenCalled();
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it("time-budget guard: invalid NURTURE_TIME_BUDGET_MS falls back to default (cron still runs)", async () => {
    // A misconfigured env must not brick the cron: a non-numeric value falls
    // back to the 42s default, so the candidate is processed normally.
    process.env.NURTURE_TIME_BUDGET_MS = "not-a-number";
    const candidate = {
      id: 12,
      survey_submission_id: 120,
      created_date_time: new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString(),
      survey_submission: { app_user: { email: "fallback@example.com", first_name: "Fa" } },
    };
    mockCandidateWindows({
      seventyTwoHour: [candidate],
      quoteMetadata: { nurtureEmailsSent: [] },
    });

    const res = await GET(makeRequest("test-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summaries["72h_no_unlock"].sent).toBe(1);
  });
});
