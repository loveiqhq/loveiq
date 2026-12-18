import { describe, it, expect, vi, beforeEach } from "vitest";

// --- Mocks (must be before imports) ---

vi.mock("@shared/observability/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockVerifyCsrf = vi.fn<() => Promise<boolean>>();
vi.mock("@shared/http/csrf", () => ({
  verifyCsrfToken: (...args: unknown[]) => mockVerifyCsrf(...(args as [])),
}));

const mockCheckRateLimit = vi.fn();
const mockCheckCooldown = vi.fn();
const mockGetClientIp = vi.fn();
const mockReleaseCooldown = vi.fn();
vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  checkCooldown: (...args: unknown[]) => mockCheckCooldown(...args),
  getClientIp: (...args: unknown[]) => mockGetClientIp(...args),
  releaseCooldown: (...args: unknown[]) => mockReleaseCooldown(...args),
}));

const mockFetchWithTimeout = vi.fn();
vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetchWithTimeout(...args),
}));

vi.mock("@shared/http/circuit-breaker", () => ({
  getBreaker: () => ({ fire: (fn: () => Promise<unknown>) => fn() }),
  CircuitOpenError: class CircuitOpenError extends Error {},
}));

// F-12 kill switch. Mocked (not the real module) so isFeatureEnabled never
// touches the shared fetchWithTimeout mock + its own 30s cache, which would
// make these tests order-dependent. Default ENABLED.
const mockIsFeatureEnabled = vi.fn<() => Promise<boolean>>();
vi.mock("@shared/flags/system-flags", () => ({
  isFeatureEnabled: (...args: unknown[]) => mockIsFeatureEnabled(...(args as [])),
}));

vi.mock("@features/report/server/personalReport", () => ({
  ensurePersonalReportForSubmission: vi.fn().mockResolvedValue({ id: 10 }),
}));

// Every email the route sends goes through the mailer: captured here.
const { mockResendEmailsSend } = vi.hoisted(() => ({
  mockResendEmailsSend: vi.fn(),
}));
vi.mock("@shared/emails/mailer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/emails/mailer")>()),
  getMailer: () => ({ emails: { send: mockResendEmailsSend } }),
}));

// Set env vars before importing the handler
process.env.SUPABASE_URL = "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
process.env.SES_ACCESS_KEY_ID = "test";
process.env.SES_SECRET_ACCESS_KEY = "test";

import { POST } from "@/app/api/survey/route";
import { countryNameForCode } from "@/data/countries";
import { ensurePersonalReportForSubmission } from "@features/report/server/personalReport";
import {
  __resetSurveyStatusCacheForTests,
  __setSubmitLandPollMsForTests,
  CONSENT_TERMS_VERSION,
  CONSENT_TERMS_VERSION_SURVEY_2,
  MARKETING_OPT_IN_SHEET_TERMS_VERSION,
  MARKETING_OPT_IN_TERMS_VERSION,
  MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2,
  MARKETING_OPT_IN_SHEET_TERMS_VERSION_SURVEY_2_DETAILS,
  MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS,
  SUBMIT_WORST_CASE_MS,
} from "@features/survey/server/server";
import { SUBMIT_TIMEOUT_MS } from "@features/survey/ui/hooks/useSubmitSurvey";
import { DESIRE_SHEET_COPY_VERSION } from "@features/survey/surveySheetsCopy";
import { QUESTION_ORDER_TEST_END, questionOrderArmAt } from "@shared/experiments/questionOrderArm";

// --- Helpers ---

function makeRequest(body: unknown = validBody()) {
  return new Request("http://localhost:3000/api/survey", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function validBody() {
  return {
    email: "alice@example.com",
    firstName: "Alice",
    answers: { q1: "yes", q2: 3, q3: ["a", "b"] },
    startedAt: new Date().toISOString(),
    durationMs: 120000,
  };
}

function allowCsrf() {
  mockVerifyCsrf.mockResolvedValue(true);
}

function allowRateLimit() {
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 2,
    resetAt: new Date(Date.now() + 60_000),
  });
}

function allowCooldown() {
  mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
}

function mockSupabaseRpcOk(result: unknown = { success: true, submission_id: 123 }) {
  mockFetchWithTimeout.mockResolvedValueOnce({
    ok: true,
    json: async () => result,
  });
}

// --- Tests ---

describe("POST /api/survey", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    process.env.SES_ACCESS_KEY_ID = "test";
    process.env.SES_SECRET_ACCESS_KEY = "test";
    mockGetClientIp.mockReturnValue("1.2.3.4");
    mockFetchWithTimeout.mockResolvedValue({
      ok: true,
      json: async () => [],
    });
    // Re-arm the mailer mock after resetAllMocks() clears it.
    mockResendEmailsSend.mockResolvedValue({ data: { id: "e1" } });
    // Pre-populate the F-04 in-process cache with closed:false so tests that
    // do not care about the gate skip the Supabase status fetch. Tests that
    // exercise the gate explicitly re-call this helper.
    __resetSurveyStatusCacheForTests(false);
    // Default: kill switch ENABLED (survey accepting). The kill-switch test
    // flips it to false. Mark's new EUR 1.99 page stays off, as in production until its
    // 50/50 starts, and so does the price test that replaced it: their arm stamps have their own
    // file (survey-gate-reveal-arm.test.ts).
    mockIsFeatureEnabled.mockImplementation(
      (async (key: string) =>
        key !== "report_gate_archetype_reveal" &&
        key !== "report_gate_choose_price") as unknown as () => Promise<boolean>
    );
  });

  it("returns 403 when CSRF token is invalid", async () => {
    mockVerifyCsrf.mockResolvedValue(false);

    const res = await POST(makeRequest());
    expect(res.status).toBe(403);

    const json = await res.json();
    expect(json.error).toBe("Invalid request.");
  });

  it("returns 400 when an answer key exceeds the 16-char bound [Audit L1]", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    // 17-char key > max(16) — rejected before any Supabase write.
    const res = await POST(makeRequest({ ...validBody(), answers: { ["a".repeat(17)]: "yes" } }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when there are more than 200 answer keys [Audit L1]", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    const many: Record<string, string> = {};
    for (let i = 0; i < 201; i++) many[`q${i}`] = "x";
    const res = await POST(makeRequest({ ...validBody(), answers: many }));
    expect(res.status).toBe(400);
  });

  it("accepts a survey finished more than a day after it was started, clamping the duration", async () => {
    // Answers persist on the device, so start-today-finish-tomorrow is ordinary. A
    // .max(86_400_000) used to 400 these, Retry resent the same payload, and three
    // readers who answered every question never got a report.
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    const res = await POST(makeRequest({ ...validBody(), durationMs: 27 * 3_600_000 }));

    expect(res.status).toBe(200);
    const rpcCall = mockFetchWithTimeout.mock.calls.find((c) =>
      (c[0] as string).includes("/rpc/submit_survey")
    );
    expect(JSON.parse((rpcCall![1] as { body: string }).body).p_duration_ms).toBe(86_400_000);
  });

  it("returns 429 when rate limited", async () => {
    allowCsrf();
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + 30_000),
    });

    const res = await POST(makeRequest());
    expect(res.status).toBe(429);

    const json = await res.json();
    expect(json.error).toBe("Please try again later.");
    expect(res.headers.get("Retry-After")).toBeDefined();
  });

  it("F-04: returns 409 when survey is closed", async () => {
    allowCsrf();
    allowRateLimit();
    // Force the gate to fetch fresh, then have Supabase report status=closed.
    __resetSurveyStatusCacheForTests();
    mockFetchWithTimeout.mockResolvedValueOnce({
      ok: true,
      json: async () => [{ status: "closed" }],
    });

    const res = await POST(makeRequest());
    expect(res.status).toBe(409);

    const json = await res.json();
    expect(json.error).toMatch(/paused/i);
  });

  it("F-12: returns 503 when the survey_submissions kill switch is off", async () => {
    allowCsrf();
    allowRateLimit();
    mockIsFeatureEnabled.mockResolvedValue(false);

    const res = await POST(makeRequest());
    expect(res.status).toBe(503);
    expect(mockIsFeatureEnabled).toHaveBeenCalledWith("survey_submissions");
  });

  it("returns 400 when email is missing", async () => {
    allowCsrf();
    allowRateLimit();

    const { email: _email, ...bodyWithoutEmail } = validBody();
    const res = await POST(makeRequest(bodyWithoutEmail));
    expect(res.status).toBe(400);

    const json = await res.json();
    expect(json.error).toBe("Invalid input");
  });

  it("returns 400 when email is invalid", async () => {
    allowCsrf();
    allowRateLimit();

    const res = await POST(makeRequest({ ...validBody(), email: "not-an-email" }));
    expect(res.status).toBe(400);

    const json = await res.json();
    expect(json.error).toBe("Invalid input");
  });

  it("returns 400 when body is malformed JSON", async () => {
    allowCsrf();
    allowRateLimit();

    const req = new Request("http://localhost:3000/api/survey", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not-json",
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 when honeypot field is filled", async () => {
    allowCsrf();
    allowRateLimit();

    const res = await POST(makeRequest({ ...validBody(), website: "http://spam.bot" }));
    expect(res.status).toBe(400);

    const json = await res.json();
    expect(json.error).toBe("Invalid input");
  });

  it("returns 429 when email cooldown is active", async () => {
    allowCsrf();
    allowRateLimit();
    mockCheckCooldown.mockResolvedValue({
      allowed: false,
      retryAfterMs: 270_000,
    });

    const res = await POST(makeRequest());
    expect(res.status).toBe(429);

    const json = await res.json();
    expect(json.error).toBe("Please wait before retrying.");
    expect(res.headers.get("Retry-After")).toBeDefined();
  });

  it("returns 503 when SUPABASE_URL is missing", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();

    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const res = await POST(makeRequest());
    expect(res.status).toBe(503);

    const json = await res.json();
    expect(json.error).toBe("Service unavailable.");
  });

  it("returns 503 when Supabase fetch throws a network error", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();

    mockFetchWithTimeout.mockRejectedValueOnce(new Error("Network failure"));

    const res = await POST(makeRequest());
    expect(res.status).toBe(503);

    const json = await res.json();
    expect(json.error).toBe("Service temporarily unavailable.");
  });

  it("returns 500 when Supabase RPC returns a non-ok HTTP status", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();

    mockFetchWithTimeout.mockResolvedValueOnce({
      ok: false,
      status: 500,
    });

    const res = await POST(makeRequest());
    expect(res.status).toBe(500);

    const json = await res.json();
    expect(json.error).toBe("Unable to process request.");
  });

  it("returns 500 when Supabase RPC body contains success: false", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();

    mockFetchWithTimeout.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: false, error: "duplicate email" }),
    });

    const res = await POST(makeRequest());
    expect(res.status).toBe(500);

    const json = await res.json();
    expect(json.error).toBe("Unable to process request.");
  });

  it("returns 200 with success: true on the happy path", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    const res = await POST(makeRequest());
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.success).toBe(true);
  });

  // Every customer email's link back is tagged (shared/emails/email-link.ts), so a return
  // through it is named on the #incoming-surveys message and credited to Email in GA4.
  it("tags the report-ready email's link with its email", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    const res = await POST(makeRequest());
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(mockResendEmailsSend).toHaveBeenCalledTimes(1));
    const sent = mockResendEmailsSend.mock.calls[0]![0] as { text: string };
    expect(sent.text).toMatch(
      /\/report\/rpt_\w+\?from=email&utm_source=email&utm_medium=report&utm_campaign=report_ready/
    );
  });

  // Eman, 27.10: the pre-report map names the EUR 1.99 to a reader the gate will stop, so the
  // reply says so, and only then.
  it("tells a reader in the EUR 1.99 gate's cohort its price, and no one else", async () => {
    vi.mocked(ensurePersonalReportForSubmission).mockResolvedValue({ id: 10 } as never);
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();
    const gated = await (await POST(makeRequest())).json();
    expect(gated.initialGatePriceCents).toBe(199);

    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();
    mockIsFeatureEnabled.mockImplementation(
      (async (key: string) =>
        key !== "report_initial_unlock_gate") as unknown as () => Promise<boolean>
    );
    const free = await (await POST(makeRequest())).json();
    expect(free.success).toBe(true);
    expect(free).not.toHaveProperty("initialGatePriceCents");
  });

  it("emits X-Server-Timing header with gate/submit/post-submit markers on success", async () => {
    // X-Server-Timing (not standard Server-Timing) because Vercel's edge
    // strips the standard name from Function responses. Same value format.
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    const res = await POST(makeRequest());
    expect(res.status).toBe(200);

    const serverTiming = res.headers.get("X-Server-Timing");
    expect(serverTiming, "expected X-Server-Timing header on the 200 response").not.toBeNull();
    // Same value format as W3C Server-Timing: `name;dur=<ms>` entries
    // comma-separated.
    expect(serverTiming).toMatch(/gate;dur=[\d.]+/);
    expect(serverTiming).toMatch(/submit;dur=[\d.]+/);
    expect(serverTiming).toMatch(/post-submit;dur=[\d.]+/);
  });

  it("forwards utmTracker to Supabase RPC when provided", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    const utmJson = JSON.stringify({ utm_source: "google", utm_medium: "cpc" });
    await POST(makeRequest({ ...validBody(), utmTracker: utmJson }));

    const rpcCall = mockFetchWithTimeout.mock.calls[0];
    const rpcBody = JSON.parse(rpcCall[1].body);
    expect(rpcBody.p_utm_tracker).toBe(utmJson);
  });

  it("sends p_utm_tracker as null when utmTracker is omitted", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    await POST(makeRequest());

    const rpcCall = mockFetchWithTimeout.mock.calls[0];
    const rpcBody = JSON.parse(rpcCall[1].body);
    expect(rpcBody.p_utm_tracker).toBeNull();
  });

  it("normalizes email to lowercase before calling checkCooldown", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    await POST(makeRequest({ ...validBody(), email: "ALICE@EXAMPLE.COM" }));

    expect(mockCheckCooldown).toHaveBeenCalledWith(
      "alice@example.com",
      "survey-email",
      expect.any(Number)
    );
  });

  it("calls checkRateLimit with the client IP and correct bucket config", async () => {
    allowCsrf();
    mockGetClientIp.mockReturnValue("10.0.0.1");
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetAt: new Date(Date.now() + 60_000),
    });

    await POST(makeRequest());

    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      "10.0.0.1",
      expect.objectContaining({ bucket: "survey", limit: 3 })
    );
  });

  it("writes scoring and report-token after submit (parallelization contract)", async () => {
    // This test pins the contract that AFTER submitSurveyOnce returns, the
    // route performs two independent writes: scoring_result upsert and
    // report_access_token POST. (A third write, the Hotjar user-id PATCH, was
    // dropped when Hotjar was removed in favour of Clarity.) The test uses
    // URL-based mockImplementation rather than ordered mockResolvedValueOnce
    // so it passes whether the writes run serially or via Promise.all.
    allowCsrf();
    allowRateLimit();
    allowCooldown();

    const SUBMISSION_ID = 4242;
    const SESSION_ID = "11111111-2222-3333-4444-555555555555";

    mockFetchWithTimeout.mockImplementation((url: string, init?: { method?: string }) => {
      const method = (init?.method || "GET").toUpperCase();
      if (typeof url === "string" && url.includes("/rpc/submit_survey")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, submission_id: SUBMISSION_ID }),
        });
      }
      // fetchScoringSummary: return empty so storeScoringResult fires.
      // report_access_token POST and any session lookup return ok with an
      // empty body.
      return Promise.resolve({ ok: true, json: async () => [] });
    });

    const res = await POST(
      makeRequest({
        ...validBody(),
        sessionId: SESSION_ID,
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.reportToken).toMatch(/^rpt_/);

    const calls = mockFetchWithTimeout.mock.calls.map((c) => ({
      url: c[0] as string,
      method: ((c[1] as { method?: string })?.method || "GET").toUpperCase(),
      body: (c[1] as { body?: string })?.body,
    }));

    // Scoring upsert: POST to scoring_result with the new submissionId
    const scoringWrite = calls.find(
      (c) => c.url.includes("/rest/v1/scoring_result") && c.method === "POST"
    );
    expect(scoringWrite, "expected POST to scoring_result").toBeDefined();
    expect(JSON.parse(scoringWrite!.body!)).toMatchObject({
      survey_submission_id: SUBMISSION_ID,
    });

    // No recorder-id PATCH is expected any more: nothing writes
    // survey_submission.hotjar_user_id since Hotjar was removed. Assert its
    // absence so a revival has to be deliberate.
    const recorderPatch = calls.find(
      (c) =>
        c.url.includes("/rest/v1/survey_submission") &&
        c.method === "PATCH" &&
        (c.body ?? "").includes("hotjar_user_id")
    );
    expect(recorderPatch, "no hotjar_user_id PATCH expected").toBeUndefined();

    // Consent PATCH: submitSurveyOnce stamps consent_at + terms_version on every
    // submission for GDPR Art. 5(2) accountability. [Audit M2]
    const consentPatch = calls.find(
      (c) =>
        c.url.includes("/rest/v1/survey_submission") &&
        c.method === "PATCH" &&
        (c.body ?? "").includes("terms_version")
    );
    expect(consentPatch, "expected consent PATCH to survey_submission").toBeDefined();
    expect(JSON.parse(consentPatch!.body!)).toMatchObject({
      consent_at: expect.any(String),
      terms_version: expect.any(String),
    });

    // Report token POST: creates a row in report_access_token
    const tokenPost = calls.find((c) => c.url.includes("/rest/v1/report_access_token"));
    expect(tokenPost, "expected POST to report_access_token").toBeDefined();
    const tokenBody = JSON.parse(tokenPost!.body!);
    expect(tokenBody.survey_submission_id).toBe(SUBMISSION_ID);
    expect(tokenBody.token).toMatch(/^rpt_/);
  });

  // ────────────────────────────────────────────────────────────────────────
  // Optional content asks (16019, 16020)
  // ────────────────────────────────────────────────────────────────────────

  it("drops a blank optional answer before submit_survey, and keeps one that says something", async () => {
    // A box typed into and cleared leaves "" behind. submit_survey would store it as an
    // empty answer_text row that reads as answered, so the route drops it first.
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    await POST(
      makeRequest({
        ...validBody(),
        answers: { ...validBody().answers, "16019": "   ", "16020": "Come as you are" },
      })
    );

    const rpcCall = mockFetchWithTimeout.mock.calls.find((c) =>
      (c[0] as string).includes("/rpc/submit_survey")
    );
    expect(rpcCall, "expected RPC call to submit_survey").toBeDefined();
    const rpcBody = JSON.parse((rpcCall![1] as { body: string }).body);
    expect(rpcBody.p_answers).not.toHaveProperty("16019");
    expect(rpcBody.p_answers["16020"]).toBe("Come as you are");
    expect(rpcBody.p_answers.q1).toBe("yes");
  });

  // ────────────────────────────────────────────────────────────────────────
  // Q16015 marketing opt-in
  // ────────────────────────────────────────────────────────────────────────

  it("Q16015 = Yes → sends marketingOptIn:true to RPC", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    await POST(
      makeRequest({
        ...validBody(),
        answers: {
          ...validBody().answers,
          "16015": "Yes, I want to keep learning about myself.",
        },
      })
    );

    // Marketing flag forwarded to the RPC
    const rpcCall = mockFetchWithTimeout.mock.calls.find((c) =>
      (c[0] as string).includes("/rpc/submit_survey")
    );
    expect(rpcCall, "expected RPC call to submit_survey").toBeDefined();
    const rpcBody = JSON.parse((rpcCall![1] as { body: string }).body);
    expect(rpcBody.p_marketing_opt_in).toBe(true);
  });

  it("Q16015 = No → sends marketingOptIn:false to RPC", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    await POST(
      makeRequest({
        ...validBody(),
        answers: {
          ...validBody().answers,
          "16015": "No, I am not interested in this growth opportunity.",
        },
      })
    );

    const rpcCall = mockFetchWithTimeout.mock.calls.find((c) =>
      (c[0] as string).includes("/rpc/submit_survey")
    );
    const rpcBody = JSON.parse((rpcCall![1] as { body: string }).body);
    expect(rpcBody.p_marketing_opt_in).toBe(false);
  });

  it("Q16015 absent → sends marketingOptIn:null", async () => {
    allowCsrf();
    allowRateLimit();
    allowCooldown();
    mockSupabaseRpcOk();

    await POST(makeRequest());

    const rpcCall = mockFetchWithTimeout.mock.calls.find((c) =>
      (c[0] as string).includes("/rpc/submit_survey")
    );
    const rpcBody = JSON.parse((rpcCall![1] as { body: string }).body);
    expect(rpcBody.p_marketing_opt_in).toBeNull();
  });

  /**
   * The opt-in's "Sure you want to miss out?" sheet (features/survey/optInSheet.ts): a Yes
   * given there is filed under the sheet's consent version, which names both texts the
   * reader saw (GDPR Art. 7(1), T-11). A Yes on the question keeps Q16015's own version, and
   * a No gets none, wherever it was given.
   */
  describe("the consent version a Yes is filed under", () => {
    const YES = "Yes, I want to keep learning about myself.";
    const NO = "No, I am not interested in this growth opportunity.";

    async function submitOptIn(answer: string, extra: Record<string, unknown> = {}) {
      allowCsrf();
      allowRateLimit();
      allowCooldown();
      mockSupabaseRpcOk();
      const res = await POST(
        makeRequest({
          ...validBody(),
          answers: { ...validBody().answers, "16015": answer },
          ...extra,
        })
      );
      expect(res.status).toBe(200);
    }

    function consentPatch(): Record<string, unknown> {
      const patch = mockFetchWithTimeout.mock.calls
        .map((c) => ({
          url: c[0] as string,
          method: ((c[1] as { method?: string })?.method || "GET").toUpperCase(),
          body: (c[1] as { body?: string })?.body,
        }))
        .find(
          (c) =>
            c.url.includes("/rest/v1/survey_submission") &&
            c.method === "PATCH" &&
            (c.body ?? "").includes("terms_version")
        );
      expect(patch, "expected the consent PATCH to survey_submission").toBeDefined();
      return JSON.parse(patch!.body!) as Record<string, unknown>;
    }

    it("names both texts in the sheet's version", () => {
      expect(MARKETING_OPT_IN_SHEET_TERMS_VERSION).toBe(
        `${MARKETING_OPT_IN_TERMS_VERSION}+sheet-2026-11-10`
      );
    });

    it("files a Yes given in the sheet under the sheet's version", async () => {
      await submitOptIn(YES, { marketingOptInVia: "sheet" });
      expect(consentPatch().marketing_opt_in_terms_version).toBe(
        MARKETING_OPT_IN_SHEET_TERMS_VERSION
      );
    });

    it("keeps Q16015's own version for a Yes given on the question", async () => {
      await submitOptIn(YES);
      expect(consentPatch().marketing_opt_in_terms_version).toBe(MARKETING_OPT_IN_TERMS_VERSION);
    });

    it("files no version for a No, even one sent from the sheet", async () => {
      await submitOptIn(NO, { marketingOptInVia: "sheet" });
      expect(consentPatch()).not.toHaveProperty("marketing_opt_in_terms_version");
    });

    it("drops an unknown source instead of refusing the submission", async () => {
      await submitOptIn(YES, { marketingOptInVia: "popup" });
      expect(consentPatch().marketing_opt_in_terms_version).toBe(MARKETING_OPT_IN_TERMS_VERSION);
    });

    // Survey 2.0 asks the newsletter question on its details screen, in its own words, so a Yes
    // there is filed under that text's version (a 2.0 run is known by its closing questions).
    const survey2Answers = (answer: string) => ({
      ...validBody().answers,
      "16015": answer,
      "17001": 6,
    });

    it("dates the details screen's newsletter text", () => {
      // 24 Nov 2026: the switch under the email (Mark's board 2b) replaced the Yes/No question.
      expect(MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2).toBe("2026-11-24");
    });

    // The test of Survey 2.0's last questions asks the newsletter on a screen of its own, in Mark's
    // words of 17 Dec 2026 (without the line on opens and clicks), so its Yes has its own version.
    it("dates the A/B test's newsletter question", () => {
      expect(MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS).toBe("2026-12-17");
      expect(MARKETING_OPT_IN_SHEET_TERMS_VERSION_SURVEY_2_DETAILS).toBe(
        "2026-12-17+sheet-2026-11-10"
      );
    });

    it("files a Survey 2.0 Yes under the details screen's version", async () => {
      await submitOptIn(YES, { answers: survey2Answers(YES) });
      expect(consentPatch().marketing_opt_in_terms_version).toBe(
        MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2
      );
    });

    it("files a Survey 2.0 Yes given after the sheet under both texts", async () => {
      await submitOptIn(YES, { answers: survey2Answers(YES), marketingOptInVia: "sheet" });
      expect(consentPatch().marketing_opt_in_terms_version).toBe(
        `${MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2}+sheet-2026-11-10`
      );
    });

    // Survey 2.0's consent asks for the 18+ and for the use of the answers (sex life included)
    // in two ticks of their own, with the terms in the line under its buttons: other words, so
    // a 2.0 run's consent is filed under their version, and every other run under today's.
    it("dates Survey 2.0's consent text", () => {
      expect(CONSENT_TERMS_VERSION_SURVEY_2).toBe("2026-11-23");
      expect(CONSENT_TERMS_VERSION_SURVEY_2).not.toBe(CONSENT_TERMS_VERSION);
    });

    it("files a Survey 2.0 run's consent under 2.0's consent text", async () => {
      await submitOptIn(NO, { answers: survey2Answers(NO) });
      expect(consentPatch().terms_version).toBe(CONSENT_TERMS_VERSION_SURVEY_2);
    });

    it("keeps today's consent version for every other run", async () => {
      await submitOptIn(NO);
      expect(consentPatch().terms_version).toBe(CONSENT_TERMS_VERSION);
    });
  });

  // Mark's A/B test of Survey 2.0's last questions (card "New Survey 2.0 iteration", 17 Dec 2026).
  // The browser names the version its draft recorded, and the server records it on the submission
  // (survey_submission.details_arm) for a Survey 2.0 run: the answers can't say, as today's page and
  // both versions write the same ids and none asks the country since 19 Dec 2026 (#1057).
  describe("the test of Survey 2.0's last questions", () => {
    const YES = "Yes, I want to keep learning about myself.";
    /** Draws version A: a run of B under it shows the version comes from the run. */
    const SESSION = "00000000-0000-4000-8000-000000000001";
    const abAnswers = () => ({ ...validBody().answers, "17001": 6, "16015": YES });
    const tracker = JSON.stringify({ utm_source: "google" });
    const calls = () =>
      mockFetchWithTimeout.mock.calls.map((c) => ({
        url: String(c[0]),
        method: ((c[1] as { method?: string })?.method || "GET").toUpperCase(),
        body: (c[1] as { body?: string })?.body,
      }));
    const consentPatch = () =>
      JSON.parse(
        calls().find(
          (c) =>
            c.url.includes("/rest/v1/survey_submission?") &&
            c.method === "PATCH" &&
            (c.body ?? "").includes("terms_version")
        )!.body!
      ) as Record<string, unknown>;
    const rpcBody = () =>
      JSON.parse(calls().find((c) => c.url.includes("/rpc/submit_survey"))!.body!) as {
        p_answers: Record<string, unknown>;
      };

    async function submit(body: Record<string, unknown>, headers: Record<string, string> = {}) {
      allowCsrf();
      allowRateLimit();
      allowCooldown();
      const res = await POST(
        new Request("http://localhost:3000/api/survey", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify({
            ...validBody(),
            sessionId: SESSION,
            utmTracker: tracker,
            ...body,
          }),
        })
      );
      expect(res.status).toBe(200);
    }

    beforeEach(() => {
      mockFetchWithTimeout.mockImplementation((async (url: string) =>
        url.includes("/rpc/submit_survey")
          ? { ok: true, json: async () => ({ success: true, submission_id: 123 }) }
          : { ok: true, json: async () => [], text: async () => "" }) as never);
    });

    it("files its Yes under the A/B newsletter question's version", async () => {
      await submit({ detailsArm: "a", answers: abAnswers() });
      expect(consentPatch().marketing_opt_in_terms_version).toBe(
        MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS
      );
    });

    it("files a Yes given after the miss-out sheet under both texts", async () => {
      await submit({ detailsArm: "b", answers: abAnswers(), marketingOptInVia: "sheet" });
      expect(consentPatch().marketing_opt_in_terms_version).toBe(
        MARKETING_OPT_IN_SHEET_TERMS_VERSION_SURVEY_2_DETAILS
      );
    });

    it("keeps today's details page's version for a run that names no version", async () => {
      await submit({ answers: abAnswers() });
      expect(consentPatch().marketing_opt_in_terms_version).toBe(
        MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2
      );
      expect(consentPatch()).not.toHaveProperty("details_arm");
    });

    it.each(["a", "b"])("records the version the run had: %s", async (arm) => {
      await submit({ detailsArm: arm, answers: abAnswers() });
      expect(consentPatch().details_arm).toBe(arm);
    });

    it("records it for a run with no tracker too", async () => {
      await submit({ detailsArm: "a", answers: abAnswers(), utmTracker: null });
      expect(consentPatch().details_arm).toBe("a");
    });

    it("keeps the version beside the country the network gave", async () => {
      await submit(
        { detailsArm: "b", answers: abAnswers() },
        { "cloudfront-viewer-country": "DE" }
      );
      expect(rpcBody().p_answers["15001"]).toBe("Germany");
      expect(consentPatch().details_arm).toBe("b");
      expect(consentPatch().marketing_opt_in_terms_version).toBe(
        MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS
      );
    });

    it("records no version for a classic run", async () => {
      await submit({ detailsArm: "a", answers: { ...validBody().answers, "16015": YES } });
      expect(consentPatch()).not.toHaveProperty("details_arm");
      expect(consentPatch().marketing_opt_in_terms_version).toBe(MARKETING_OPT_IN_TERMS_VERSION);
    });

    it("reads anything but a or b as no version, and still takes the survey", async () => {
      await submit({ detailsArm: "c", answers: abAnswers() });
      expect(consentPatch()).not.toHaveProperty("details_arm");
    });

    it("stamps consent without the version while its column is missing (deploy before migration)", async () => {
      mockFetchWithTimeout.mockImplementation((async (
        url: string,
        init?: { method?: string; body?: string }
      ) => {
        if (url.includes("/rpc/submit_survey")) {
          return { ok: true, json: async () => ({ success: true, submission_id: 123 }) };
        }
        if (
          url.includes("/rest/v1/survey_submission?") &&
          init?.method === "PATCH" &&
          String(init.body).includes("details_arm")
        ) {
          return {
            ok: false,
            status: 400,
            json: async () => ({}),
            text: async () =>
              '{"code":"PGRST204","message":"Could not find the \'details_arm\' column of \'survey_submission\' in the schema cache"}',
          };
        }
        return { ok: true, status: 200, json: async () => [], text: async () => "" };
      }) as never);
      await submit({ detailsArm: "a", answers: abAnswers() });
      const patches = calls()
        .filter(
          (c) =>
            c.url.includes("/rest/v1/survey_submission?") &&
            c.method === "PATCH" &&
            (c.body ?? "").includes("terms_version")
        )
        .map((c) => JSON.parse(c.body!) as Record<string, unknown>);
      expect(patches).toHaveLength(2);
      expect(patches[0]).toHaveProperty("details_arm", "a");
      expect(patches[1]).not.toHaveProperty("details_arm");
      expect(patches[1]).toMatchObject({
        marketing_opt_in_terms_version: MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS,
        terms_version: expect.any(String),
      });
    });
  });

  // Eman's switch note on the State of Desire sheet: the tick is kept with its own consent.
  // Mark sends the EUR 5 code by hand (17 Nov), so the record is all the server keeps.
  describe("the State of Desire tick's own consent record", () => {
    async function submit(extra: Record<string, unknown> = {}) {
      allowCsrf();
      allowRateLimit();
      allowCooldown();
      mockSupabaseRpcOk();
      const res = await POST(makeRequest({ ...validBody(), ...extra }));
      expect(res.status).toBe(200);
    }

    const submissionPatches = () =>
      mockFetchWithTimeout.mock.calls
        .map((c) => ({
          url: c[0] as string,
          method: ((c[1] as { method?: string })?.method || "GET").toUpperCase(),
          body: (c[1] as { body?: string })?.body ?? "",
        }))
        .filter((c) => c.url.includes("/rest/v1/survey_submission") && c.method === "PATCH")
        .map((c) => JSON.parse(c.body) as Record<string, unknown>);
    const tickPatch = () => submissionPatches().find((b) => "state_of_desire_opt_in_at" in b);

    it("stamps when the box was ticked and under which words", async () => {
      await submit({ stateOfDesireTicked: true });
      expect(tickPatch()).toEqual({
        state_of_desire_opt_in_at: expect.any(String),
        state_of_desire_opt_in_version: DESIRE_SHEET_COPY_VERSION,
      });
      expect(DESIRE_SHEET_COPY_VERSION).toBe("2026-11-12");
    });

    it("keeps it out of the consent PATCH, which a missing column would otherwise refuse", async () => {
      await submit({ stateOfDesireTicked: true });
      const consent = submissionPatches().find((b) => "terms_version" in b);
      expect(consent).toBeDefined();
      expect(consent).not.toHaveProperty("state_of_desire_opt_in_at");
      expect(consent).not.toHaveProperty("state_of_desire_opt_in_version");
    });

    it.each([
      ["no tick", {}],
      ["anything but true", { stateOfDesireTicked: "yes" }],
    ])("stamps nothing for %s", async (_what, extra) => {
      await submit(extra);
      expect(tickPatch()).toBeUndefined();
    });

    it("still answers 200 when the stamp is refused (migration not applied)", async () => {
      allowCsrf();
      allowRateLimit();
      allowCooldown();
      mockSupabaseRpcOk();
      mockFetchWithTimeout.mockImplementation(async (url: string, init?: { body?: string }) =>
        (init?.body ?? "").includes("state_of_desire_opt_in_at")
          ? {
              ok: false,
              status: 400,
              text: async () => '{"code":"PGRST204","message":"Could not find the column"}',
            }
          : { ok: true, json: async () => [], text: async () => "" }
      );
      const res = await POST(makeRequest({ ...validBody(), stateOfDesireTicked: true }));
      expect(res.status).toBe(200);
      expect(tickPatch()).toBeDefined();
      expect(submissionPatches().find((b) => "terms_version" in b)).toBeDefined();
    });
  });

  /**
   * The client clamps `durationMs` to 86_400_000, and since main's "a finished survey is
   * never stranded" fix the server clamps to the same bound instead of refusing past it
   * (a resumed draft, whose `startedAt` comes from localStorage, routinely exceeds it).
   * These pin the BOUND ITSELF from the server side, so the clamp in `useSubmitSurvey`
   * and the schema here cannot quietly drift apart.
   */
  describe("the durationMs ceiling the client clamps to", () => {
    const storedDuration = () => {
      const call = mockFetchWithTimeout.mock.calls.find((c) =>
        String(c[0]).includes("/rpc/submit_survey")
      );
      return JSON.parse(call![1].body).p_duration_ms;
    };

    beforeEach(() => {
      allowCsrf();
      allowRateLimit();
      allowCooldown();
      mockSupabaseRpcOk();
    });

    it("accepts exactly 86_400_000", async () => {
      const res = await POST(makeRequest({ ...validBody(), durationMs: 86_400_000 }));
      expect(res.status).toBe(200);
      expect(storedDuration()).toBe(86_400_000);
    });

    it("stores one millisecond more as the ceiling, never refusing the reader", async () => {
      const res = await POST(makeRequest({ ...validBody(), durationMs: 86_400_001 }));
      expect(res.status).toBe(200);
      expect(storedDuration()).toBe(86_400_000);
    });
  });

  describe("C13 arm stamping on utm_tracker", () => {
    const SESSION = "6f1c2a44-8e21-4d0b-9a77-2b3c4d5e6f70";

    /**
     * Two sessions whose arms are WRITTEN OUT, one per arm.
     *
     * `expect(["control", "variant"]).toContain(arm)` is true of any string the route
     * could possibly emit. Verified: replacing the derivation with a hardcoded
     * `"control"` left the whole suite green — the experiment would have reported 100%
     * control, which reads as "no difference" rather than as a bug.
     *
     * The expected values are literals rather than a second call to
     * `assignQuestionOrderArm`, so this also fails if the hash or the salt ever changes.
     * That is the intent: an arm assignment that shifts mid-experiment resplits everyone
     * and invalidates the comparison, so it must not pass quietly.
     *
     * Their runs began while the test ran. One begun from its end (QUESTION_ORDER_TEST_END)
     * was asked the new order whatever its session drew, and is stamped so (below).
     */
    const ARM_FIXTURES = [
      { sessionId: "00000000-0000-4000-8000-000000000007", arm: "control" },
      { sessionId: "00000000-0000-4000-8000-000000000001", arm: "variant" },
    ] as const;
    const DURING_TEST = "2026-11-10T10:00:00.000Z";

    // Located by URL, not by index. An earlier draft of this block sat outside the
    // parent describe, so it missed that describe's `vi.resetAllMocks()` and read
    // call 0 of a much earlier test: three false failures and one false pass.
    const rpcTracker = () => {
      const call = mockFetchWithTimeout.mock.calls.find((c) =>
        String(c[0]).includes("/rpc/submit_survey")
      );
      if (!call) throw new Error("submit_survey RPC was never called");
      return JSON.parse(call[1].body).p_utm_tracker;
    };

    beforeEach(() => {
      allowCsrf();
      allowRateLimit();
      allowCooldown();
      mockSupabaseRpcOk();
    });

    it.each(ARM_FIXTURES)(
      "stamps the arm the respondent actually saw ($arm)",
      async ({ sessionId, arm }) => {
        // The premise of deriving server-side is that the stamp cannot disagree with what
        // was rendered. That only holds if the derivation is real — assert the VALUE.
        await POST(
          makeRequest({
            ...validBody(),
            sessionId,
            startedAt: DURING_TEST,
            utmTracker: JSON.stringify({ utm_source: "google" }),
          })
        );
        expect(JSON.parse(rpcTracker()).question_order_arm).toBe(arm);
      }
    );

    it.each(ARM_FIXTURES)(
      "stamps the new order on a run begun from the test's end, whatever it drew ($arm)",
      async ({ sessionId }) => {
        await POST(
          makeRequest({
            ...validBody(),
            sessionId,
            startedAt: QUESTION_ORDER_TEST_END,
            utmTracker: JSON.stringify({ utm_source: "google" }),
          })
        );
        expect(JSON.parse(rpcTracker()).question_order_arm).toBe("variant");
      }
    );

    it("agrees with the pure function the readouts use", async () => {
      // Whatever the route stamps must equal what the readouts recompute from the same session
      // id and start. A change to either that does not move the other is a silent desync. That
      // it is also the order the reader was asked is checked on the client's side, against the
      // same function (useSurveyState.test.ts, "C13 arm").
      const body = { ...validBody(), sessionId: SESSION };
      await POST(makeRequest({ ...body, utmTracker: JSON.stringify({ utm_source: "google" }) }));
      expect(JSON.parse(rpcTracker()).question_order_arm).toBe(
        questionOrderArmAt(SESSION, Date.parse(body.startedAt))
      );
    });

    it("stamps survey2 on a run that answered a question only Survey 2.0 asks", async () => {
      // The switch that gave the run 2.0 can't be read back for a past start, so the answers
      // decide (questionOrderArmOfSubmission): every 2.0 run answers 17001-17003.
      await POST(
        makeRequest({
          ...validBody(),
          sessionId: SESSION,
          answers: { ...validBody().answers, "17001": 6 },
          utmTracker: JSON.stringify({ utm_source: "google" }),
        })
      );
      expect(JSON.parse(rpcTracker()).question_order_arm).toBe("survey2");
    });

    it("adds the arm to a tracker that already exists", async () => {
      const utmJson = JSON.stringify({ utm_source: "google" });
      await POST(makeRequest({ ...validBody(), sessionId: SESSION, utmTracker: utmJson }));

      const stamped = JSON.parse(rpcTracker());
      expect(stamped.utm_source).toBe("google");
      expect(["control", "variant"]).toContain(stamped.question_order_arm);
    });

    it("NEVER creates a tracker just to hold the arm", async () => {
      // get_dropout_funnel and three other queries treat `utm_tracker IS NOT NULL`
      // as "has attribution data". 36.3% of submissions have no tracker and every
      // one has a session id, so stamping unconditionally would pull all of them
      // into those charts as 'direct'. The arm is recomputable from session_id, so
      // leaving it unstamped costs nothing.
      await POST(makeRequest({ ...validBody(), sessionId: SESSION }));
      expect(rpcTracker()).toBeNull();
    });

    it("leaves a tracker untouched when there is no session to derive an arm from", async () => {
      const utmJson = JSON.stringify({ utm_source: "google" });
      await POST(makeRequest({ ...validBody(), utmTracker: utmJson }));
      expect(rpcTracker()).toBe(utmJson);
    });

    it("drops the arm rather than the tracker when the 1000-char budget is tight", async () => {
      // Each stamp commits only if it still fits. Adding both and testing the total
      // would lose whatever else was being stamped alongside it.
      //
      // The arm always adds exactly 31 chars (`,"question_order_arm":"control"` —
      // both arm values serialise to 9, so this holds whichever way the session
      // hashes). 951 x's makes the tracker 970, and 970 + 31 = 1001: one past.
      const fat = JSON.stringify({ utm_campaign: "x".repeat(951) });
      expect(fat.length).toBe(970);
      await POST(makeRequest({ ...validBody(), sessionId: SESSION, utmTracker: fat }));

      const out = rpcTracker();
      expect(out).toBe(fat); // unchanged — the arm did not fit and nothing was lost
      expect(JSON.parse(out).utm_campaign).toHaveLength(951);
    });

    it("still stamps at exactly the 1000-char limit", async () => {
      // Pins `> 1000` rather than `>= 1000`. 950 x's -> 969 + 31 = 1000 exactly.
      const snug = JSON.stringify({ utm_campaign: "x".repeat(950) });
      expect(snug.length).toBe(969);
      await POST(makeRequest({ ...validBody(), sessionId: SESSION, utmTracker: snug }));

      const out = rpcTracker();
      expect(out).toHaveLength(1000);
      expect(["control", "variant"]).toContain(JSON.parse(out).question_order_arm);
    });
  });

  describe("email question version stamping on utm_tracker", () => {
    /**
     * Since its test ended (4 Nov 2026) every free run is shown, and stamped, the
     * anonymous version, whichever arm its session id drew during the test.
     */
    const SESSIONS = [
      "00000000-0000-4000-8000-000000000007", // drew control during the test
      "00000000-0000-4000-8000-000000000000", // drew anonymous
    ] as const;

    const rpcTracker = () => {
      const call = mockFetchWithTimeout.mock.calls.find((c) =>
        String(c[0]).includes("/rpc/submit_survey")
      );
      if (!call) throw new Error("submit_survey RPC was never called");
      return JSON.parse(call[1].body).p_utm_tracker;
    };

    beforeEach(() => {
      allowCsrf();
      allowRateLimit();
      allowCooldown();
      mockSupabaseRpcOk();
    });

    it.each(SESSIONS)("stamps the anonymous version on every free run (%s)", async (sessionId) => {
      await POST(
        makeRequest({
          ...validBody(),
          sessionId,
          utmTracker: JSON.stringify({ utm_source: "google" }),
        })
      );
      expect(JSON.parse(rpcTracker()).contact_question_arm).toBe("anonymous");
    });

    it("stamps nothing without a session id: our survey always sends one", async () => {
      await POST(
        makeRequest({
          ...validBody(),
          sessionId: null,
          utmTracker: JSON.stringify({ utm_source: "google" }),
        })
      );
      expect(JSON.parse(rpcTracker())).not.toHaveProperty("contact_question_arm");
    });

    it("replaces an email version the browser claims with the one shown", async () => {
      await POST(
        makeRequest({
          ...validBody(),
          sessionId: "00000000-0000-4000-8000-000000000007",
          utmTracker: JSON.stringify({ utm_source: "google", contact_question_arm: "control" }),
        })
      );
      expect(JSON.parse(rpcTracker()).contact_question_arm).toBe("anonymous");
    });

    it("never creates a tracker just to hold it", async () => {
      await POST(
        makeRequest({ ...validBody(), sessionId: "00000000-0000-4000-8000-000000000000" })
      );
      expect(rpcTracker()).toBeNull();
    });

    it("gives it up before C13's arm when the 1000-char budget is tight", async () => {
      // 969 characters: C13's 31 fit exactly, the email arm's do not.
      const snug = JSON.stringify({ utm_campaign: "x".repeat(950) });
      await POST(
        makeRequest({
          ...validBody(),
          sessionId: "00000000-0000-4000-8000-000000000007",
          // Begun while the opening order test ran, so the arm is the one this session drew.
          startedAt: "2026-11-10T10:00:00.000Z",
          utmTracker: snug,
        })
      );
      const out = JSON.parse(rpcTracker());
      expect(out.question_order_arm).toBe("control");
      expect(out.contact_question_arm).toBeUndefined();
    });
  });
});

describe("POST /api/survey — a finished survey is never stranded", () => {
  // Regression, 2026-10-04: at the final submit a 400 or a 429 is a dead end. Retry
  // resends the same stored payload, and only Start Over (which discards every answer)
  // gets the reader out. Four readers lost their report that way in September.
  type Init = { method?: string; body?: string };
  const SESSION = "3f2b8c1e-9d4a-4e7b-8a6f-2c1d0e9b7a65";
  function routeFetch(handlers: Record<string, (url: string, init?: Init) => unknown>) {
    mockFetchWithTimeout.mockImplementation(async (url: string, init?: Init) => {
      for (const [fragment, reply] of Object.entries(handlers)) {
        if (url.includes(fragment)) return reply(url, init);
      }
      return { ok: true, json: async () => [] };
    });
  }
  const rpcOk = () => ({ ok: true, json: async () => ({ success: true, submission_id: 123 }) });
  const rpcBody = () => {
    const call = mockFetchWithTimeout.mock.calls.find((c) =>
      (c[0] as string).includes("/rpc/submit_survey")
    );
    return JSON.parse((call![1] as { body: string }).body);
  };

  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    mockGetClientIp.mockReturnValue("1.2.3.4");
    mockResendEmailsSend.mockResolvedValue({ data: { id: "e1" } });
    __resetSurveyStatusCacheForTests(false);
    mockIsFeatureEnabled.mockResolvedValue(true);
    allowCsrf();
    allowRateLimit();
    allowCooldown();
  });

  it("gives a replayed submit its submission back, without the cooldown or a second submit", async () => {
    routeFetch({
      "/survey_submission?session_id=": () => ({
        ok: true,
        json: async () => [{ id: 77, status: "completed" }],
      }),
      "/report_access_token?survey_submission_id=eq.77": () => ({
        ok: true,
        json: async () => [{ token: "rpt_existing" }],
      }),
    });

    const res = await POST(makeRequest({ ...validBody(), sessionId: SESSION }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      submissionId: 77,
      reportToken: "rpt_existing",
    });
    expect(mockCheckCooldown).not.toHaveBeenCalled();
    expect(
      mockFetchWithTimeout.mock.calls.some((c) => (c[0] as string).includes("/rpc/submit_survey"))
    ).toBe(false);
    expect(mockResendEmailsSend).not.toHaveBeenCalled();
  });

  it("deletes the run's draft once a submission lands", async () => {
    routeFetch({ "/rpc/submit_survey": rpcOk });

    await POST(makeRequest({ ...validBody(), sessionId: SESSION }));

    await vi.waitFor(() =>
      expect(
        mockFetchWithTimeout.mock.calls.some(
          (c) =>
            (c[0] as string).includes(`/survey_partial_save?session_id=eq.${SESSION}`) &&
            (c[1] as Init | undefined)?.method === "DELETE"
        )
      ).toBe(true)
    );
  });

  it("deletes the draft a replayed submit saved again on its way here", async () => {
    // A repeat (Retry, a page that loaded mid-submit and resent) re-saves the draft first,
    // after the first submit's delete has run: the answers and IP then sat there 30 days.
    routeFetch({
      "/survey_submission?session_id=": () => ({
        ok: true,
        json: async () => [{ id: 77, status: "completed" }],
      }),
      "/report_access_token?survey_submission_id=eq.77": () => ({
        ok: true,
        json: async () => [{ token: "rpt_existing" }],
      }),
    });

    await POST(makeRequest({ ...validBody(), sessionId: SESSION }));

    await vi.waitFor(() =>
      expect(
        mockFetchWithTimeout.mock.calls.some(
          (c) =>
            (c[0] as string).includes(`/survey_partial_save?session_id=eq.${SESSION}`) &&
            (c[1] as Init | undefined)?.method === "DELETE"
        )
      ).toBe(true)
    );
  });

  it("gives a replayed submit whose submission never got a link a new one", async () => {
    routeFetch({
      "/survey_submission?session_id=": () => ({
        ok: true,
        json: async () => [{ id: 77, status: "completed" }],
      }),
      "/report_access_token": (_url, init) =>
        init?.method === "POST" ? { ok: true } : { ok: true, json: async () => [] },
    });

    const json = await (await POST(makeRequest({ ...validBody(), sessionId: SESSION }))).json();

    expect(json.reportToken).toMatch(/^rpt_[A-Za-z0-9]{20}$/);
  });

  it("clamps a negative duration (a clock set back) to zero", async () => {
    routeFetch({ "/rpc/submit_survey": rpcOk });
    const res = await POST(makeRequest({ ...validBody(), durationMs: -90_000 }));
    expect(res.status).toBe(200);
    expect(rpcBody().p_duration_ms).toBe(0);
  });

  it("cuts a name over 80 characters instead of refusing it", async () => {
    routeFetch({ "/rpc/submit_survey": rpcOk });
    const res = await POST(makeRequest({ ...validBody(), firstName: "A".repeat(200) }));
    expect(res.status).toBe(200);
    expect(rpcBody().p_first_name).toHaveLength(80);
  });

  it("tidies pasted extras around the email", async () => {
    routeFetch({ "/rpc/submit_survey": rpcOk });
    const res = await POST(makeRequest({ ...validBody(), email: " <Alice@Example.com.> " }));
    expect(res.status).toBe(200);
    expect(rpcBody().p_email).toBe("alice@example.com");
  });

  it("names the email when it is the field at fault, so the screen can send the reader back", async () => {
    const res = await POST(makeRequest({ ...validBody(), email: "a..b@example.com" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid input", field: "email" });
  });

  it("submits without the session when its id is not a UUID", async () => {
    routeFetch({ "/rpc/submit_survey": rpcOk });
    const res = await POST(makeRequest({ ...validBody(), sessionId: "s-1696400000000-abc123" }));
    expect(res.status).toBe(200);
    expect(rpcBody().p_session_id).toBeNull();
  });

  it("drops an over-long tracker instead of refusing the submission", async () => {
    routeFetch({ "/rpc/submit_survey": rpcOk });
    const res = await POST(makeRequest({ ...validBody(), utmTracker: "x".repeat(1500) }));
    expect(res.status).toBe(200);
    expect(rpcBody().p_utm_tracker).toBeNull();
  });

  it("trims over-cap answers and drops answers to hidden questions", async () => {
    routeFetch({ "/rpc/submit_survey": rpcOk });
    const answers = { ...validBody().answers, "16001": ["a", "b", "c"], "15011": "x" };
    const res = await POST(makeRequest({ ...validBody(), answers }));
    expect(res.status).toBe(200);
    expect(rpcBody().p_answers["16001"]).toEqual(["a", "b"]);
    expect(rpcBody().p_answers).not.toHaveProperty("15011");
  });

  describe("a submit we stopped waiting for", () => {
    /**
     * The database carries on after the request times out, so the insert may still
     * commit. Releasing the cooldown let an immediate Retry find no submission yet and
     * create a second one (two reports, two emails).
     */
    const timeout = () => {
      throw new Error(
        "Request timeout after 15000ms: https://test.supabase.co/rest/v1/rpc/submit_survey"
      );
    };

    beforeEach(() => {
      __setSubmitLandPollMsForTests(0);
    });

    it("gives the submit more time than a lookup, and answers before the browser gives up", async () => {
      routeFetch({ "/rpc/submit_survey": rpcOk });
      await POST(makeRequest({ ...validBody(), sessionId: SESSION }));
      const rpc = mockFetchWithTimeout.mock.calls.find((c) =>
        (c[0] as string).includes("/rpc/submit_survey")
      );
      expect((rpc![1] as { timeoutMs: number }).timeoutMs).toBeGreaterThan(8_000);
      // The browser abandons the request at SUBMIT_TIMEOUT_MS; leave 5 s for the rest of it.
      expect(SUBMIT_WORST_CASE_MS + 5_000).toBeLessThan(SUBMIT_TIMEOUT_MS);
    });

    it("keeps the cooldown and answers 503 when it never lands", async () => {
      routeFetch({ "/rpc/submit_survey": timeout });
      const res = await POST(makeRequest({ ...validBody(), sessionId: SESSION }));
      expect(res.status).toBe(503);
      expect(mockReleaseCooldown).not.toHaveBeenCalled();
      // the initial check, then three landing checks
      const lookups = mockFetchWithTimeout.mock.calls.filter((c) =>
        (c[0] as string).includes("/survey_submission?session_id=")
      );
      expect(lookups.length).toBe(1 + 1 + 3);
    });

    it("finishes it when it lands: the submission, a report link and the email", async () => {
      let lookups = 0;
      routeFetch({
        "/rpc/submit_survey": timeout,
        "/survey_submission?session_id=": () => ({
          ok: true,
          // the replay check and the submit's own check see nothing; the first landing check sees it
          json: async () => (++lookups >= 3 ? [{ id: 777, status: "completed" }] : []),
        }),
      });
      const res = await POST(makeRequest({ ...validBody(), sessionId: SESSION }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.submissionId).toBe(777);
      expect(json.reportToken).toMatch(/^rpt_/);
      expect(mockReleaseCooldown).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(mockResendEmailsSend).toHaveBeenCalledTimes(1));
    });

    it("still gives the cooldown back when the submit was refused (nothing was written)", async () => {
      routeFetch({
        "/rpc/submit_survey": () => ({ ok: false, status: 400, json: async () => ({}) }),
      });
      await POST(makeRequest({ ...validBody(), sessionId: SESSION }));
      expect(mockReleaseCooldown).toHaveBeenCalledWith("alice@example.com", "survey-email");
    });
  });

  it("scores a replayed submission that never was (its first request died after the insert)", async () => {
    routeFetch({
      "/survey_submission?session_id=": () => ({
        ok: true,
        json: async () => [{ id: 77, status: "completed" }],
      }),
      "/scoring_result?survey_submission_id=eq.77": () => ({ ok: true, json: async () => [] }),
      "/report_access_token?survey_submission_id=eq.77": () => ({
        ok: true,
        json: async () => [{ token: "rpt_existing" }],
      }),
    });
    const res = await POST(makeRequest({ ...validBody(), sessionId: SESSION }));
    expect(res.status).toBe(200);
    const stored = mockFetchWithTimeout.mock.calls.find((c) =>
      (c[0] as string).includes("/scoring_result?on_conflict=survey_submission_id")
    );
    expect(stored, "the replay must store the missing scoring").toBeDefined();
    expect(JSON.parse((stored![1] as { body: string }).body)).toMatchObject({
      survey_submission_id: 77,
    });
  });

  it("gives the email cooldown back when the submit fails", async () => {
    routeFetch({
      "/rpc/submit_survey": () => ({ ok: false, status: 500, json: async () => ({}) }),
    });
    const res = await POST(makeRequest(validBody()));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(mockReleaseCooldown).toHaveBeenCalledWith("alice@example.com", "survey-email");
  });

  it("tries the report link twice before giving up on it", async () => {
    let posts = 0;
    routeFetch({
      "/rpc/submit_survey": rpcOk,
      "/report_access_token": () => ({ ok: ++posts > 1, status: posts > 1 ? 201 : 503 }),
    });
    const json = await (await POST(makeRequest(validBody()))).json();
    expect(posts).toBe(2);
    expect(json.reportToken).toMatch(/^rpt_/);
  });
});

// ────────────────────────────────────────────────────────────────────────
// No country or postal code question since 19 Dec 2026 (Mark, 16 Dec): the country from the
// network, the time zone from the browser
// ────────────────────────────────────────────────────────────────────────

describe("POST /api/survey: the country from the network, the time zone from the browser", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://test.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    mockGetClientIp.mockReturnValue("1.2.3.4");
    mockFetchWithTimeout.mockResolvedValue({
      ok: true,
      json: async () => [],
      text: async () => "",
    });
    mockResendEmailsSend.mockResolvedValue({ data: { id: "e1" } });
    __resetSurveyStatusCacheForTests(false);
    mockIsFeatureEnabled.mockImplementation(
      (async (key: string) =>
        key !== "report_gate_archetype_reveal" &&
        key !== "report_gate_choose_price") as unknown as () => Promise<boolean>
    );
    allowCsrf();
    allowRateLimit();
    allowCooldown();
  });

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    POST(
      new Request("http://localhost:3000/api/survey", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      })
    );

  const rpcAnswers = () => {
    const call = mockFetchWithTimeout.mock.calls.find((c) =>
      (c[0] as string).includes("/rpc/submit_survey")
    );
    return JSON.parse((call![1] as { body: string }).body).p_answers as Record<string, unknown>;
  };

  const consentPatches = () =>
    mockFetchWithTimeout.mock.calls
      .filter(
        (c) =>
          (c[0] as string).includes("/rest/v1/survey_submission?") &&
          (c[1] as { method?: string } | undefined)?.method === "PATCH" &&
          String((c[1] as { body?: string }).body).includes("terms_version")
      )
      .map((c) => JSON.parse((c[1] as { body: string }).body) as Record<string, unknown>);

  it("names a country by its code as the survey's list does", () => {
    expect(countryNameForCode("DE")).toBe("Germany");
    expect(countryNameForCode("us")).toBe("United States");
    expect(countryNameForCode("AQ")).toBeNull();
    expect(countryNameForCode(null)).toBeNull();
  });

  it("stores the network's country as the country answer when the reader gave none", async () => {
    mockSupabaseRpcOk();
    const res = await post(validBody(), { "cloudfront-viewer-country": "DE" });
    expect(res.status).toBe(200);
    expect(rpcAnswers()["15001"]).toBe("Germany");
  });

  it("keeps a country the reader picked (a classic run, or a draft begun before)", async () => {
    mockSupabaseRpcOk();
    await post(
      { ...validBody(), answers: { ...validBody().answers, "15001": "Austria" } },
      { "cloudfront-viewer-country": "DE" }
    );
    expect(rpcAnswers()["15001"]).toBe("Austria");
  });

  it("adds no country without the platform's header", async () => {
    mockSupabaseRpcOk();
    await post(validBody());
    expect(rpcAnswers()).not.toHaveProperty("15001");
  });

  it("adds no country for a code the survey's list lacks, or a header that isn't a code", async () => {
    mockSupabaseRpcOk();
    await post(validBody(), { "cloudfront-viewer-country": "AQ" });
    expect(rpcAnswers()).not.toHaveProperty("15001");
    mockFetchWithTimeout.mockClear();
    mockSupabaseRpcOk();
    await post(validBody(), { "cloudfront-viewer-country": "germany" });
    expect(rpcAnswers()).not.toHaveProperty("15001");
  });

  it("stamps the browser's time zone with the consent record", async () => {
    mockSupabaseRpcOk();
    await post({ ...validBody(), timeZone: "America/Denver" });
    expect(consentPatches()[0]).toMatchObject({
      time_zone: "America/Denver",
      consent_at: expect.any(String),
      terms_version: expect.any(String),
    });
  });

  it("drops a time zone that isn't one, and still takes the survey", async () => {
    for (const timeZone of [
      "Mars/Olympus_Mons",
      "+05:00",
      "EST5EDT",
      "Europe/" + "a".repeat(80),
      42,
    ]) {
      mockFetchWithTimeout.mockClear();
      mockSupabaseRpcOk();
      const res = await post({ ...validBody(), timeZone });
      expect(res.status).toBe(200);
      expect(consentPatches()[0]).not.toHaveProperty("time_zone");
    }
  });

  it("stamps consent without the time zone while its column is missing (deploy before migration)", async () => {
    mockSupabaseRpcOk();
    mockFetchWithTimeout.mockImplementation(
      async (url: string, init?: { method?: string; body?: string }) => {
        if (
          url.includes("/rest/v1/survey_submission?") &&
          init?.method === "PATCH" &&
          String(init.body).includes("time_zone")
        ) {
          return {
            ok: false,
            status: 400,
            json: async () => ({}),
            text: async () =>
              '{"code":"PGRST204","message":"Could not find the \'time_zone\' column of \'survey_submission\' in the schema cache"}',
          };
        }
        return { ok: true, status: 200, json: async () => [], text: async () => "" };
      }
    );
    const res = await post({ ...validBody(), timeZone: "Europe/Berlin" });
    expect(res.status).toBe(200);
    const patches = consentPatches();
    expect(patches).toHaveLength(2);
    expect(patches[0]).toHaveProperty("time_zone", "Europe/Berlin");
    expect(patches[1]).not.toHaveProperty("time_zone");
    expect(patches[1]).toMatchObject({
      consent_at: expect.any(String),
      terms_version: expect.any(String),
    });
  });
});
