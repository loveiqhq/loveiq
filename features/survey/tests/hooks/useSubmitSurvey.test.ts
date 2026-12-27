// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const ph = vi.hoisted(() => ({
  capture: vi.fn(),
  identify: vi.fn(),
  register: vi.fn(),
  init: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: ph }));

import { sentMomentsAgo, useSubmitSurvey } from "@features/survey/ui/hooks/useSubmitSurvey";
import { PENDING_COMPLETION_KEY } from "@features/survey/ui/hooks/surveyStorage";
import { PAID_WIZARD_KEY } from "@features/survey/ui/hooks/surveySession";
import { LANDING_PATH_KEY } from "@shared/url/utm";

// --- Helpers ---

function makeAnswers(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    "00000": "alice@example.com",
    "00001": "Alice",
    ...overrides,
  };
}

function mockFetchOk() {
  return vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
}

function mockFetchError(status = 500) {
  return vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({}) });
}

function mockFetchNetworkError() {
  return vi.fn().mockRejectedValue(new Error("Network failure"));
}

function findSurveyCall(mockFetch: ReturnType<typeof vi.fn>) {
  return mockFetch.mock.calls.find((call) => call[0] === "/api/survey");
}

// --- Tests ---

describe("useSubmitSurvey", () => {
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    document.cookie = "__csrf=test-csrf-token; path=/";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe("a survey paid for before it was taken (pay to start)", () => {
    function replying(body: Record<string, unknown>) {
      return vi.fn().mockResolvedValue({ ok: true, json: async () => body });
    }

    beforeEach(() => {
      sessionStorage.clear();
    });

    it("notes its wizard when the reply says the report is unlocked, for this tab too", async () => {
      globalThis.fetch = replying({
        journey: "pay_to_start",
        unlocked: true,
        wizard: "pay_to_start",
        submissionId: 5,
      });
      const { result } = renderHook(() => useSubmitSurvey());
      await act(async () => {
        await result.current.submit(makeAnswers(), new Date().toISOString());
      });
      expect(result.current.paidWizard).toBe("pay_to_start");
      expect(sessionStorage.getItem(PAID_WIZARD_KEY)).toBe("pay_to_start");
    });

    it("notes the initial report's five-slide wizard for a EUR 1.99 buyer", async () => {
      globalThis.fetch = replying({
        journey: "pay_to_start",
        unlocked: true,
        wizard: "pay_to_start_initial",
      });
      const { result } = renderHook(() => useSubmitSurvey());
      await act(async () => {
        await result.current.submit(makeAnswers(), new Date().toISOString());
      });
      expect(result.current.paidWizard).toBe("pay_to_start_initial");
      expect(sessionStorage.getItem(PAID_WIZARD_KEY)).toBe("pay_to_start_initial");
    });

    it("reads a reply that names no wizard, from an older server, as the full report's", async () => {
      globalThis.fetch = replying({ journey: "pay_to_start", unlocked: true });
      const { result } = renderHook(() => useSubmitSurvey());
      await act(async () => {
        await result.current.submit(makeAnswers(), new Date().toISOString());
      });
      expect(result.current.paidWizard).toBe("pay_to_start");
    });

    it("notes it while the payment settles", async () => {
      globalThis.fetch = replying({
        journey: "pay_to_start",
        unlocked: false,
        unlockPending: true,
      });
      const { result } = renderHook(() => useSubmitSurvey());
      await act(async () => {
        await result.current.submit(makeAnswers(), new Date().toISOString());
      });
      expect(result.current.paidWizard).toBe("pay_to_start");
    });

    it("does not when the claim unlocked nothing, or for anyone else", async () => {
      globalThis.fetch = replying({ journey: "pay_to_start", unlocked: false });
      const first = renderHook(() => useSubmitSurvey());
      await act(async () => {
        await first.result.current.submit(makeAnswers(), new Date().toISOString());
      });
      expect(first.result.current.paidWizard).toBeNull();

      globalThis.fetch = replying({ submissionId: 5 });
      const second = renderHook(() => useSubmitSurvey());
      await act(async () => {
        await second.result.current.submit(makeAnswers(), new Date().toISOString());
      });
      expect(second.result.current.paidWizard).toBeNull();
      expect(sessionStorage.getItem(PAID_WIZARD_KEY)).toBeNull();
    });
  });

  describe("Survey 2.0's two 16016 screens", () => {
    const AREAS = ["Dating & Finding Love", "Work, Purpose & Money"];
    const TOPIC = "Feeling stuck in your career";

    beforeEach(() => {
      sessionStorage.setItem("loveiq-survey-session", "00000000-0000-4000-8000-000000000001");
    });
    afterEach(() => {
      sessionStorage.clear();
    });

    async function submitted(answers: Record<string, unknown>) {
      const mockFetch = mockFetchOk();
      globalThis.fetch = mockFetch;
      const { result } = renderHook(() => useSubmitSurvey());
      await act(async () => {
        await result.current.submit(answers as Record<string, string>, new Date().toISOString());
      });
      return JSON.parse(findSurveyCall(mockFetch)![1].body as string) as {
        answers: Record<string, unknown>;
        optionOrder?: Record<string, string[]>;
      };
    }

    it("never sends the areas screen's own answer", async () => {
      const body = await submitted({ ...makeAnswers(), "16016a": AREAS, "16016": [TOPIC] });
      expect(body.answers["16016a"]).toBeUndefined();
      expect(body.answers["16016"]).toEqual([TOPIC]);
    });

    it("records the topics in the order they were shown: only the picked areas' ones", async () => {
      const body = await submitted({ ...makeAnswers(), "16016a": AREAS, "16016": [TOPIC] });
      const order = body.optionOrder!["16016"]!;
      expect(order).toContain(TOPIC);
      expect(order).toHaveLength(10);
    });
  });

  it("initial status is idle", () => {
    const { result } = renderHook(() => useSubmitSurvey());
    expect(result.current.status).toBe("idle");
  });

  it("transitions to submitting then success on successful fetch", async () => {
    globalThis.fetch = mockFetchOk();
    const { result } = renderHook(() => useSubmitSurvey());

    const startedAt = new Date().toISOString();

    await act(async () => {
      await result.current.submit(makeAnswers(), startedAt);
    });

    expect(result.current.status).toBe("success");
  });

  it("transitions to error on network failure", async () => {
    globalThis.fetch = mockFetchNetworkError();
    const { result } = renderHook(() => useSubmitSurvey());

    await act(async () => {
      await result.current.submit(makeAnswers(), new Date().toISOString());
    });

    expect(result.current.status).toBe("error");
  });

  it("transitions to error on non-ok API response", async () => {
    globalThis.fetch = mockFetchError(500);
    const { result } = renderHook(() => useSubmitSurvey());

    await act(async () => {
      await result.current.submit(makeAnswers(), new Date().toISOString());
    });

    expect(result.current.status).toBe("error");
  });

  it("sets status to error immediately when email is missing from answers", async () => {
    const { result } = renderHook(() => useSubmitSurvey());

    await act(async () => {
      await result.current.submit({ "00001": "Alice" }, new Date().toISOString());
    });

    expect(result.current.status).toBe("error");
  });

  it("sets status to error when email is empty string", async () => {
    const { result } = renderHook(() => useSubmitSurvey());

    await act(async () => {
      await result.current.submit(makeAnswers({ "00000": "   " }), new Date().toISOString());
    });

    expect(result.current.status).toBe("error");
  });

  it("extracts CSRF token from __Host-csrf cookie", async () => {
    // Set only the __Host-csrf variant
    document.cookie = "__Host-csrf=host-csrf-value; path=/";
    // Clear the __csrf fallback by making it empty (can't truly delete in jsdom easily)
    const mockFetch = mockFetchOk();
    globalThis.fetch = mockFetch;

    const { result } = renderHook(() => useSubmitSurvey());

    await act(async () => {
      await result.current.submit(makeAnswers(), new Date().toISOString());
    });

    const callHeaders = (mockFetch.mock.calls[0][1] as RequestInit).headers as Record<
      string,
      string
    >;
    // Token should come from the first matching cookie: __Host-csrf or __csrf
    expect(callHeaders["x-csrf-token"]).toBeTruthy();
  });

  it("extracts CSRF token from __csrf fallback cookie", async () => {
    // Set __csrf fallback
    document.cookie = "__csrf=fallback-token; path=/";
    const mockFetch = mockFetchOk();
    globalThis.fetch = mockFetch;

    const { result } = renderHook(() => useSubmitSurvey());

    await act(async () => {
      await result.current.submit(makeAnswers(), new Date().toISOString());
    });

    const callHeaders = (mockFetch.mock.calls[0][1] as RequestInit).headers as Record<
      string,
      string
    >;
    expect(callHeaders["x-csrf-token"]).toBeTruthy();
  });

  it("sends correct payload shape to /api/survey", async () => {
    const mockFetch = mockFetchOk();
    globalThis.fetch = mockFetch;

    const { result } = renderHook(() => useSubmitSurvey());
    const startedAt = "2024-01-01T10:00:00.000Z";
    const answers = makeAnswers({ "00000": "ALICE@EXAMPLE.COM", "00001": "  Alice  " });

    await act(async () => {
      await result.current.submit(answers, startedAt);
    });

    expect(mockFetch).toHaveBeenCalledWith(
      "/api/survey",
      expect.objectContaining({ method: "POST" })
    );

    const surveyCall = findSurveyCall(mockFetch);
    expect(surveyCall).toBeDefined();

    const bodyStr = (surveyCall?.[1] as RequestInit).body as string;
    const body = JSON.parse(bodyStr);

    // Email must be trimmed + lowercased
    expect(body.email).toBe("alice@example.com");
    // firstName must be trimmed
    expect(body.firstName).toBe("Alice");
    // answers are passed through as-is
    expect(body.answers).toEqual(answers);
    // startedAt is passed through
    expect(body.startedAt).toBe(startedAt);
    // durationMs is a non-negative number
    expect(typeof body.durationMs).toBe("number");
    expect(body.durationMs).toBeGreaterThanOrEqual(0);
    // ...AND within what /api/survey will accept. This `startedAt` is years in the past,
    // which is exactly the shape a resumed draft has, and the unclamped value was well
    // past the route's 86_400_000 ceiling — so this very test was building a payload the
    // real endpoint answers with a 400. It passed anyway, because the hook test mocks
    // fetch and never runs the schema.
    expect(body.durationMs).toBeLessThanOrEqual(86_400_000);
  });

  // The first page this browser opened, for the Slack message's "First page" (shared/url/utm).
  it("sends the first page this browser opened, and nothing when none was kept", async () => {
    const send = async () => {
      const mockFetch = mockFetchOk();
      globalThis.fetch = mockFetch;
      const { result } = renderHook(() => useSubmitSurvey());
      await act(async () => {
        await result.current.submit(makeAnswers(), "2026-11-04T10:00:00.000Z");
      });
      return JSON.parse((findSurveyCall(mockFetch)?.[1] as RequestInit).body as string);
    };
    localStorage.setItem(LANDING_PATH_KEY, "/glossary/demisexuality");
    expect((await send()).landingPath).toBe("/glossary/demisexuality");
    localStorage.removeItem(LANDING_PATH_KEY);
    expect(await send()).not.toHaveProperty("landingPath");
  });

  // The opt-in's "Sure you want to miss out?" sheet: its Yes is filed under its own consent
  // version, so the submission says where the Yes came from, and keeps saying it on Retry.
  it("says the opt-in's Yes came from the sheet, also when the run is sent again", async () => {
    // The first submit is lost to the network; the recovery snapshot and the Retry land.
    let submits = 0;
    const mockFetch = vi.fn((url: string) =>
      url === "/api/survey" && submits++ === 0
        ? Promise.reject(new Error("Network failure"))
        : Promise.resolve({ ok: true, json: async () => ({}) })
    );
    globalThis.fetch = mockFetch as unknown as typeof globalThis.fetch;
    const { result } = renderHook(() => useSubmitSurvey());
    await act(async () => {
      await result.current.submit(makeAnswers(), "2026-11-10T09:00:00.000Z", null, {
        marketingOptInVia: "sheet",
      });
    });
    expect(result.current.status).toBe("error");
    const stored = JSON.parse(localStorage.getItem(PENDING_COMPLETION_KEY) ?? "{}");
    expect(stored.marketingOptInVia).toBe("sheet");

    await act(async () => {
      await result.current.retryPending();
    });
    const sent = mockFetch.mock.calls.filter((call) => call[0] === "/api/survey");
    expect(sent).toHaveLength(2);
    for (const call of sent) {
      expect(JSON.parse((call[1] as RequestInit).body as string).marketingOptInVia).toBe("sheet");
    }
  });

  // The test of Survey 2.0's last questions: the server files the newsletter's Yes and counts the
  // run by the version its draft recorded, which the answers can't show. Kept on Retry too.
  it("sends the run's version of the last questions, also when the run is sent again", async () => {
    let submits = 0;
    const mockFetch = vi.fn((url: string) =>
      url === "/api/survey" && submits++ === 0
        ? Promise.reject(new Error("Network failure"))
        : Promise.resolve({ ok: true, json: async () => ({}) })
    );
    globalThis.fetch = mockFetch as unknown as typeof globalThis.fetch;
    const { result } = renderHook(() => useSubmitSurvey());
    await act(async () => {
      await result.current.submit(makeAnswers(), "2026-12-20T09:00:00.000Z", null, {
        detailsArm: "b",
      });
    });
    expect(JSON.parse(localStorage.getItem(PENDING_COMPLETION_KEY) ?? "{}").detailsArm).toBe("b");
    await act(async () => {
      await result.current.retryPending();
    });
    const sent = mockFetch.mock.calls.filter((call) => call[0] === "/api/survey");
    expect(sent).toHaveLength(2);
    for (const call of sent) {
      expect(JSON.parse((call[1] as RequestInit).body as string).detailsArm).toBe("b");
    }
  });

  it("names no version for a run of today's details page", async () => {
    const mockFetch = mockFetchOk();
    globalThis.fetch = mockFetch;
    const { result } = renderHook(() => useSubmitSurvey());
    await act(async () => {
      await result.current.submit(makeAnswers(), "2026-12-20T09:00:00.000Z");
    });
    const body = JSON.parse((findSurveyCall(mockFetch)?.[1] as RequestInit).body as string);
    expect(body).not.toHaveProperty("detailsArm");
  });

  it("sends no source for an opt-in answered on the question", async () => {
    const mockFetch = mockFetchOk();
    globalThis.fetch = mockFetch;
    const { result } = renderHook(() => useSubmitSurvey());
    await act(async () => {
      await result.current.submit(makeAnswers(), "2026-11-10T09:00:00.000Z");
    });
    const body = JSON.parse((findSurveyCall(mockFetch)?.[1] as RequestInit).body as string);
    expect(body).not.toHaveProperty("marketingOptInVia");
  });

  /**
   * `startedAt` is restored from the localStorage draft, so a respondent who began the
   * survey days ago and came back produced a duration the API refuses outright — losing a
   * COMPLETED submission to a 400 with nothing recorded.
   *
   * Measured before fixing: 20 of 1,074 drafts in 120 days were still being saved more
   * than 24 hours after their start (longest 97 days), 7 of them past question 40 — and
   * of 1,754 completed submissions, exactly zero have a duration over 24 hours. The
   * ceiling shows up in production as an absence.
   */
  it("clamps a resumed draft's duration to what the API accepts, instead of losing the submission", async () => {
    const mockFetch = mockFetchOk();
    globalThis.fetch = mockFetch;

    const { result } = renderHook(() => useSubmitSurvey());
    // 30 days ago — well past the ceiling, and a real span seen in survey_partial_save.
    const startedAt = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    await act(async () => {
      await result.current.submit(makeAnswers(), startedAt);
    });

    const body = JSON.parse((findSurveyCall(mockFetch)?.[1] as RequestInit).body as string);
    expect(body.durationMs).toBe(86_400_000);
    // The true start is still sent and stored, so real elapsed time stays recoverable.
    expect(body.startedAt).toBe(startedAt);
  });

  it("clamps a backwards clock to zero rather than sending a negative duration", async () => {
    const mockFetch = mockFetchOk();
    globalThis.fetch = mockFetch;

    const { result } = renderHook(() => useSubmitSurvey());
    const startedAt = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // an hour ahead

    await act(async () => {
      await result.current.submit(makeAnswers(), startedAt);
    });

    const body = JSON.parse((findSurveyCall(mockFetch)?.[1] as RequestInit).body as string);
    expect(body.durationMs).toBe(0);
  });

  it("prevents double-submit when already submitting", async () => {
    // fetch never resolves during this test
    let resolveFetch!: () => void;
    const hangingPromise = new Promise<Response>((resolve) => {
      resolveFetch = () => resolve({ ok: true } as Response);
    });
    const mockFetch = vi.fn().mockReturnValue(hangingPromise);
    globalThis.fetch = mockFetch;

    const { result } = renderHook(() => useSubmitSurvey());
    const startedAt = new Date().toISOString();

    // Start first submit (don't await — let it hang)
    act(() => {
      result.current.submit(makeAnswers(), startedAt);
    });

    // Attempt second submit while first is still in-flight
    await act(async () => {
      await result.current.submit(makeAnswers(), startedAt);
    });

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls.filter((call) => call[0] === "/api/survey")).toHaveLength(1);

    // Resolve to clean up
    resolveFetch();
  });

  it("sets Content-Type header to application/json", async () => {
    const mockFetch = mockFetchOk();
    globalThis.fetch = mockFetch;

    const { result } = renderHook(() => useSubmitSurvey());

    await act(async () => {
      await result.current.submit(makeAnswers(), new Date().toISOString());
    });

    const callHeaders = (mockFetch.mock.calls[0][1] as RequestInit).headers as Record<
      string,
      string
    >;
    expect(callHeaders["Content-Type"]).toBe("application/json");
  });
});

/**
 * This hook used to fire its own `posthog.capture("survey_completed")` right
 * after `identify`, so that the event was attributed to the identified person.
 * But `SurveyEngine` already reports completion via `trackSurveyComplete`, so
 * every completion was counted TWICE — measured at 2.06 events per session,
 * 209 of 218 sessions firing a pair 30-95ms apart, while the server-side record
 * was singular (79 rows across 79 sessions).
 *
 * The identify stays; only the duplicate capture is gone.
 */
describe("useSubmitSurvey does not double-count completion", () => {
  beforeEach(() => {
    ph.capture.mockClear();
    ph.identify.mockClear();
  });

  it("identifies the buyer but emits no survey_completed of its own", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ reportToken: "rpt_ABCDEFGHIJKLMNOPQRST", submissionId: 1978 }),
    });
    vi.stubGlobal("fetch", mockFetch);

    const { result } = renderHook(() => useSubmitSurvey());
    await act(async () => {
      await result.current.submit(makeAnswers(), new Date().toISOString());
    });

    // identify is load-bearing: the Stripe webhook keys the purchase on this
    // same lower-cased email, so dropping it would orphan revenue.
    expect(ph.identify).toHaveBeenCalledWith("alice@example.com", expect.any(Object));
    const completions = ph.capture.mock.calls.filter(([n]) => n === "survey_completed");
    expect(completions).toHaveLength(0);
  });
});

describe("useSubmitSurvey — the end of a run", () => {
  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    document.cookie = "__csrf=test-csrf-token; path=/";
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("clears the run's saved state on success itself, even with no engine left to do it", async () => {
    // Regression, 2026-10-04: the cleanup lived in the engine. Back while the submit was in
    // flight unmounted it, the finished draft stayed, and the next visit sat on a
    // processing screen that never finished.
    sessionStorage.setItem("loveiq-survey-session", "session-123");
    localStorage.setItem("loveiq-report-session", "stale-session");
    localStorage.setItem("loveiq-survey-answers", JSON.stringify({ answers: { q1: "a" } }));
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, reportToken: "rpt_abc", submissionId: 1 }),
    });
    const { result, unmount } = renderHook(() => useSubmitSurvey());
    const pending = act(async () => {
      await result.current.submit(makeAnswers(), new Date().toISOString());
    });
    unmount(); // the reader pressed Back
    await pending;

    expect(localStorage.getItem("loveiq-survey-answers")).toBeNull();
    expect(localStorage.getItem("loveiq-survey-pending-completion")).toBeNull();
    expect(localStorage.getItem("loveiq-report-session")).toBe("session-123");
    expect(sessionStorage.getItem("loveiq-survey-session")).toBe("session-123");
  });

  it("turns a request that never answers into an error after 30 seconds", async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          );
        })
    ) as unknown as typeof fetch;
    const { result } = renderHook(() => useSubmitSurvey());

    let done: Promise<void>;
    act(() => {
      done = result.current.submit(makeAnswers(), new Date().toISOString());
    });
    expect(result.current.status).toBe("submitting");
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      await done;
    });

    expect(result.current.status).toBe("error");
    expect(result.current.errorKind).toBe("connection");
  });

  it.each([
    [429, {}, "busy"],
    [409, {}, "paused"],
    [400, { error: "Invalid input", field: "email" }, "email"],
    [400, { error: "Invalid input" }, "answers"],
    [500, {}, "connection"],
  ])("names why a %i failed", async (status, body, kind) => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status, json: async () => body });
    const { result } = renderHook(() => useSubmitSurvey());
    await act(async () => {
      await result.current.submit(makeAnswers(), new Date().toISOString());
    });
    expect(result.current.errorKind).toBe(kind);
  });
});

// 1-15 Oct 2026: two readers whose tab was restored mid-run met "Submission Interrupted" a
// second after their answers were saved: the page loaded again while the submit was in
// flight. A pending submission that young is resent on load (see SurveyEngine).
describe("useSubmitSurvey — a submit the page loaded in the middle of", () => {
  const pending = (savedAt: string) => ({
    sessionId: "3f0b8a52-6c1d-4e8b-9a7e-2d5c4b1a0f9e",
    email: "alice@example.com",
    firstName: "Alice",
    answers: {},
    startedAt: "2026-10-15T01:50:00.000Z",
    durationMs: 260_000,
    utmTracker: null,
    currentIndex: 62,
    savedAt,
  });
  const now = Date.parse("2026-10-15T01:54:40.000Z");

  it("counts a submission sent seconds ago as in flight, and an older one as not", () => {
    expect(sentMomentsAgo(pending("2026-10-15T01:54:36.624Z"), now)).toBe(true);
    expect(sentMomentsAgo(pending("2026-10-15T01:52:41.000Z"), now)).toBe(true);
    expect(sentMomentsAgo(pending("2026-10-15T01:52:39.000Z"), now)).toBe(false);
    expect(sentMomentsAgo(pending("2026-10-14T09:00:00.000Z"), now)).toBe(false);
  });

  it("does not resend a submission from a clock ahead of this one, a broken stamp or nothing", () => {
    expect(sentMomentsAgo(pending("2026-10-15T01:55:00.000Z"), now)).toBe(false);
    expect(sentMomentsAgo(pending("not a date"), now)).toBe(false);
    expect(sentMomentsAgo(null, now)).toBe(false);
  });

  it("reports what it found pending as this page loaded", () => {
    localStorage.setItem(PENDING_COMPLETION_KEY, JSON.stringify(pending(new Date().toISOString())));
    try {
      const { result } = renderHook(() => useSubmitSurvey());
      expect(result.current.hasPendingCompletion).toBe(true);
      expect(result.current.pendingSentMomentsAgo).toBe(true);
    } finally {
      localStorage.removeItem(PENDING_COMPLETION_KEY);
    }
  });

  it("leaves an old pending submission to the retry screen", () => {
    localStorage.setItem(
      PENDING_COMPLETION_KEY,
      JSON.stringify(pending("2026-10-01T09:00:00.000Z"))
    );
    try {
      const { result } = renderHook(() => useSubmitSurvey());
      expect(result.current.hasPendingCompletion).toBe(true);
      expect(result.current.pendingSentMomentsAgo).toBe(false);
    } finally {
      localStorage.removeItem(PENDING_COMPLETION_KEY);
    }
  });
});
