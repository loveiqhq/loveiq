import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The switch in lockedBlurCopy.ts decides what rides under the blur. These tests run
// in its decoy position (nothing paid past the wall) unless one says otherwise; the
// default since review 26.09 is the real copy, pinned at the boundary below and in
// lockedBlurCopy2609.test.ts.
const blurCopy = vi.hoisted(() => ({ mode: "decoy" as "real" | "decoy" }));
vi.mock("@features/report/server/lockedBlurCopy", () => ({
  get LOCKED_BLUR_COPY() {
    return blurCopy.mode;
  },
}));
vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockVerifyCsrf = vi.fn<() => Promise<boolean>>();
vi.mock("@shared/http/csrf", () => ({
  verifyCsrfToken: (...args: unknown[]) => mockVerifyCsrf(...(args as [])),
}));

const mockCheckRateLimit = vi.fn();
const mockGetClientIp = vi.fn();
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  getClientIp: (...args: unknown[]) => mockGetClientIp(...args),
}));

const mockFetchWithTimeout = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetchWithTimeout(...args),
}));

// F-12 paywall kill switch. Default ENFORCED (true) so existing tests see
// normal gating; the kill-switch test flips it to false.
const mockIsFeatureEnabled = vi.fn<() => Promise<boolean>>();
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: (...args: unknown[]) => mockIsFeatureEnabled(...(args as [])),
}));

vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
  CircuitOpenError: class CircuitOpenError extends Error {},
}));

vi.mock("@features/report/server/personalReport", () => ({
  ensurePersonalReportForSubmission: vi.fn().mockResolvedValue({ id: 99 }),
  getReportAccessPlanForSubmission: vi.fn().mockResolvedValue({
    accessPlan: null,
    archetypeTiers: {},
    personalReportId: 99,
    unlockedArchetypeColumn: [],
  }),
  recordReportSessionView: vi.fn().mockResolvedValue(undefined),
  resolveUnlockedArchetypeTiers: vi.fn(() => ({})),
  resolveUnlockedArchetypes: vi.fn(() => []),
}));

vi.mock("@features/pricing/logic/reportPricing", () => ({
  getReportPriceQuotesForContext: vi.fn().mockResolvedValue(null),
}));

// The EUR 1.99 gate's state and switch. Every resetAllMocks unsets the switch, which then
// reads as off: the suites above run as production does until the gate launches.
const mockGateEnabled = vi.fn();
const mockReadGateState = vi.fn();
const mockStampGateSeen = vi.fn();
const mockReadQuestionTimes = vi.fn();
vi.mock("@features/report/server/initialGateState", () => ({
  isInitialUnlockGateEnabled: (...args: unknown[]) =>
    mockGateEnabled(...args) ?? Promise.resolve(false),
  readInitialGateState: (...args: unknown[]) => mockReadGateState(...args),
  readSurveyQuestionTimes: (...args: unknown[]) => mockReadQuestionTimes(...args),
  stampInitialGateSeen: (...args: unknown[]) => mockStampGateSeen(...args),
}));
const mockLivePayToStart = vi.fn();
vi.mock("@features/report/server/initialUnlockGate", () => ({
  hasLivePayToStartEntitlement: (...args: unknown[]) => mockLivePayToStart(...args),
}));
const mockResolveShare = vi.fn();
vi.mock("@features/report/server/shareAccess", async () => {
  const actual = await vi.importActual<typeof import("@features/report/server/shareAccess")>(
    "@features/report/server/shareAccess"
  );
  return { ...actual, resolveShareFromToken: (...args: unknown[]) => mockResolveShare(...args) };
});
const mockVerifyShareCookie = vi.fn();
vi.mock("@features/report/server/shareVerify", async () => {
  const actual = await vi.importActual<typeof import("@features/report/server/shareVerify")>(
    "@features/report/server/shareVerify"
  );
  return {
    ...actual,
    verifyCookieForShare: (...args: unknown[]) => mockVerifyShareCookie(...args),
  };
});

// The Slack journey's "report opened" step, so a test can see whether an open was counted.
vi.mock("@features/attribution/server/journey-message", () => ({
  refreshJourneyMessage: vi.fn(),
}));
// The "Came back" thread reply: which opens are noted, and how (the rules are its own tests').
const mockNoteReaderReturn = vi.fn();
vi.mock("@features/attribution/server/return-ping", async () => {
  const actual = await vi.importActual<typeof import("@features/attribution/server/return-ping")>(
    "@features/attribution/server/return-ping"
  );
  return { ...actual, noteReaderReturn: (...args: unknown[]) => mockNoteReaderReturn(...args) };
});

process.env.SUPABASE_URL = "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";

import { GET } from "@/app/api/report/route";
import { refreshJourneyMessage } from "@features/attribution/server/journey-message";
import {
  getReportAccessPlanForSubmission,
  recordReportSessionView,
  resolveUnlockedArchetypes,
} from "@features/report/server/personalReport";
import { getReportPriceQuotesForContext } from "@features/pricing/logic/reportPricing";
import { KNOWN_ARCHETYPES } from "@features/report/server/archetypeSlug";
import { flushAfterResponse } from "@shared/http/after-response";
import { assignGateRevealArm } from "@shared/experiments/gateRevealArm";
import { buildTypicalBeliefs } from "@/data/report3-typical-beliefs";
import { madeUp, plant, unplant } from "./evidenceTestKit";

function makeRequest(sessionId = "550e8400-e29b-41d4-a716-446655440000", query = "") {
  return new Request(`http://localhost:3000/api/report?sessionId=${sessionId}${query}`);
}

function allowCsrf() {
  mockVerifyCsrf.mockResolvedValue(true);
}

function allowRateLimit() {
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 9,
    resetAt: new Date(Date.now() + 60_000),
  });
}

describe("GET /api/report", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    mockGetClientIp.mockReturnValue("1.2.3.4");
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan: null,
      archetypeTiers: {},
      personalReportId: 99,
      unlockedArchetypeColumn: [],
    });
    vi.mocked(getReportPriceQuotesForContext).mockResolvedValue(null);
    vi.mocked(recordReportSessionView).mockResolvedValue(undefined);
    mockFetchWithTimeout.mockResolvedValue({
      ok: true,
      json: async () => [],
    });
    // Default: paywall ENFORCED. Individual tests override to false.
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it("returns 403 when CSRF token is invalid", async () => {
    mockVerifyCsrf.mockResolvedValue(false);

    const res = await GET(makeRequest());
    expect(res.status).toBe(403);

    const json = await res.json();
    expect(json.error).toBe("Invalid request.");
  });

  it("returns 429 when rate limited", async () => {
    allowCsrf();
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + 20_000),
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(429);

    const json = await res.json();
    expect(json.error).toBe("Please try again later.");
    expect(res.headers.get("Retry-After")).toBeDefined();
  });

  it("lets an all-reports buyer look through every archetype within a minute", async () => {
    // Each archetype a reader switches to is one load, plus the first. At 10 a
    // minute the 11th switch answered "Too many attempts".
    allowCsrf();
    allowRateLimit();
    await GET(makeRequest());
    const [, config] = mockCheckRateLimit.mock.calls[0] as [
      string,
      { bucket: string; limit: number; windowMs: number },
    ];
    expect(config.bucket).toBe("report-view");
    expect(config.windowMs).toBe(60_000);
    expect(config.limit).toBeGreaterThanOrEqual(KNOWN_ARCHETYPES.length + 1);
  });

  it("returns 400 when sessionId is not a valid UUID", async () => {
    allowCsrf();
    allowRateLimit();

    const res = await GET(makeRequest("not-a-uuid"));
    expect(res.status).toBe(400);

    const json = await res.json();
    expect(json.error).toBe("Invalid input");
  });

  it("returns 404 when no submission matches the session id", async () => {
    allowCsrf();
    allowRateLimit();
    mockFetchWithTimeout.mockResolvedValueOnce({
      ok: true,
      json: async () => [],
    });

    const res = await GET(makeRequest());
    expect(res.status).toBe(404);

    const json = await res.json();
    expect(json.error).toBe("Report not found.");
  });

  it("returns 404 when the submission exists but scoring is missing", async () => {
    allowCsrf();
    allowRateLimit();
    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            utm_tracker: "utm_source=google",
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [],
      });

    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848"));
    expect(res.status).toBe(404);

    const json = await res.json();
    expect(json.error).toBe("Report not found.");
  });

  it("returns the report using the live submission schema shape", async () => {
    allowCsrf();
    allowRateLimit();
    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman", email: "eman@example.com" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            primary_archetype: "Spark Seeker",
            v5_primary_archetype: "Emotional Voyeur",
            percentages: { "Spark Seeker": 41 },
            v5_percentages: { "Emotional Voyeur": 63 },
            diagnostics: { overlaysEnum: { sexual_stage: "exploring" } },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            normalized_value: 3,
            survey_question: { frontend_qid: "01002" },
          },
          {
            normalized_value: 5,
            survey_question: { frontend_qid: "16013" },
          },
        ],
      });

    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848"));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json).toMatchObject({
      userName: "Eman",
      userEmail: "eman@example.com",
      ownerFirstName: null,
      viewMode: "owner",
      accessPlan: null,
      primaryArchetype: "Emotional Voyeur",
      percentages: { "Emotional Voyeur": 63 },
      reportDate: "2026-04-07T22:23:16.851299+00:00",
      diagnostics: { overlaysEnum: { sexual_stage: "exploring" } },
      snapshotAnswers: {
        currentSexualSatisfaction: 3,
        importanceOfSex: 5,
      },
      pricingQuotes: null,
      unlockedArchetypes: [],
    });
    expect("ownerToken" in json).toBe(true);

    const submissionLookupUrl = mockFetchWithTimeout.mock.calls[0][0] as string;
    const snapshotAnswerLookupUrl = mockFetchWithTimeout.mock.calls[2][0] as string;
    expect(submissionLookupUrl).toContain("created_date_time");
    expect(submissionLookupUrl).toContain("utm_tracker");
    expect(submissionLookupUrl).toContain("app_user!fk_survey_submission_user(first_name,email)");
    expect(submissionLookupUrl).not.toContain("select=id,first_name,created_at");
    expect(snapshotAnswerLookupUrl).toContain("survey_question!inner(frontend_qid)");
    expect(snapshotAnswerLookupUrl).toContain("survey_question.frontend_qid=in.(01002,16013)");
    expect(recordReportSessionView).toHaveBeenCalledWith(
      expect.objectContaining({
        ipAddress: "1.2.3.4",
        personalReportId: 99,
        userAgent: null,
        userId: 77,
      })
    );
  });

  it("F-12: unlocks the whole report (accessPlan=all_reports) when report_paywall_enforced is off", async () => {
    allowCsrf();
    allowRateLimit();
    // getReportAccessPlanForSubmission resolves to a free/no-plan user...
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan: null,
      archetypeTiers: {},
      personalReportId: 99,
      unlockedArchetypeColumn: [],
    });
    // ...but the kill switch is OFF → the route overrides to all_reports.
    mockIsFeatureEnabled.mockResolvedValue(false);
    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman", email: "eman@example.com" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            primary_archetype: "Spark Seeker",
            v5_primary_archetype: "Emotional Voyeur",
            percentages: { "Spark Seeker": 41 },
            v5_percentages: { "Emotional Voyeur": 63 },
            diagnostics: null,
          },
        ],
      })
      .mockResolvedValueOnce({ ok: true, json: async () => [] });

    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.accessPlan).toBe("all_reports");
    expect(mockIsFeatureEnabled).toHaveBeenCalledWith("report_paywall_enforced", true);
  });

  it("F-12: keeps the paywall (accessPlan stays null) when the flag is enforced", async () => {
    allowCsrf();
    allowRateLimit();
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan: null,
      archetypeTiers: {},
      personalReportId: 99,
      unlockedArchetypeColumn: [],
    });
    mockIsFeatureEnabled.mockResolvedValue(true); // enforced (default)
    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman", email: "eman@example.com" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            primary_archetype: "Spark Seeker",
            v5_primary_archetype: "Emotional Voyeur",
            percentages: { "Spark Seeker": 41 },
            v5_percentages: { "Emotional Voyeur": 63 },
            diagnostics: null,
          },
        ],
      })
      .mockResolvedValueOnce({ ok: true, json: async () => [] });

    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.accessPlan).toBeNull();
  });

  it("returns a null satisfaction snapshot answer when question 01002 is missing", async () => {
    allowCsrf();
    allowRateLimit();
    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            primary_archetype: "Spark Seeker",
            v5_primary_archetype: "Emotional Voyeur",
            percentages: { "Spark Seeker": 41 },
            v5_percentages: { "Emotional Voyeur": 63 },
            diagnostics: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [],
      });

    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848"));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.snapshotAnswers).toEqual({
      currentSexualSatisfaction: null,
      importanceOfSex: null,
    });
  });

  it("returns the purchased backend access plan when the report has been paid", async () => {
    allowCsrf();
    allowRateLimit();
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValueOnce({
      accessPlan: "full_report",
      archetypeTiers: {},
      personalReportId: 99,
      unlockedArchetypeColumn: [],
    });

    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            primary_archetype: "Spark Seeker",
            v5_primary_archetype: "Emotional Voyeur",
            percentages: { "Spark Seeker": 41 },
            v5_percentages: { "Emotional Voyeur": 63 },
            diagnostics: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [],
      });

    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848"));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.accessPlan).toBe("full_report");
  });

  it("returns pricing quotes for unpaid reports", async () => {
    allowCsrf();
    allowRateLimit();
    vi.mocked(getReportPriceQuotesForContext).mockResolvedValueOnce({
      all_reports: {
        id: 3,
        plan: "all_reports",
        currency: "EUR",
        experimentGroup: "B",
        basePriceBucket: "all_center",
        basePriceCents: 12999,
        currentPriceCents: 11499,
        chargedPriceCents: 11499,
        initialPriceCents: 12999,
        discountMultiplier: 1,
        discountStep: 0,
        pricingClusterId: "B-all_reports-all_center-tier_2-desktop-google-serious-engaged-d0",
        countryTier: "tier_2",
        countryMultiplier: 1,
        deviceType: "Desktop",
        deviceMultiplier: 1.05,
        trafficSource: "google",
        trafficMultiplier: 1.1,
        behavioralBucket: "serious",
        behavioralMultiplier: 1.2,
        engagementScore: 40,
        engagementMultiplier: 1.1,
        reportPreviewViews: 2,
        fantasySignalCount: 1,
        surveyDurationMs: 600000,
        initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
        expiresAt: "2026-05-05T10:00:00.000Z",
        checkoutStartedAt: null,
        purchasedAt: null,
        viewCount: 1,
      },
      essentials: {
        id: 1,
        plan: "essentials",
        currency: "EUR",
        experimentGroup: "B",
        basePriceBucket: "essentials_center",
        basePriceCents: 1499,
        currentPriceCents: 1499,
        chargedPriceCents: 1499,
        initialPriceCents: 1499,
        discountMultiplier: 1,
        discountStep: 0,
        pricingClusterId: "B-essentials-essentials_center-tier_2-desktop-google-serious-engaged-d0",
        countryTier: "tier_2",
        countryMultiplier: 1,
        deviceType: "Desktop",
        deviceMultiplier: 1.05,
        trafficSource: "google",
        trafficMultiplier: 1.1,
        behavioralBucket: "serious",
        behavioralMultiplier: 1.2,
        engagementScore: 40,
        engagementMultiplier: 1.1,
        reportPreviewViews: 2,
        fantasySignalCount: 1,
        surveyDurationMs: 600000,
        initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
        expiresAt: "2026-05-05T10:00:00.000Z",
        checkoutStartedAt: null,
        purchasedAt: null,
        viewCount: 1,
      },
      full_report: {
        id: 2,
        plan: "full_report",
        currency: "EUR",
        experimentGroup: "B",
        basePriceBucket: "full_center",
        basePriceCents: 2999,
        currentPriceCents: 2749,
        chargedPriceCents: 2749,
        initialPriceCents: 2999,
        discountMultiplier: 1,
        discountStep: 0,
        pricingClusterId: "B-full_report-full_center-tier_2-desktop-google-serious-engaged-d0",
        countryTier: "tier_2",
        countryMultiplier: 1,
        deviceType: "Desktop",
        deviceMultiplier: 1.05,
        trafficSource: "google",
        trafficMultiplier: 1.1,
        behavioralBucket: "serious",
        behavioralMultiplier: 1.2,
        engagementScore: 40,
        engagementMultiplier: 1.1,
        reportPreviewViews: 2,
        fantasySignalCount: 1,
        surveyDurationMs: 600000,
        initialPriceTimestamp: "2026-04-14T10:00:00.000Z",
        expiresAt: "2026-05-05T10:00:00.000Z",
        checkoutStartedAt: null,
        purchasedAt: null,
        viewCount: 1,
      },
    });

    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            primary_archetype: "Spark Seeker",
            v5_primary_archetype: "Emotional Voyeur",
            percentages: { "Spark Seeker": 41 },
            v5_percentages: { "Emotional Voyeur": 63 },
            diagnostics: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [],
      });

    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.pricingQuotes?.full_report?.currentPriceCents).toBe(2749);
  });
});

/**
 * Report 3.0's Accelerator & Brakes chapter at the HTTP boundary — what the route
 * actually ships. Gated on the same `accelUnlocked` as V2's `accelCopy`, so a
 * locked Spark Seeker receives the chapter with nothing paid past the wall, a paid
 * one receives all of it, and every other archetype its own since 02.10 (Sanjin's docs,
 * data/report3-copy). A name with no V4 copy gets null: the builders' own tests.
 */
describe("GET /api/report — Accelerator & Brakes (Report 3.0)", () => {
  /** What a locked reader's page draws blurred: the locked rows, the practice past its ramp. */
  const AB_BLURRED = [
    "Low-energy, passive encounters",
    "Spontaneity and controlled unpredictability",
    "Respect brakes that are protecting something real.",
  ];
  /**
   * Common challenges past its sample, which the slimmed page draws nothing of for a locked
   * reader (16.10): never sent to one, whichever way the blur switch is set.
   */
  const AB_PAST_WALL = ["common brakes is sex that feels predictable"];
  const AB_PROBES = [...AB_BLURRED, ...AB_PAST_WALL];

  const queueSubmission = (primary: string) => {
    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman", email: "eman@example.com" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            primary_archetype: primary,
            v5_primary_archetype: primary,
            percentages: { [primary]: 43 },
            v5_percentages: { [primary]: 43 },
            diagnostics: null,
          },
        ],
      })
      .mockResolvedValueOnce({ ok: true, json: async () => [] });
  };

  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    mockGetClientIp.mockReturnValue("1.2.3.4");
    vi.mocked(getReportPriceQuotesForContext).mockResolvedValue(null);
    vi.mocked(recordReportSessionView).mockResolvedValue(undefined);
    mockIsFeatureEnabled.mockResolvedValue(true);
    allowCsrf();
    allowRateLimit();
  });

  it("ships a locked Spark Seeker the chapter with nothing paid past the wall", async () => {
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan: null,
      archetypeTiers: {},
      personalReportId: 99,
      unlockedArchetypeColumn: [],
    });
    queueSubmission("Spark Seeker");
    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.accelerators.lockedFrom).toBe(2);
    expect(json.accelerators.practice.locked).toBe(true);
    expect(json.acceleratorsArticle.locked).toBe(true);
    const body = JSON.stringify(json);
    for (const probe of AB_PROBES) expect(body, probe).not.toContain(probe);
  });

  // Review 26.09 — Mark: "This should always be the unlocked content but blurred";
  // Fatih's call. In the switch's real position the locked chapter carries the copy
  // it draws blurred, still marked locked, so the page blurs it.
  it("ships a locked Spark Seeker the blurred rows and passages as written (real)", async () => {
    blurCopy.mode = "real";
    try {
      vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
        accessPlan: null,
        archetypeTiers: {},
        personalReportId: 99,
        unlockedArchetypeColumn: [],
      });
      queueSubmission("Spark Seeker");
      const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"));
      const json = await res.json();
      expect(json.accelerators.lockedFrom).toBe(2);
      expect(json.accelerators.practice.locked).toBe(true);
      const body = JSON.stringify(json);
      for (const probe of AB_BLURRED) expect(body, probe).toContain(probe);
      for (const probe of AB_PAST_WALL) expect(body, probe).not.toContain(probe);
    } finally {
      blurCopy.mode = "decoy";
    }
  });

  // Final review 26.09: the four V4 chapters were built for every request, so with
  // the real copy under the blur a locked reader of the DEFAULT report — which draws
  // none of them — received their paid copy in this response. Only a V4 page, which
  // says so with `v4=1`, gets them now.
  it("sends a request that is not V4 none of the four V4 chapters, even with the real copy", async () => {
    blurCopy.mode = "real";
    try {
      vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
        accessPlan: null,
        archetypeTiers: {},
        personalReportId: 99,
        unlockedArchetypeColumn: [],
      });
      queueSubmission("Spark Seeker");
      const json = await (await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848"))).json();
      for (const key of [
        "typicalBeliefs",
        "typicalBeliefsArticle",
        "accelerators",
        "acceleratorsArticle",
        "partnership",
        "fantasy",
        "fantasyArticle",
      ]) {
        expect(json[key], key).toBeNull();
      }
      const body = JSON.stringify(json);
      for (const probe of AB_PROBES) expect(body, probe).not.toContain(probe);
      // V2's own sections, which that page does draw, are untouched.
      expect(json.accelCopy).not.toBeNull();
    } finally {
      blurCopy.mode = "decoy";
    }
  });

  it("ships a paid Spark Seeker every word", async () => {
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan: "full_report",
      archetypeTiers: {},
      personalReportId: 99,
      unlockedArchetypeColumn: [],
    });
    queueSubmission("Spark Seeker");
    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"));
    const json = await res.json();
    expect(json.accelerators.lockedFrom).toBeNull();
    expect(json.acceleratorsArticle.locked).toBe(false);
    const body = JSON.stringify(json);
    for (const probe of AB_PROBES) expect(body, probe).toContain(probe);
  });

  it("ships another archetype its own chapter, locked, and V2's copy beside it", async () => {
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan: null,
      archetypeTiers: {},
      personalReportId: 99,
      unlockedArchetypeColumn: [],
    });
    queueSubmission("Emotional Voyeur");
    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"));
    const json = await res.json();
    expect(json.accelerators).not.toBeNull();
    expect(json.accelerators.lockedFrom).not.toBeNull();
    expect(json.acceleratorsArticle).toMatchObject({ locked: true });
    expect(json.accelCopy).not.toBeNull();
  });
});

/**
 * Report 3.0's Fantasy vs. Reality chapter at the HTTP boundary. Gated on the same
 * `fantasyUnlocked` as V2's `fantasyCopy` (section 27, full report only), so a
 * locked Spark Seeker receives the chapter with nothing paid past the wall, a paid
 * one receives all of it, and every other archetype its own since 02.10 (Sanjin's docs,
 * data/report3-copy). A name with no V4 copy gets null: the builders' own tests.
 */
describe("GET /api/report — Fantasy vs. Reality (Report 3.0)", () => {
  // "Common challenges" and the practice past their ramps: only ever seen blurred. Since
  // 05.10 "Common challenges" opens through its first sentence and ramps its next block,
  // sent as written as every ramp is (Sanjin: "the paywall starts at the second sentence").
  const FVR_PROBES = [
    "Reality cannot assume any of it.",
    "Finally, think in terms of translation rather than reproduction.",
    "A fantasy does not have to become reality to improve reality.",
  ];

  const queueSubmission = (primary: string) => {
    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman", email: "eman@example.com" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            primary_archetype: primary,
            v5_primary_archetype: primary,
            percentages: { [primary]: 43 },
            v5_percentages: { [primary]: 43 },
            diagnostics: null,
          },
        ],
      })
      .mockResolvedValueOnce({ ok: true, json: async () => [] });
  };

  const withPlan = (accessPlan: "essentials" | "full_report" | null) =>
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan,
      archetypeTiers: {},
      personalReportId: 99,
      unlockedArchetypeColumn: [],
    });

  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    mockGetClientIp.mockReturnValue("1.2.3.4");
    vi.mocked(getReportPriceQuotesForContext).mockResolvedValue(null);
    vi.mocked(recordReportSessionView).mockResolvedValue(undefined);
    mockIsFeatureEnabled.mockResolvedValue(true);
    allowCsrf();
    allowRateLimit();
  });

  it("ships a locked Spark Seeker the chapter with nothing paid past the wall", async () => {
    withPlan(null);
    queueSubmission("Spark Seeker");
    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.fantasy.locked).toBe(true);
    expect(json.fantasy.table.locked).toBe(true);
    expect(json.fantasy.practice.locked).toBe(true);
    expect(json.fantasyArticle.locked).toBe(true);
    expect(json.fantasyCopy.locked).toBe(true);
    // The map's dots come from paid scores: none travel to a locked reader, V4's or
    // V2's (final review 2).
    expect(json.fantasy.mapDots).toBeNull();
    expect(json.fantasyDots).toBeNull();
    const body = JSON.stringify(json);
    for (const probe of FVR_PROBES) expect(body, probe).not.toContain(probe);
  });

  it("ships a locked Spark Seeker the blurred rows, the map's dots and the copy as written (real)", async () => {
    blurCopy.mode = "real";
    try {
      withPlan(null);
      queueSubmission("Spark Seeker");
      const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"));
      const json = await res.json();
      expect(json.fantasy.locked).toBe(true);
      expect(json.fantasy.table.locked).toBe(true);
      // V4's map draws its real dots blurred; V2's section keeps its own rule.
      expect(json.fantasy.mapDots).not.toBeNull();
      expect(json.fantasyDots).toBeNull();
      const body = JSON.stringify(json);
      for (const probe of FVR_PROBES) expect(body, probe).toContain(probe);
    } finally {
      blurCopy.mode = "decoy";
    }
  });

  // Final review 26.09: the default report draws no V4 chapter, so neither its copy
  // nor the map's dots (final review 2) may travel on a request that is not V4.
  it("keeps the chapter and the map's dots off a request that is not V4, even with the real copy", async () => {
    blurCopy.mode = "real";
    try {
      withPlan(null);
      queueSubmission("Spark Seeker");
      const json = await (await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848"))).json();
      expect(json.fantasy).toBeNull();
      expect(json.fantasyArticle).toBeNull();
      expect(json.fantasyDots).toBeNull();
      const body = JSON.stringify(json);
      for (const probe of FVR_PROBES) expect(body, probe).not.toContain(probe);
    } finally {
      blurCopy.mode = "decoy";
    }
  });

  it("keeps it locked on essentials — it is a full-report chapter", async () => {
    withPlan("essentials");
    queueSubmission("Spark Seeker");
    const json = await (
      await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"))
    ).json();
    expect(json.fantasy.locked).toBe(true);
    expect(json.fantasyArticle.locked).toBe(true);
    expect(json.fantasy.mapDots).toBeNull();
  });

  it("ships a paid Spark Seeker every word", async () => {
    withPlan("full_report");
    queueSubmission("Spark Seeker");
    const json = await (
      await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"))
    ).json();
    expect(json.fantasy.locked).toBe(false);
    expect(json.fantasyArticle.locked).toBe(false);
    expect(json.fantasyCopy.locked).toBe(false);
    expect(json.fantasy.mapDots).toHaveLength(16);
    expect(json.fantasyDots).toHaveLength(16);
    const body = JSON.stringify(json);
    for (const probe of FVR_PROBES) expect(body, probe).toContain(probe);
  });

  it("ships another archetype its own chapter, locked, and V2's copy beside it", async () => {
    withPlan(null);
    queueSubmission("Emotional Voyeur");
    const json = await (
      await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"))
    ).json();
    expect(json.fantasy).toMatchObject({ locked: true });
    expect(json.fantasyArticle).toMatchObject({ locked: true });
    expect(json.fantasyCopy).not.toBeNull();
  });
});

/**
 * The initial unlock (EUR 1.99, Marcus 19.10): the reader's own Core Archetype card and
 * Summary in full (the `summary` gate), and every other gate as a free reader has it.
 */
describe("GET /api/report — the initial unlock", () => {
  const queueSubmission = (primary: string) => {
    mockFetchWithTimeout
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 55,
            user_id: 77,
            created_date_time: "2026-04-07T22:23:16.851299+00:00",
            app_user: { first_name: "Eman", email: "eman@example.com" },
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            primary_archetype: primary,
            v5_primary_archetype: primary,
            percentages: { [primary]: 43 },
            v5_percentages: { [primary]: 43 },
            diagnostics: null,
          },
        ],
      })
      .mockResolvedValueOnce({ ok: true, json: async () => [] });
  };
  const access = (initialUnlock: boolean) => ({
    accessPlan: null,
    anyPlan: null,
    initialUnlock,
    initialUnlockSource: initialUnlock ? ("gift" as const) : null,
    archetypeTiers: {},
    personalReportId: 99,
    unlockedArchetypeColumn: [],
  });

  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    mockGetClientIp.mockReturnValue("1.2.3.4");
    vi.mocked(getReportPriceQuotesForContext).mockResolvedValue(null);
    vi.mocked(recordReportSessionView).mockResolvedValue(undefined);
    mockIsFeatureEnabled.mockResolvedValue(true);
    allowCsrf();
    allowRateLimit();
  });

  it("opens the reader's own card and Summary, and no chapter", async () => {
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue(access(true));
    queueSubmission("Spark Seeker");
    const res = await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.initialUnlock).toBe(true);
    // How the owner holds it, for the full report's exit page's wording.
    expect(json.initialUnlockSource).toBe("gift");
    // No plan: the pay screens keep selling, and every chapter stays as a free reader has it.
    expect(json.accessPlan).toBeNull();
    expect(json.purchasedPlan).toBeNull();
    expect(json.archetypeCard.locked).toBe(false);
    expect(json.summaryChapter.locked).toBe(false);
    expect(json.accelerators.lockedFrom).toBe(2);
    expect(json.fantasy.locked).toBe(true);
  });

  it("leaves them locked without it", async () => {
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue(access(false));
    queueSubmission("Spark Seeker");
    const json = await (
      await GET(makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1"))
    ).json();
    expect(json.initialUnlock).toBe(false);
    expect(json.initialUnlockSource).toBeNull();
    expect(json.archetypeCard.locked).toBe(true);
    expect(json.summaryChapter.locked).toBe(true);
  });

  it("never opens another archetype's card", async () => {
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue(access(true));
    vi.mocked(resolveUnlockedArchetypes).mockReturnValue(["Spark Seeker", "Loyal Ritualist"]);
    queueSubmission("Spark Seeker");
    const json = await (
      await GET(
        makeRequest("02d88f31-eceb-4402-940d-c8cd98d01848", "&v4=1&archetype=loyal-ritualist")
      )
    ).json();
    expect(json.contentArchetype).toBe("Loyal Ritualist");
    expect(json.archetypeCard.locked).toBe(true);
    expect(json.summaryChapter.locked).toBe(true);
  });
});

/**
 * Pre-unlock: the EUR 1.99 gate (features/report/logic/initialUnlockGate.ts). The rule has
 * its own tests; these pin that the route feeds it what it knows and, for a gated owner,
 * answers with the gate in place of the report. The free payload carries real copy under
 * the blur, so the gate withholds the report rather than covering it.
 */
describe("GET /api/report — the EUR 1.99 gate", () => {
  const OWNER_TOKEN = "rpt_abcdefghij0123456789";
  const SUBMISSION = {
    id: 55,
    user_id: 77,
    utm_tracker: null,
    created_date_time: "2026-10-20T08:00:00.000Z",
    app_user: { first_name: "Alice", email: "alice@example.com" },
  };
  const SCORING = {
    primary_archetype: "Spark Seeker",
    v5_primary_archetype: "Emotional Voyeur",
    percentages: { "Spark Seeker": 41 },
    v5_percentages: { "Emotional Voyeur": 63 },
    diagnostics: null,
  };
  const NOTHING_BOUGHT = {
    accessPlan: null,
    anyPlan: null,
    initialUnlock: false,
    archetypeTiers: {},
    personalReportId: 99,
    unlockedArchetypeColumn: [],
  };
  const IN_COHORT = { cohortAt: "2026-10-20T08:00:00.000Z", seenAt: null };
  const rows = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const ownerGet = () =>
    GET(new Request(`http://localhost:3000/api/report?token=${OWNER_TOKEN}&v4=1`));
  // The page asks for the gate itself as the tour ends (`gate=now`, tour first since 30.10).
  const meetGet = () =>
    GET(new Request(`http://localhost:3000/api/report?token=${OWNER_TOKEN}&v4=1&gate=now`));

  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    mockGetClientIp.mockReturnValue("1.2.3.4");
    allowCsrf();
    allowRateLimit();
    // The paywall is enforced; Mark's archetype-on-the-gate page (gateReveal.ts) is off, as
    // it is in production until the EUR 1.99 change, and so is the price test that replaced it.
    mockIsFeatureEnabled.mockImplementation(
      async (key: string) =>
        key !== "report_gate_archetype_reveal" && key !== "report_gate_choose_price"
    );
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({ ...NOTHING_BOUGHT });
    vi.mocked(getReportPriceQuotesForContext).mockResolvedValue(null);
    vi.mocked(recordReportSessionView).mockResolvedValue(undefined);
    mockGateEnabled.mockResolvedValue(true);
    // Keyed to this reader's own report and survey: anyone else's reads as "not gated".
    mockReadGateState.mockImplementation(async (personalReportId: number) =>
      personalReportId === 99 ? { ...IN_COHORT } : null
    );
    mockLivePayToStart.mockImplementation(async (submissionId: number) => submissionId !== 55);
    mockStampGateSeen.mockResolvedValue(undefined);
    mockFetchWithTimeout.mockImplementation(async (url: string) => {
      if (url.includes("/rest/v1/report_access_token?token=eq.")) {
        return rows([{ survey_submission_id: 55 }]);
      }
      if (url.includes("/rest/v1/survey_submission?")) return rows([SUBMISSION]);
      if (url.includes("/rest/v1/scoring_result?")) return rows([SCORING]);
      return rows([]);
    });
  });

  it("answers a gated owner with the gate alone: price, credit, guarantee, ids", async () => {
    const res = await meetGet();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      gate: "initial_unlock",
      priceCents: 199,
      currency: "EUR",
      creditCents: 1000,
      guaranteeDays: 14,
      reportToken: OWNER_TOKEN,
      submissionId: 55,
      viewMode: "owner",
      surveyMinutes: null,
    });
  });

  /** A survey session id in the given half of Mark's 50/50 (gateRevealArm.ts). */
  const sessionIn = (arm: "control" | "reveal") => {
    for (let i = 0; ; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      if (assignGateRevealArm(id) === arm) return id;
    }
  };
  const submittedUnder = (sessionId: string) =>
    mockFetchWithTimeout.mockImplementation(async (url: string) => {
      if (url.includes("/rest/v1/report_access_token?token=eq.")) {
        return rows([{ survey_submission_id: 55 }]);
      }
      if (url.includes("/rest/v1/survey_submission?")) {
        return rows([{ ...SUBMISSION, session_id: sessionId }]);
      }
      if (url.includes("/rest/v1/scoring_result?")) return rows([SCORING]);
      return rows([]);
    });
  type RevealBody = {
    reveal?: { archetype: string; aspects: Array<{ locked: boolean }> };
    revealArm?: string;
    priceArm?: string;
  };
  // Every switch on but the price test's: Mark's 50/50 as it ran before the price test.
  const revealOnly = () =>
    mockIsFeatureEnabled.mockImplementation(
      async (key: string) => key !== "report_gate_choose_price"
    );

  // Mark, 13 Nov: his page runs as a 50/50 test, decided by the survey's session.
  it("shows the new page's half its archetype and cards when report_gate_archetype_reveal is on", async () => {
    revealOnly();
    submittedUnder(sessionIn("reveal"));
    const body = (await (await meetGet()).json()) as RevealBody;
    expect(body.reveal?.archetype).toBe(SCORING.v5_primary_archetype || SCORING.primary_archetype);
    expect(body.reveal?.aspects.map((a) => a.locked)).toEqual([false, false, true, true, true]);
    expect(body.revealArm).toBe("reveal");
    expect(mockIsFeatureEnabled).toHaveBeenCalledWith("report_gate_archetype_reveal", false);
  });

  it("keeps today's page for the other half, and tells the gate which half it is", async () => {
    revealOnly();
    submittedUnder(sessionIn("control"));
    const body = (await (await meetGet()).json()) as RevealBody;
    expect(body.reveal).toBeUndefined();
    expect(body.revealArm).toBe("control");
    // Choose your price is off: no picker, so the EUR 1.99 page.
    expect(body.priceArm).toBeUndefined();
  });

  // Marcus, 24 Nov: "Replace & Retire the 'Core Archetype shown' pre-payment wall … with the new
  // 'Choose your price'": the same half picks its price, and nobody meets the reveal any more.
  // Then Marcus, 7 Dec: the EUR 1.99 page retires too, and its half gets his EUR 3.99 picker.
  it("keeps today's picker for the reveal's half, and no archetype, while Choose your price is on", async () => {
    mockIsFeatureEnabled.mockResolvedValue(true);
    submittedUnder(sessionIn("reveal"));
    const body = (await (await meetGet()).json()) as RevealBody;
    expect(body.priceArm).toBe("choose_199");
    expect(body.reveal).toBeUndefined();
    expect(body.revealArm).toBeUndefined();
    expect(mockIsFeatureEnabled).toHaveBeenCalledWith("report_gate_choose_price", false);
  });

  it("gives the EUR 1.99 page's half Marcus's EUR 3.99 picker instead, and tells the gate so", async () => {
    mockIsFeatureEnabled.mockImplementation(
      async (key: string) => key !== "report_gate_archetype_reveal"
    );
    submittedUnder(sessionIn("control"));
    const body = (await (await meetGet()).json()) as RevealBody;
    expect(body.priceArm).toBe("choose_399");
    expect(body.reveal).toBeUndefined();
    expect(body.revealArm).toBeUndefined();
  });

  it("keeps today's page for a submission with no session, in the control half", async () => {
    revealOnly();
    const body = (await (await meetGet()).json()) as RevealBody;
    expect(body.reveal).toBeUndefined();
    expect(body.revealArm).toBe("control");
  });

  it("tells the gate the minutes the reader spent on the questions, not the survey's clock", async () => {
    const SESSION = "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c";
    mockFetchWithTimeout.mockImplementation(async (url: string) => {
      if (url.includes("/rest/v1/report_access_token?token=eq.")) {
        return rows([{ survey_submission_id: 55 }]);
      }
      if (url.includes("/rest/v1/survey_submission?")) {
        expect(url).toContain("session_id");
        // Left open overnight: the clock says 20 hours.
        return rows([{ ...SUBMISSION, session_id: SESSION, duration_ms: 20 * 3_600_000 }]);
      }
      if (url.includes("/rest/v1/scoring_result?")) return rows([SCORING]);
      return rows([]);
    });
    // 55 questions at 15 s and one put down for the night: 13 min 45 s + 2 min.
    mockReadQuestionTimes.mockImplementation(async (sessionId: string) =>
      sessionId === SESSION ? [...Array.from({ length: 55 }, () => 15_000), 20 * 3_600_000] : null
    );
    const res = await meetGet();
    expect((await res.json()).surveyMinutes).toBe(16);
    expect(mockReadQuestionTimes).toHaveBeenCalledWith(SESSION);
  });

  it("shows no minutes when the question times can't be read", async () => {
    mockFetchWithTimeout.mockImplementation(async (url: string) => {
      if (url.includes("/rest/v1/report_access_token?token=eq.")) {
        return rows([{ survey_submission_id: 55 }]);
      }
      if (url.includes("/rest/v1/survey_submission?")) {
        return rows([{ ...SUBMISSION, session_id: "3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c" }]);
      }
      if (url.includes("/rest/v1/scoring_result?")) return rows([SCORING]);
      return rows([]);
    });
    mockReadQuestionTimes.mockResolvedValue(null);
    const res = await meetGet();
    expect((await res.json()).surveyMinutes).toBeNull();
  });

  it("never lets the gate be cached", async () => {
    const res = await ownerGet();
    expect(res.headers.get("Cache-Control")).toBe("no-store, no-cache, must-revalidate");
    expect(res.headers.get("Pragma")).toBe("no-cache");
  });

  it("creates no price quote for a gated owner", async () => {
    await ownerGet();
    expect(getReportPriceQuotesForContext).not.toHaveBeenCalled();
  });

  it("counts no report open for a gated view: no session row, no Slack journey step", async () => {
    await ownerGet();
    await flushAfterResponse();
    expect(recordReportSessionView).not.toHaveBeenCalled();
    expect(refreshJourneyMessage).not.toHaveBeenCalled();
  });

  it("counts the open once the gate lets the reader through, the row before the reply", async () => {
    mockGateEnabled.mockResolvedValue(false);
    await ownerGet();
    // An unpaid reader's row is written before the reply, as before the gate.
    expect(recordReportSessionView).toHaveBeenCalledTimes(1);
    expect(vi.mocked(recordReportSessionView).mock.calls[0]![0]).toMatchObject({
      personalReportId: 99,
      userId: 77,
    });
    await flushAfterResponse();
    expect(vi.mocked(refreshJourneyMessage).mock.calls).toEqual([[55, "report_opened"]]);
  });

  it("writes a probe's open no session row, but still advances its Slack journey", async () => {
    mockGateEnabled.mockResolvedValue(false);
    await GET(
      new Request(`http://localhost:3000/api/report?token=${OWNER_TOKEN}&v4=1`, {
        headers: { cookie: "loveiq_probe=1" },
      })
    );
    await flushAfterResponse();
    expect(recordReportSessionView).not.toHaveBeenCalled();
    expect(vi.mocked(refreshJourneyMessage).mock.calls).toEqual([[55, "report_opened"]]);
  });

  it("stamps the gate's first view once, after the reply", async () => {
    await meetGet();
    await flushAfterResponse();
    expect(mockStampGateSeen.mock.calls).toEqual([[99]]);
  });

  // Marcus's rail (9 Dec 2026): "Paywall hit" turns green the moment the price page is served,
  // and the redraw reads the stamp, so it waits for the stamp to land.
  it("advances the Slack journey to the price page after stamping it", async () => {
    let redrawnBeforeTheStampLanded = false;
    mockStampGateSeen.mockImplementation(async () => {
      await Promise.resolve();
      redrawnBeforeTheStampLanded = vi.mocked(refreshJourneyMessage).mock.calls.length > 0;
    });
    await meetGet();
    await flushAfterResponse();
    expect(vi.mocked(refreshJourneyMessage).mock.calls).toEqual([[55, "paywall"]]);
    expect(mockStampGateSeen.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(refreshJourneyMessage).mock.invocationCallOrder[0]!
    );
    expect(redrawnBeforeTheStampLanded).toBe(false);
  });

  // Tour first, then the gate (sync 30.10): a first open is the report under the tour, with who
  // the reader is left out (server/tourFirstReport.ts), and the gate's payload beside it.
  it("answers a first open with the report to tour, the archetype left out, the gate beside it", async () => {
    const res = await ownerGet();
    const body = await res.json();
    expect(body.initialGate).toEqual({
      gate: "initial_unlock",
      priceCents: 199,
      currency: "EUR",
      creditCents: 1000,
      guaranteeDays: 14,
      reportToken: OWNER_TOKEN,
      submissionId: 55,
      viewMode: "owner",
      surveyMinutes: null,
    });
    expect(body.primaryArchetype).toBe("");
    expect(body.percentages).toEqual({});
    expect(body.typicalBeliefs?.sunShadowTitle).toBe("Sun and Shadow Beliefs");
    expect(JSON.stringify(body)).not.toMatch(/Emotional Voyeur|Spark Seeker/);
    expect(res.headers.get("Cache-Control")).toBe("no-store, no-cache, must-revalidate");
    // Not seen yet: the gate is stamped when the page meets it, and the journey moves then.
    await flushAfterResponse();
    expect(mockStampGateSeen).not.toHaveBeenCalled();
    expect(refreshJourneyMessage).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a persona walk (the probe cookie)",
      () =>
        GET(
          new Request(`http://localhost:3000/api/report?token=${OWNER_TOKEN}&v4=1`, {
            headers: { cookie: "loveiq_probe=1" },
          })
        ),
    ],
    [
      "a page other than V4's",
      () => GET(new Request(`http://localhost:3000/api/report?token=${OWNER_TOKEN}`)),
    ],
  ])("meets %s with the gate at once", async (_label, get) => {
    const body = await (await get()).json();
    expect(body.gate).toBe("initial_unlock");
    expect(body.initialGate).toBeUndefined();
  });

  it("leaves the first view's stamp alone when the reader comes back", async () => {
    mockReadGateState.mockResolvedValue({ ...IN_COHORT, seenAt: "2026-10-20T08:05:00.000Z" });
    const res = await ownerGet();
    expect((await res.json()).gate).toBe("initial_unlock");
    await flushAfterResponse();
    expect(mockStampGateSeen).not.toHaveBeenCalled();
    // A reload of the price page: its first view already moved the journey.
    expect(refreshJourneyMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["while the gate is switched off", () => mockGateEnabled.mockResolvedValue(false)],
    [
      "for a report from before the launch",
      () => mockReadGateState.mockResolvedValue({ cohortAt: null, seenAt: null }),
    ],
    ["when the gate state can't be read", () => mockReadGateState.mockResolvedValue(null)],
    [
      "to a reader with the full report",
      () =>
        vi
          .mocked(getReportAccessPlanForSubmission)
          .mockResolvedValue({ ...NOTHING_BOUGHT, accessPlan: "full_report" }),
    ],
    [
      "to a reader who bought another archetype's report",
      () =>
        vi
          .mocked(getReportAccessPlanForSubmission)
          .mockResolvedValue({ ...NOTHING_BOUGHT, anyPlan: "full_report" }),
    ],
    [
      "to a reader whose Core Archetype is paid or gifted",
      () =>
        vi
          .mocked(getReportAccessPlanForSubmission)
          .mockResolvedValue({ ...NOTHING_BOUGHT, initialUnlock: true }),
    ],
    ["to a pay-to-start buyer, paid or settling", () => mockLivePayToStart.mockResolvedValue(true)],
    ["when the pay-to-start lookup failed", () => mockLivePayToStart.mockResolvedValue(null)],
    [
      "when the reader's purchases can't be read",
      () =>
        vi
          .mocked(getReportAccessPlanForSubmission)
          .mockRejectedValue(new Error("payment_lookup_failed")),
    ],
    [
      "while the paywall kill switch opens every report",
      () => mockIsFeatureEnabled.mockResolvedValue(false),
    ],
  ])("sends the report itself %s", async (_when, arrange) => {
    arrange();
    const res = await ownerGet();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).not.toHaveProperty("gate");
    expect(json.primaryArchetype).toBe("Emotional Voyeur");
  });

  // Pricing pins these readers to arm A3 (features/pricing/logic/reportPricing.ts): what the
  // route already knows it passes on, and what it does not know pricing looks up itself.
  const quoteArgs = () => vi.mocked(getReportPriceQuotesForContext).mock.calls[0]![0];

  it("tells pricing a paying reader holds the unlock, and leaves the cohort to pricing", async () => {
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      ...NOTHING_BOUGHT,
      initialUnlock: true,
    });
    await ownerGet();
    expect(quoteArgs()).toEqual(expect.objectContaining({ initialUnlock: true }));
    expect(quoteArgs().initialGateCohort).toBeUndefined();
  });

  it("tells pricing the cohort of a reader who holds nothing", async () => {
    mockReadGateState.mockResolvedValue({ cohortAt: null, seenAt: null });
    await ownerGet();
    expect(quoteArgs()).toEqual(
      expect.objectContaining({ initialGateCohort: false, initialUnlock: false })
    );
  });

  // After launch nearly every reader who gets in has bought something; the gate's two reads
  // (its state, then pay to start) are only for a reader who could still meet it.
  it.each([
    ["the full report", { accessPlan: "full_report" as const }],
    ["another archetype's report", { anyPlan: "full_report" as const }],
    ["the Core Archetype", { initialUnlock: true }],
  ])("reads no gate state for a reader who bought %s", async (_what, bought) => {
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      ...NOTHING_BOUGHT,
      ...bought,
    });
    await ownerGet();
    expect(mockReadGateState).not.toHaveBeenCalled();
    expect(mockLivePayToStart).not.toHaveBeenCalled();
  });

  it("leaves the cohort to pricing while the gate is off, but still says what was bought", async () => {
    mockGateEnabled.mockResolvedValue(false);
    await ownerGet();
    expect(quoteArgs().initialGateCohort).toBeUndefined();
    expect(quoteArgs().initialUnlock).toBe(false);
  });

  it("says nothing of the unlock to pricing when the purchases can't be read", async () => {
    vi.mocked(getReportAccessPlanForSubmission).mockRejectedValue(
      new Error("payment_lookup_failed")
    );
    await ownerGet();
    expect(quoteArgs().initialUnlock).toBeUndefined();
  });

  it("never gates a shared view of a gated owner's report", async () => {
    mockResolveShare.mockResolvedValue({
      share: {
        id: 12,
        recipient_email: "friend@example.com",
        last_viewed_at: "2026-10-20T09:00:00.000Z",
      },
      submissionId: 55,
      ownerFirstName: "Alice",
      ownerEmail: "alice@example.com",
    });
    mockVerifyShareCookie.mockReturnValue(true);
    const res = await GET(
      new Request("http://localhost:3000/api/report?token=rpts_abcdefghijklmnopqrst&v4=1")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).not.toHaveProperty("gate");
    expect(json.viewMode).toBe("shared");
  });

  describe("the #incoming-surveys 'Came back' reply", () => {
    const PAGE = `https://www.loveiq.org/report/${OWNER_TOKEN}`;
    const open = (headers: Record<string, string> = {}, query = "&v4=1") =>
      GET(
        new Request(`http://localhost:3000/api/report?token=${OWNER_TOKEN}${query}`, { headers })
      );

    it("notes an owner's open, gated or not, with the email link it came through", async () => {
      await open({
        referer: `${PAGE}?utm_source=email&utm_medium=nurture&utm_campaign=initial_gift`,
      });
      mockGateEnabled.mockResolvedValue(false);
      await open();
      await flushAfterResponse();
      const reader = {
        finishedAt: "2026-10-20T08:00:00.000Z",
        startedAt: null,
        internal: false,
        emailMasked: "a***@example.com",
        // The team check (ap_team_user) needs it: a tester's own address can be any address.
        userId: 77,
      };
      expect(mockNoteReaderReturn.mock.calls).toEqual([
        [{ submissionId: 55, source: "report", via: "initial_gift", reader }],
        [{ submissionId: 55, source: "report", via: null, reader }],
      ]);
    });

    it("leaves out a crawler, one of our probes and the gate's own follow-up request", async () => {
      await open({ "user-agent": "AdsBot-Google (+http://www.google.com/adsbot.html)" });
      // A link-scanning sandbox: AP-Analytics leaves headless browsers out of report sessions.
      await open({
        "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0",
      });
      await open({ cookie: "loveiq_probe=1" });
      await meetGet();
      await flushAfterResponse();
      expect(mockNoteReaderReturn).not.toHaveBeenCalled();
    });

    it("leaves out a friend's shared view", async () => {
      mockResolveShare.mockResolvedValue({
        share: { id: 12, recipient_email: "friend@example.com", last_viewed_at: null },
        submissionId: 55,
        ownerFirstName: "Alice",
        ownerEmail: "alice@example.com",
      });
      mockVerifyShareCookie.mockReturnValue(true);
      await GET(new Request("http://localhost:3000/api/report?token=rpts_abcdefghijklmnopqrst"));
      await flushAfterResponse();
      expect(mockNoteReaderReturn).not.toHaveBeenCalled();
    });

    it("answers the reader whatever the reply does", async () => {
      mockNoteReaderReturn.mockRejectedValue(new Error("slack down"));
      mockGateEnabled.mockResolvedValue(false);
      const res = await open();
      expect(res.status).toBe(200);
      await flushAfterResponse();
      expect(mockNoteReaderReturn).toHaveBeenCalledTimes(1);
    });
  });
});

/**
 * "How do you know?" (features/report/server/evidence.ts, whose own tests cover every wall):
 * the real route sends the studies behind its switch, by the plan the reader holds.
 */
describe("GET /api/report — the studies behind the report's claims", () => {
  const chapter = buildTypicalBeliefs("Emotional Voyeur", { locked: false })!;
  const paragraph = (block: (typeof chapter.intro)[number]) =>
    block.kind === "para" ? block.runs.map((run) => run.text).join("") : "";
  const READABLE = madeUp("readable", "typical_beliefs", paragraph(chapter.intro[0]!));
  const PAID = madeUp("paid", "typical_beliefs", paragraph(chapter.practice.free.at(-1)!));

  const switches = (evidence: (withoutRow: boolean) => Promise<boolean>) =>
    mockIsFeatureEnabled.mockImplementation(async (key: string, withoutRow: boolean) =>
      key === "report_evidence" ? evidence(withoutRow) : true
    );
  const holds = (accessPlan: "full_report" | null) =>
    vi.mocked(getReportAccessPlanForSubmission).mockResolvedValue({
      accessPlan,
      anyPlan: accessPlan,
      initialUnlock: false,
      archetypeTiers: {},
      personalReportId: 99,
      unlockedArchetypeColumn: [],
    });
  const open = async (query = "&v4=1", token = "rpt_abcdefghij0123456789") => {
    const res = await GET(new Request(`http://localhost:3000/api/report?token=${token}${query}`));
    expect(res.status).toBe(200);
    return res.json();
  };
  const ids = (json: { evidence: { id: string }[] }) => json.evidence.map((e) => e.id);

  beforeEach(() => {
    vi.resetAllMocks();
    blurCopy.mode = "real";
    plant(READABLE, PAID);
    mockGetClientIp.mockReturnValue("1.2.3.4");
    allowCsrf();
    allowRateLimit();
    switches(async () => true);
    holds(null);
    mockFetchWithTimeout.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => {
        if (url.includes("/report_access_token?token=eq.")) return [{ survey_submission_id: 55 }];
        if (url.includes("/survey_submission?")) {
          return [
            {
              id: 55,
              user_id: 77,
              utm_tracker: null,
              created_date_time: "2026-12-20T08:00:00.000Z",
              app_user: { first_name: "Ana", email: "ana@example.com" },
            },
          ];
        }
        if (url.includes("/scoring_result?")) {
          return [
            {
              primary_archetype: "Spark Seeker",
              v5_primary_archetype: "Emotional Voyeur",
              percentages: {},
              v5_percentages: { "Emotional Voyeur": 63 },
              diagnostics: null,
            },
          ];
        }
        return [];
      },
    }));
  });
  afterEach(() => {
    blurCopy.mode = "decoy";
    unplant();
  });

  it("sends a reader who hasn't paid only the study behind copy they can read", async () => {
    const json = await open();
    expect(ids(json)).toEqual(["readable"]);
    // The paid paragraph itself does travel, under the blur: its study is what stays behind.
    expect(JSON.stringify(json.typicalBeliefs)).toContain(JSON.stringify(PAID.claim).slice(1, 40));
  });

  it("sends a buyer both", async () => {
    holds("full_report");
    expect(ids(await open())).toEqual(["readable", "paid"]);
  });

  it.each([
    ["unpaid", null, ["readable"]],
    ["paid", "full_report" as const, ["readable", "paid"]],
  ])("sends a friend the studies of the owner's %s report", async (_what, plan, sent) => {
    holds(plan);
    mockResolveShare.mockResolvedValue({
      share: { id: 12, recipient_email: "friend@example.com", last_viewed_at: null },
      submissionId: 55,
      ownerFirstName: "Ana",
      ownerEmail: "ana@example.com",
    });
    mockVerifyShareCookie.mockReturnValue(true);
    const json = await open("&v4=1", "rpts_abcdefghijklmnopqrst");
    expect(json.viewMode).toBe("shared");
    expect(ids(json)).toEqual(sent);
  });

  it.each([
    ["while the switch is off", async () => false],
    ["before the switch has a row in the database", async (withoutRow: boolean) => withoutRow],
    ["when the switch can't be read", async () => Promise.reject(new Error("no answer"))],
  ])("sends none %s", async (_when, evidence) => {
    switches(evidence);
    holds("full_report");
    expect(await open()).not.toHaveProperty("evidence");
  });

  it("sends none to an older page, nor with the tour before the gate", async () => {
    expect(await open("")).not.toHaveProperty("evidence");
    mockGateEnabled.mockResolvedValue(true);
    mockReadGateState.mockResolvedValue({ cohortAt: "2026-12-20T08:00:00.000Z", seenAt: null });
    mockLivePayToStart.mockResolvedValue(false);
    const tourFirst = await open();
    expect(tourFirst.initialGate.gate).toBe("initial_unlock");
    expect(tourFirst).not.toHaveProperty("evidence");
    expect(JSON.stringify(tourFirst)).not.toContain("made-up study");
  });
});
