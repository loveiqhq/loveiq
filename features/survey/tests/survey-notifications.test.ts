import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAfter,
  mockLogger,
  mockVerifyCsrf,
  mockCheckRateLimit,
  mockCheckCooldown,
  mockGetClientIp,
  mockFetchWithTimeout,
  mockComputeSurveyScoring,
  mockEnsureSubmissionScored,
  mockEnsurePersonalReportForSubmission,
  mockSubmitSurveyOnce,
  mockSupabaseFetch,
  mockNoteReaderReturn,
  mockPostExpertTalk,
} = vi.hoisted(() => ({
  mockAfter: vi.fn(),
  mockLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
  mockVerifyCsrf: vi.fn<() => Promise<boolean>>(),
  mockCheckRateLimit: vi.fn(),
  mockCheckCooldown: vi.fn(),
  mockGetClientIp: vi.fn(),
  mockFetchWithTimeout: vi.fn(),
  mockComputeSurveyScoring: vi.fn(),
  mockEnsureSubmissionScored: vi.fn(),
  mockEnsurePersonalReportForSubmission: vi.fn(),
  mockSubmitSurveyOnce: vi.fn(),
  mockSupabaseFetch: vi.fn(),
  mockNoteReaderReturn: vi.fn(),
  mockPostExpertTalk: vi.fn(),
}));

vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server");
  return {
    ...actual,
    after: (...args: unknown[]) => mockAfter(...args),
  };
});

vi.mock("@shared/observability/logger", () => ({
  default: mockLogger,
}));

vi.mock("@shared/http/csrf", () => ({
  verifyCsrfToken: (...args: unknown[]) => mockVerifyCsrf(...(args as [])),
}));

vi.mock("@shared/http/ratelimit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  checkCooldown: (...args: unknown[]) => mockCheckCooldown(...args),
  getClientIp: (...args: unknown[]) => mockGetClientIp(...args),
}));

vi.mock("@shared/http/fetch-with-timeout", () => ({
  fetchWithTimeout: (...args: unknown[]) => mockFetchWithTimeout(...args),
}));

// The journey assembler reads through supabaseFetch. Mock it directly rather than
// configuring SUPABASE_* env vars: doing that globally also switches on other
// post-response work in this route, which broke the sibling tests with a 503.
vi.mock("@features/admin/server/supabase", () => ({
  supabaseFetch: (...args: unknown[]) => mockSupabaseFetch(...args),
}));

vi.mock("@features/survey/server/server", () => ({
  computeSurveyScoring: (...args: unknown[]) => mockComputeSurveyScoring(...args),
  ensureSubmissionScored: (...args: unknown[]) => mockEnsureSubmissionScored(...args),
  submitSurveyOnce: (...args: unknown[]) => mockSubmitSurveyOnce(...args),
  isSurveyClosed: () => Promise.resolve(false),
  // No earlier submission under this session: the replay path stays out of the way.
  fetchSubmissionBySessionId: () => Promise.resolve(null),
  // The journey knows a Survey 2.0 run by this terms version.
  CONSENT_TERMS_VERSION_SURVEY_2: "2026-11-23",
}));

// The "Came back" reply a resumed survey sets off: what it is handed (its rules are its own tests').
vi.mock("@features/attribution/server/return-ping", () => ({
  noteReaderReturn: (...args: unknown[]) => mockNoteReaderReturn(...args),
}));

// #expert-talks: what the route hands over (the post itself is expertTalkPost.test.ts's).
vi.mock("@features/survey/server/expertTalkPost", async (importActual) => ({
  ...(await importActual<typeof import("@features/survey/server/expertTalkPost")>()),
  postExpertTalkRequest: (...args: unknown[]) => mockPostExpertTalk(...args),
}));

vi.mock("@features/report/server/personalReport", () => ({
  ensurePersonalReportForSubmission: (...args: unknown[]) =>
    mockEnsurePersonalReportForSubmission(...args),
}));

import { POST } from "@/app/api/survey/route";
import { SURVEY_TOTAL_QUESTIONS } from "@features/survey/server/utils";
import { isHidden } from "@features/survey/questionFlags";
import {
  SURVEY_2_AREAS_QID,
  SURVEY_2_DETAILS_QID,
  SURVEY_2_ORDER,
} from "@features/survey/survey2/order";

function validBody() {
  return {
    email: "alice@example.com",
    firstName: "Alice",
    answers: { q1: "yes", q2: 3 },
    startedAt: new Date().toISOString(),
    durationMs: 120000,
    sessionId: "550e8400-e29b-41d4-a716-446655440000",
  };
}

function makeRequest(body: unknown = validBody()) {
  return new Request("http://localhost:3000/api/survey", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/survey notifications", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SLACK_SURVEY_WEBHOOK_URL = "https://hooks.slack.test/services/survey";
    mockVerifyCsrf.mockResolvedValue(true);
    mockCheckRateLimit.mockResolvedValue({
      allowed: true,
      remaining: 2,
      resetAt: new Date(Date.now() + 60_000),
    });
    mockCheckCooldown.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    mockGetClientIp.mockReturnValue("1.2.3.4");
    mockComputeSurveyScoring.mockReturnValue(null);
    mockEnsureSubmissionScored.mockResolvedValue({
      primaryArchetype: "Spark Seeker",
      v5PrimaryArchetype: null,
    });
    mockEnsurePersonalReportForSubmission.mockResolvedValue({ id: 10 });
    mockAfter.mockImplementation(async (fn: () => Promise<void>) => {
      await fn();
    });
    mockSupabaseFetch.mockReset();
  });

  /**
   * Route the journey assembler's Supabase reads so the notification exercises the
   * REAL enriched path, rather than degrading to the no-journey fallback.
   */
  function routeJourneyAndSlack(submissionRow: Record<string, unknown> | null) {
    mockFetchWithTimeout.mockResolvedValue({ ok: true, status: 200, text: async () => "ok" });
    mockSupabaseFetch.mockImplementation(async (path: string) => {
      if (String(path).includes("/survey_submission?")) {
        return { ok: true, status: 200, json: async () => (submissionRow ? [submissionRow] : []) };
      }
      if (String(path).includes("/report_price_quote?")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              plan: "full_report",
              experiment_group: "A3",
              base_price_bucket: "A3",
              forced_paywall_arm: "treatment",
              device_type: "iOS",
              country_tier: "tier_2",
              current_price: 29,
              currency: "eur",
              purchased_at: null,
              checkout_started_at: null,
            },
          ],
        };
      }
      // analytics_event, and anything else the assembler asks for
      return { ok: true, status: 200, json: async () => [] };
    });
  }

  const SUBMISSION_ROW = {
    id: 123,
    session_id: "550e8400-e29b-41d4-a716-446655440000",
    start_date_time: "2026-08-24T10:00:00.000Z",
    created_date_time: "2026-08-24T10:12:00.000Z",
    status: "completed",
    duration_ms: 720_000,
    utm_tracker: JSON.stringify({
      utm_source: "google",
      landing_variant: "white_prev",
      survey_variant: "dark",
    }),
    app_user: { email: "ada@example.com", first_name: "Ada" },
  };

  it("sends an enriched Slack message with the journey and every A/B arm", async () => {
    mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 123, isExisting: false });
    routeJourneyAndSlack(SUBMISSION_ROW);

    const res = await POST(makeRequest());
    expect(res.status).toBe(200);

    expect(mockAfter).toHaveBeenCalledTimes(3);
    expect(mockEnsurePersonalReportForSubmission).toHaveBeenCalledWith({
      reportToken: null,
      submissionId: 123,
    });

    // scheduleAfterResponse calls after(run) without awaiting it, and the journey
    // reads now resolve before the send, so the POST returns first.
    const slackCall = await vi.waitFor(() => {
      const call = mockFetchWithTimeout.mock.calls.find((c) =>
        String(c[0]).startsWith("https://hooks.slack.test/")
      );
      expect(call).toBeDefined();
      return call!;
    });
    const payload = JSON.parse((slackCall[1] as { body: string }).body) as {
      text: string;
      username: string;
      blocks: Array<{ text?: { text?: string }; fields?: Array<{ text?: string }> }>;
    };
    expect(payload.username).toBe("survey_response");

    const flat = [
      payload.text,
      ...payload.blocks.flatMap((b) => [
        b.text?.text ?? "",
        ...(b.fields ?? []).map((f) => f.text ?? ""),
      ]),
    ].join("\n");

    /**
     * Two different guarantees, and only one of them moved.
     *
     * The RAW address must never appear in any form. That is the ROPA row for
     * Slack ("masked email ... never a raw email address") written as a test, and
     * it does not move for anyone.
     *
     * The MASKED address does appear now, on the title line, because Marcus asked
     * for it back (#incoming-surveys, 15 Sep) — it tells the channel at a glance
     * whether a submission is internal or a real visitor. Asserted as the rendered
     * code span, so what actually reaches the channel is pinned rather than merely
     * permitted.
     */
    expect(flat).not.toContain("ada@example.com");
    expect(flat).toContain("Survey submission *#123* `a***@example.com`");
    // the LIVE arm, in plain English — never the raw code. The arm NAME is bolded
    // and its parenthetical is not, so this is asserted as the rendered string.
    expect(flat).toContain("Landing page design: *Landing Page V1* (First Design)");
    // …and so is the price test, Pricing 3.0, once a quote has stamped its list.
    expect(flat).toContain("Report pricing");
    expect(flat).toContain("Pricing 3.0 higher");
    // Concluded experiments are not listed as ones they were in — the paywall and
    // the survey theme since 2026-08-25. The fixture still carries both arms, so this
    // proves the axis list excludes them rather than the values being absent; they are
    // still in the structured log line asserted below.
    expect(flat).not.toContain("Dark survey");
    expect(flat).not.toContain("Survey design");
    expect(flat).not.toContain("Forced paywall");
    expect(flat).not.toContain("Paywall style");
    expect(flat).not.toContain("white_prev");

    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        submissionId: 123,
        sessionId: "550e8400-e29b-41d4-a716-446655440000",
        arms: { landing: "white_prev", survey: "dark", pricing: "A3", paywall: "treatment" },
      }),
      "Sending Slack survey notification"
    );
  });

  describe("a survey begun on an earlier day: handed to the 'Came back' reply", () => {
    const BEGUN_EARLIER = {
      ...SUBMISSION_ROW,
      start_date_time: "2026-08-22T18:00:00.000Z",
    };

    afterEach(() => {
      delete process.env.SLACK_BOT_TOKEN;
      delete process.env.SLACK_JOURNEY_CHANNEL_ID;
    });

    it("hands the finished survey to the reply, with the times and the masked address", async () => {
      process.env.SLACK_BOT_TOKEN = "xoxb-test";
      process.env.SLACK_JOURNEY_CHANNEL_ID = "C0TEST";
      mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 123, isExisting: false });
      routeJourneyAndSlack(BEGUN_EARLIER);
      // The bot's post answers with the message's id (chat.postMessage), so it is stored.
      mockFetchWithTimeout.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, ts: "1724500000.000100", channel: "C0TEST" }),
      });

      expect((await POST(makeRequest())).status).toBe(200);
      await vi.waitFor(() => expect(mockNoteReaderReturn).toHaveBeenCalledTimes(1));
      expect(mockNoteReaderReturn).toHaveBeenCalledWith({
        submissionId: 123,
        source: "draft",
        at: new Date("2026-08-24T10:12:00.000Z"),
        reader: {
          finishedAt: "2026-08-24T10:12:00.000Z",
          startedAt: "2026-08-22T18:00:00.000Z",
          internal: false,
          emailMasked: "a***@example.com",
        },
      });
    });

    it("without a bot too, after the webhook's message: AP counts the day back all the same", async () => {
      // Its own id: the webhook drops a repeat of the same text within a minute.
      mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 124, isExisting: false });
      routeJourneyAndSlack({ ...BEGUN_EARLIER, id: 124 });
      expect((await POST(makeRequest())).status).toBe(200);
      await vi.waitFor(() => expect(mockNoteReaderReturn).toHaveBeenCalledTimes(1));
      // The webhook's message went first; the reply finds no thread and only keeps the day.
      expect(
        mockFetchWithTimeout.mock.calls.some((c) =>
          String(c[0]).startsWith("https://hooks.slack.test/")
        )
      ).toBe(true);
      expect(mockNoteReaderReturn.mock.calls[0]![0]).toMatchObject({
        submissionId: 124,
        source: "draft",
      });
    });
  });

  it("still notifies with a plain fallback when the journey cannot be read", async () => {
    // A slow replica must not cost us the notification entirely.
    mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 123, isExisting: false });
    routeJourneyAndSlack(null);

    const res = await POST(makeRequest());
    expect(res.status).toBe(200);

    const slackCall = await vi.waitFor(() => {
      const call = mockFetchWithTimeout.mock.calls.find((c) =>
        String(c[0]).startsWith("https://hooks.slack.test/")
      );
      expect(call).toBeDefined();
      return call!;
    });
    const payload = JSON.parse((slackCall[1] as { body: string }).body) as { text: string };
    expect(payload.text).toContain("Survey completed #123");
    expect(payload.text).toContain("`a***@example.com`");
  });

  it("says how many of the survey's questions were answered in the fallback line too", async () => {
    // One optional ask skipped: "61 of 62 questions", the same wording as the journey text.
    mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 124, isExisting: false });
    routeJourneyAndSlack(null);
    const answered = SURVEY_TOTAL_QUESTIONS - 1;
    const answers = Object.fromEntries(
      Array.from({ length: answered }, (_, i) => [`q${i + 1}`, "yes"])
    );

    const res = await POST(makeRequest({ ...validBody(), answers }));
    expect(res.status).toBe(200);

    const slackCall = await vi.waitFor(() => {
      const call = mockFetchWithTimeout.mock.calls.find((c) =>
        String(c[0]).startsWith("https://hooks.slack.test/")
      );
      expect(call).toBeDefined();
      return call!;
    });
    const payload = JSON.parse((slackCall[1] as { body: string }).body) as { text: string };
    expect(payload.text).toContain("Survey completed #124");
    expect(payload.text).toContain(`${answered} of ${SURVEY_TOTAL_QUESTIONS} questions`);
  });

  it("counts a Survey 2.0 run out of its own 61 questions in the fallback line", async () => {
    mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 125, isExisting: false });
    routeJourneyAndSlack(null);
    // As the client submits it: the areas of 16016 dropped, the details page as its answers; the
    // two optional asks skipped. A number answers every question, as a scale one must.
    const skipped = new Set([SURVEY_2_AREAS_QID, SURVEY_2_DETAILS_QID, "16019", "16020"]);
    const answers = {
      ...Object.fromEntries(
        SURVEY_2_ORDER.filter((qId) => !isHidden(qId) && !skipped.has(qId)).map((qId) => [qId, 4])
      ),
      "00000": "alice@example.com",
      "00001": "Alice",
      // Today's details page asks the country: a 2.0 run without one is the A/B test's (below).
      "15001": "Germany",
    };

    const res = await POST(makeRequest({ ...validBody(), answers }));
    expect(res.status).toBe(200);

    const slackCall = await vi.waitFor(() => {
      const call = mockFetchWithTimeout.mock.calls.find((c) =>
        String(c[0]).startsWith("https://hooks.slack.test/")
      );
      expect(call).toBeDefined();
      return call!;
    });
    const payload = JSON.parse((slackCall[1] as { body: string }).body) as { text: string };
    expect(payload.text).toContain("Survey completed #125");
    expect(payload.text).toContain("59 of 61 questions");
  });

  it("counts a run of version A of the last questions out of its 63 screens", async () => {
    mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 126, isExisting: false });
    routeJourneyAndSlack(null);
    // As the client submits it: the areas of 16016 dropped, the details page as its answers; the
    // two optional asks skipped. A number answers every question, as a scale one must.
    const skipped = new Set([SURVEY_2_AREAS_QID, SURVEY_2_DETAILS_QID, "16019", "16020"]);
    const answers = {
      ...Object.fromEntries(
        SURVEY_2_ORDER.filter((qId) => !isHidden(qId) && !skipped.has(qId)).map((qId) => [qId, 4])
      ),
      "00000": "alice@example.com",
      "00001": "Alice",
      // Version A asks the email, the newsletter and the name, and no country.
      "16015": "No, I am not interested in this growth opportunity.",
    };

    // The run names its version, as its draft recorded it: its answers can't show it.
    const res = await POST(makeRequest({ ...validBody(), answers, detailsArm: "a" }));
    expect(res.status).toBe(200);

    const slackCall = await vi.waitFor(() => {
      const call = mockFetchWithTimeout.mock.calls.find((c) =>
        String(c[0]).startsWith("https://hooks.slack.test/")
      );
      expect(call).toBeDefined();
      return call!;
    });
    const payload = JSON.parse((slackCall[1] as { body: string }).body) as { text: string };
    expect(payload.text).toContain("Survey completed #126");
    expect(payload.text).toContain("61 of 63 questions");
  });

  it("skips Slack for an existing submission and logs the skip", async () => {
    mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 456, isExisting: true });

    const res = await POST(makeRequest());
    expect(res.status).toBe(200);

    expect(mockAfter).toHaveBeenCalledTimes(3);
    expect(mockEnsurePersonalReportForSubmission).toHaveBeenCalledWith({
      reportToken: null,
      submissionId: 456,
    });
    expect(mockFetchWithTimeout).not.toHaveBeenCalled();
    expect(mockLogger.info).toHaveBeenCalledWith(
      {
        submissionId: 456,
        sessionId: "550e8400-e29b-41d4-a716-446655440000",
        isExisting: true,
      },
      "Skipping survey Slack notification for existing submission"
    );
  });

  /**
   * LoveIQ Sync, 26 Nov 2026: Marcus on Survey 2.0's free expert talk, "Just push it into a
   * Slack channel. Mark and I then decide." A Yes on 17004 with a number goes to #expert-talks,
   * after the response; nothing else does.
   */
  describe("a free expert talk request (Survey 2.0's 17004)", () => {
    const YES = "Yes, I'd like a free talk with an expert";

    function expertBody(expert: Record<string, unknown>) {
      return { ...validBody(), answers: { ...validBody().answers, "15001": "Germany", ...expert } };
    }

    it("hands a Yes and its number to #expert-talks in a job of its own", async () => {
      mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 123, isExisting: false });
      routeJourneyAndSlack(SUBMISSION_ROW);
      mockPostExpertTalk.mockResolvedValue(true);

      const res = await POST(
        makeRequest(expertBody({ "17004": YES, "17004_other": "+49 151 2345678" }))
      );
      expect(res.status).toBe(200);

      // The three jobs every survey has, plus this one.
      expect(mockAfter).toHaveBeenCalledTimes(4);
      await vi.waitFor(() => expect(mockPostExpertTalk).toHaveBeenCalledTimes(1));
      expect(mockPostExpertTalk).toHaveBeenCalledWith({
        submissionId: 123,
        firstName: "Alice",
        email: "alice@example.com",
        phone: "+49 151 2345678",
        country: "Germany",
      });
    });

    it("asks nothing of a Maybe later or a No", async () => {
      mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 125, isExisting: false });
      routeJourneyAndSlack({ ...SUBMISSION_ROW, id: 125 });

      const res = await POST(makeRequest(expertBody({ "17004": "No, thanks" })));
      expect(res.status).toBe(200);

      expect(mockAfter).toHaveBeenCalledTimes(3);
      expect(mockPostExpertTalk).not.toHaveBeenCalled();
    });

    it("does not post a submission twice when the browser sends it again", async () => {
      mockSubmitSurveyOnce.mockResolvedValue({ submissionId: 456, isExisting: true });

      const res = await POST(
        makeRequest(expertBody({ "17004": YES, "17004_other": "+49 151 2345678" }))
      );
      expect(res.status).toBe(200);

      expect(mockAfter).toHaveBeenCalledTimes(3);
      expect(mockPostExpertTalk).not.toHaveBeenCalled();
    });
  });
});
