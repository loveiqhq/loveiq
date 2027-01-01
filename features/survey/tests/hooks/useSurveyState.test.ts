// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

import {
  forgetCompletedReport,
  rememberCompletedReport,
} from "@features/survey/ui/hooks/surveySession";
import { clearPersistedSurveyState } from "@features/survey/ui/hooks/surveyStorage";
import { previewReplacesRun, useSurveyState } from "@features/survey/ui/hooks/useSurveyState";
import { QUESTION_ORDER_TEST_END, questionOrderArmAt } from "@shared/experiments/questionOrderArm";
import {
  assignDetailsQuestionsArm,
  type DetailsQuestionsVisit,
} from "@shared/experiments/detailsQuestionsArm";
import { assignMicroRewardsArm, type MicroRewardsVisit } from "@shared/experiments/microRewardsArm";

// --- localStorage helpers ---

function mockLocalStorage() {
  const store: Record<string, string> = {};
  return {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value;
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key];
    }),
    clear: vi.fn(() => {
      Object.keys(store).forEach((k) => delete store[k]);
    }),
    store,
  };
}

const STORAGE_KEY = "loveiq-survey-answers";
const INDEX_KEY = "loveiq-survey-index";

// --- Tests ---

describe("useSurveyState", () => {
  let ls: ReturnType<typeof mockLocalStorage>;

  beforeEach(() => {
    ls = mockLocalStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: ls,
      writable: true,
      configurable: true,
    });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("initial state has empty answers and currentIndex 0", () => {
    const { result } = renderHook(() => useSurveyState());

    expect(result.current.answers).toEqual({});
    expect(result.current.currentIndex).toBe(0);
  });

  it("startedAt is a valid ISO string on init", () => {
    const { result } = renderHook(() => useSurveyState());
    expect(() => new Date(result.current.startedAt)).not.toThrow();
    expect(result.current.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("setAnswer stores answer and persists to localStorage", () => {
    const { result } = renderHook(() => useSurveyState());

    act(() => {
      result.current.setAnswer("q1", "yes");
    });

    expect(result.current.answers["q1"]).toBe("yes");
    expect(ls.setItem).toHaveBeenCalledWith(STORAGE_KEY, expect.stringContaining('"q1"'));
  });

  it("getAnswer returns stored value", () => {
    const { result } = renderHook(() => useSurveyState());

    act(() => {
      result.current.setAnswer("q2", 42);
    });

    expect(result.current.getAnswer("q2")).toBe(42);
  });

  it("getAnswer returns null for non-existent key", () => {
    const { result } = renderHook(() => useSurveyState());
    expect(result.current.getAnswer("nonexistent")).toBeNull();
  });

  it("clearState resets to empty and removes localStorage entries", () => {
    const { result } = renderHook(() => useSurveyState());

    act(() => {
      result.current.setAnswer("q1", "yes");
      result.current.setCurrentIndex(2);
    });

    act(() => {
      result.current.clearState();
    });

    expect(result.current.answers).toEqual({});
    expect(result.current.currentIndex).toBe(0);
    expect(ls.removeItem).toHaveBeenCalledWith(STORAGE_KEY);
    expect(ls.removeItem).toHaveBeenCalledWith(INDEX_KEY);
  });

  it("setCurrentIndex updates currentIndex and persists to localStorage", () => {
    const { result } = renderHook(() => useSurveyState());

    act(() => {
      result.current.setCurrentIndex(5);
    });

    expect(result.current.currentIndex).toBe(5);
    expect(ls.setItem).toHaveBeenCalledWith(
      STORAGE_KEY,
      expect.stringContaining('"currentIndex":5')
    );
  });

  it("never brings back a finished run's draft, and saves the next run's", () => {
    // The last save and the answer to the submission race: answered first, it clears the draft and
    // the save put it back, so a reload opened the run again instead of "already finished".
    const { result } = renderHook(() => useSurveyState());
    act(() => result.current.setAnswer("00001", "Ada"));
    rememberCompletedReport("rpt_1");
    clearPersistedSurveyState({ clearPendingCompletion: true, clearSurveySession: false });
    act(() => result.current.setCurrentIndex(63));
    expect(ls.getItem(STORAGE_KEY)).toBeNull();

    forgetCompletedReport();
    const next = renderHook(() => useSurveyState());
    act(() => next.result.current.setAnswer("00001", "Grace"));
    expect(JSON.parse(ls.getItem(STORAGE_KEY)!).answers).toEqual({ "00001": "Grace" });
  });

  it("loads persisted answers and index from localStorage on init", () => {
    const persisted = {
      answers: { q1: "hello", q2: "world" },
      currentIndex: 3,
      startedAt: "2024-01-01T10:00:00.000Z",
    };
    ls.store[STORAGE_KEY] = JSON.stringify(persisted);

    const { result } = renderHook(() => useSurveyState());

    expect(result.current.answers).toEqual({ q1: "hello", q2: "world" });
    expect(result.current.currentIndex).toBe(3);
    expect(result.current.startedAt).toBe("2024-01-01T10:00:00.000Z");
  });

  it("handles corrupted localStorage data gracefully by returning defaults", () => {
    ls.store[STORAGE_KEY] = "not-valid-json{{{{";

    const { result } = renderHook(() => useSurveyState());

    expect(result.current.answers).toEqual({});
    expect(result.current.currentIndex).toBe(0);
  });

  it("handles missing answers field in persisted data gracefully", () => {
    ls.store[STORAGE_KEY] = JSON.stringify({ startedAt: "2024-01-01T00:00:00.000Z" });

    const { result } = renderHook(() => useSurveyState());

    expect(result.current.answers).toEqual({});
    expect(result.current.currentIndex).toBe(0);
  });

  it("setAnswer with array value stores correctly", () => {
    const { result } = renderHook(() => useSurveyState());

    act(() => {
      result.current.setAnswer("q3", ["opt1", "opt2"]);
    });

    expect(result.current.getAnswer("q3")).toEqual(["opt1", "opt2"]);
  });

  describe("C13 arm", () => {
    // Hashes to the variant (e2e/surveyArm.ts), so "control" below can only come from
    // the draft rule, never from the coin.
    const VARIANT_ID = "00000000-0000-4000-8000-000000000001";
    // Hashes to control (e2e/surveyArm.ts), so "variant" can only come from the test's end.
    const CONTROL_ID = "00000000-0000-4000-8000-000000000007";
    const lastPersisted = () => {
      const writes = ls.setItem.mock.calls.filter(([key]) => key === STORAGE_KEY);
      return JSON.parse(writes.at(-1)![1] as string) as Record<string, unknown>;
    };

    beforeEach(() => {
      sessionStorage.setItem("loveiq-survey-session", VARIANT_ID);
    });

    afterEach(() => {
      sessionStorage.clear();
    });

    it("keeps a draft saved before C13 in the control order, and records that", () => {
      ls.store[STORAGE_KEY] = JSON.stringify({
        answers: { "00001": "x" },
        currentIndex: 12,
        startedAt: "2026-10-01T10:00:00.000Z",
        prefilled: [],
      });
      const { result } = renderHook(() => useSurveyState());
      expect(result.current.orderArm).toBe("control");
      expect(lastPersisted().orderArm).toBe("control");
    });

    it("asks a fresh run Survey 2.0 when the page says the switch is on, and records that", () => {
      const { result } = renderHook(() => useSurveyState({ freshArm: "survey2" }));
      expect(result.current.orderArm).toBe("survey2");
      expect(lastPersisted().orderArm).toBe("survey2");
    });

    it("asks Survey 2.0 again after starting over while the switch is on", () => {
      ls.store[STORAGE_KEY] = JSON.stringify({
        answers: { "00001": "x" },
        currentIndex: 30,
        startedAt: "2026-11-22T10:00:00.000Z",
        prefilled: [],
        orderArm: "variant",
      });
      const { result } = renderHook(() => useSurveyState({ freshArm: "survey2" }));
      act(() => result.current.clearState());
      expect(result.current.orderArm).toBe("survey2");
    });

    it("keeps a classic draft in its order when the switch is on", () => {
      ls.store[STORAGE_KEY] = JSON.stringify({
        answers: { "00001": "x" },
        currentIndex: 30,
        startedAt: "2026-11-22T10:00:00.000Z",
        prefilled: [],
        orderArm: "variant",
      });
      const { result } = renderHook(() => useSurveyState({ freshArm: "survey2" }));
      expect(result.current.orderArm).toBe("variant");
      expect(result.current.currentIndex).toBe(30);
    });

    it("asks a fresh run the new order whatever its session drew, and records that", () => {
      // A session that drew control, so "variant" can only come from the test's end.
      sessionStorage.setItem("loveiq-survey-session", CONTROL_ID);
      const { result } = renderHook(() => useSurveyState());
      expect(result.current.orderArm).toBe("variant");
      expect(lastPersisted().orderArm).toBe("variant");
    });

    /**
     * What the server will stamp (questionOrderArmAt over the session id and the run's start)
     * must be the order the run is asked, or the stamp says one order and the reader saw the
     * other. The server reads the same session id and the `startedAt` this state submits.
     */
    const stampOf = (sessionId: string, startedAt: string) =>
      questionOrderArmAt(sessionId, Date.parse(startedAt));
    const BEFORE_END = new Date(Date.parse(QUESTION_ORDER_TEST_END) - 3 * 86_400_000).toISOString();

    it("begins a landing card's run, answered before the test ended, when the survey opens", () => {
      sessionStorage.setItem("loveiq-survey-session", CONTROL_ID);
      ls.store[STORAGE_KEY] = JSON.stringify({
        answers: { "01002": 3 },
        currentIndex: 0,
        startedAt: BEFORE_END,
        prefilled: ["01002"],
      });
      const { result } = renderHook(() => useSurveyState());
      expect(result.current.orderArm).toBe("variant");
      expect(Date.parse(result.current.startedAt)).toBeGreaterThanOrEqual(
        Date.parse(QUESTION_ORDER_TEST_END)
      );
      expect(stampOf(CONTROL_ID, result.current.startedAt)).toBe(result.current.orderArm);
      expect(lastPersisted().startedAt).toBe(result.current.startedAt);
      // The landing card's answer stays, and stays out of the flow.
      expect(result.current.answers).toEqual({ "01002": 3 });
      expect(result.current.prefilled).toEqual(["01002"]);
    });

    it("keeps the start of a run begun during the test, so its stamp is the arm it recorded", () => {
      sessionStorage.setItem("loveiq-survey-session", CONTROL_ID);
      ls.store[STORAGE_KEY] = JSON.stringify({
        answers: {},
        currentIndex: 0,
        startedAt: BEFORE_END,
        prefilled: [],
        orderArm: "control",
      });
      const { result } = renderHook(() => useSurveyState());
      expect(result.current.orderArm).toBe("control");
      expect(result.current.startedAt).toBe(BEFORE_END);
      expect(stampOf(CONTROL_ID, result.current.startedAt)).toBe(result.current.orderArm);
    });

    it("reopens a draft in the arm it recorded", () => {
      ls.store[STORAGE_KEY] = JSON.stringify({
        answers: { "00001": "x" },
        currentIndex: 12,
        startedAt: "2026-10-07T10:00:00.000Z",
        prefilled: [],
        orderArm: "variant",
      });
      const { result } = renderHook(() => useSurveyState());
      expect(result.current.orderArm).toBe("variant");
    });
  });

  /**
   * The test of Survey 2.0's last questions (shared/experiments/detailsQuestionsArm.ts): the page
   * answers "test" while its switch is on, or a preview's version, and a run keeps its version in
   * the draft beside its order, through reloads, resumes and a pending submit.
   */
  describe("the last questions' version", () => {
    const A_ID = "00000000-0000-4000-8000-000000000001"; // draws "a"
    const B_ID = "00000000-0000-4000-8000-000000000003"; // draws "b"
    const lastPersisted = () => {
      const writes = ls.setItem.mock.calls.filter(([key]) => key === STORAGE_KEY);
      return JSON.parse(writes.at(-1)![1] as string) as Record<string, unknown>;
    };
    const begun = (extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        answers: { "10003": 4 },
        currentIndex: 20,
        startedAt: "2026-12-17T10:00:00.000Z",
        prefilled: [],
        orderArm: "survey2",
        ...extra,
      });

    beforeEach(() => sessionStorage.setItem("loveiq-survey-session", A_ID));
    afterEach(() => sessionStorage.clear());

    it.each([
      [A_ID, "a"],
      [B_ID, "b"],
    ] as const)("draws a fresh run's version while the test runs (%s), and records it", (id, v) => {
      sessionStorage.setItem("loveiq-survey-session", id);
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", detailsVisit: "test" })
      );
      expect(result.current.detailsArm).toBe(v);
      expect(lastPersisted().detailsArm).toBe(v);
    });

    it("asks a fresh run today's page while the test is off", () => {
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", detailsVisit: null })
      );
      expect(result.current.detailsArm).toBeNull();
    });

    it("keeps a run's version through a reload, after the switch goes off too", () => {
      ls.store[STORAGE_KEY] = begun({ detailsArm: "b" });
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", detailsVisit: null })
      );
      expect(result.current.detailsArm).toBe("b");
      expect(result.current.currentIndex).toBe(20);
      expect(lastPersisted().detailsArm).toBe("b");
    });

    it("keeps today's page for a run begun before the test", () => {
      ls.store[STORAGE_KEY] = begun();
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", detailsVisit: "test" })
      );
      expect(result.current.detailsArm).toBeNull();
    });

    it("gives a classic run no version", () => {
      const { result } = renderHook(() => useSurveyState({ detailsVisit: "test" }));
      expect(result.current.orderArm).toBe("variant");
      expect(result.current.detailsArm).toBeNull();
    });

    it("asks a preview's version", () => {
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", detailsVisit: "b" })
      );
      expect(result.current.detailsArm).toBe("b");
    });

    it("draws again for the new run after starting over", () => {
      ls.store[STORAGE_KEY] = begun({ detailsArm: "a" });
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", detailsVisit: "test" })
      );
      act(() => result.current.clearState());
      const id = sessionStorage.getItem("loveiq-survey-session");
      expect(id).not.toBe(A_ID);
      expect(result.current.detailsArm).toBe(assignDetailsQuestionsArm(id));
    });

    it("keeps the version of a run whose submit is pending", () => {
      ls.store[STORAGE_KEY] = begun({ detailsArm: "b" });
      ls.store["loveiq-survey-pending-completion"] = JSON.stringify({
        sessionId: A_ID,
        email: "sam@example.com",
        startedAt: "2026-12-17T10:00:00.000Z",
        answers: { "00000": "sam@example.com" },
        currentIndex: 62,
      });
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", detailsVisit: "test" })
      );
      expect(result.current.detailsArm).toBe("b");
    });
  });
  /**
   * Mark's six micro-rewards (shared/experiments/microRewardsArm.ts): the page answers "test"
   * while their switch is on, or a preview's half, and a run keeps its half in the draft beside its
   * version of the last questions, through reloads, resumes and a pending submit, so the screens
   * it resumes on are the ones it was asked in.
   */
  describe("the micro-rewards half", () => {
    const ON_ID = "00000000-0000-4000-8000-000000000001"; // draws "on" (and version "a")
    const OFF_ID = "00000000-0000-4000-8000-000000000003"; // draws "off" (and version "b")
    const lastPersisted = () => {
      const writes = ls.setItem.mock.calls.filter(([key]) => key === STORAGE_KEY);
      return JSON.parse(writes.at(-1)![1] as string) as Record<string, unknown>;
    };
    const begun = (extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        answers: { "10003": 4 },
        currentIndex: 20,
        startedAt: "2026-12-19T10:00:00.000Z",
        prefilled: [],
        orderArm: "survey2",
        ...extra,
      });

    beforeEach(() => sessionStorage.setItem("loveiq-survey-session", ON_ID));
    afterEach(() => sessionStorage.clear());

    it.each([
      [ON_ID, "on"],
      [OFF_ID, "off"],
    ] as const)("draws a fresh run's half while the test runs (%s), and records it", (id, half) => {
      sessionStorage.setItem("loveiq-survey-session", id);
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", rewardsVisit: "test" })
      );
      expect(result.current.rewardsArm).toBe(half);
      expect(lastPersisted().rewardsArm).toBe(half);
    });

    it("records the half beside the version of the last questions", () => {
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", detailsVisit: "test", rewardsVisit: "test" })
      );
      expect(result.current.detailsArm).toBe("a");
      expect(result.current.rewardsArm).toBe("on");
      expect(lastPersisted()).toMatchObject({ detailsArm: "a", rewardsArm: "on" });
    });

    it("gives none while the test is off", () => {
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", rewardsVisit: null })
      );
      expect(result.current.rewardsArm).toBeNull();
    });

    it("keeps a run's half through a reload, after the switch goes off too", () => {
      ls.store[STORAGE_KEY] = begun({ rewardsArm: "off" });
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", rewardsVisit: null })
      );
      expect(result.current.rewardsArm).toBe("off");
      expect(result.current.currentIndex).toBe(20);
      expect(lastPersisted().rewardsArm).toBe("off");
    });

    it("gives none to a run begun before the test", () => {
      ls.store[STORAGE_KEY] = begun();
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", rewardsVisit: "test" })
      );
      expect(result.current.rewardsArm).toBeNull();
    });

    it("gives a classic run none", () => {
      const { result } = renderHook(() => useSurveyState({ rewardsVisit: "test" }));
      expect(result.current.orderArm).toBe("variant");
      expect(result.current.rewardsArm).toBeNull();
    });

    it("shows a preview's half", () => {
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", rewardsVisit: "off" })
      );
      expect(result.current.rewardsArm).toBe("off");
    });

    it("draws again for the new run after starting over", () => {
      ls.store[STORAGE_KEY] = begun({ rewardsArm: "on" });
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", rewardsVisit: "test" })
      );
      act(() => result.current.clearState());
      const id = sessionStorage.getItem("loveiq-survey-session");
      expect(id).not.toBe(ON_ID);
      expect(result.current.rewardsArm).toBe(assignMicroRewardsArm(id));
    });

    it("keeps the half of a run whose submit is pending", () => {
      ls.store[STORAGE_KEY] = begun({ rewardsArm: "off" });
      ls.store["loveiq-survey-pending-completion"] = JSON.stringify({
        sessionId: ON_ID,
        email: "sam@example.com",
        startedAt: "2026-12-19T10:00:00.000Z",
        answers: { "00000": "sam@example.com" },
        currentIndex: 60,
      });
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", rewardsVisit: "test" })
      );
      expect(result.current.rewardsArm).toBe("off");
    });
  });

  /**
   * A preview link names a version: `?order=`, `?details=` and `?rewards=`, never on production. A
   * draft resumes at its saved position, so a link naming another version than the open run's
   * rebuilt the screens under it: version A's 63rd screen is past the end of version B's 62, and
   * the survey opened its pre-report with nothing submitted (staging, 21 Dec). Such a link starts a
   * new run (SurveyPage).
   */
  describe("a preview of another version", () => {
    const run = (extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        answers: { "10003": 4, "00000": "sam@example.com", "16015": "16015_2" },
        currentIndex: 62, // version A's last screen, the name
        startedAt: "2026-12-21T09:00:00.000Z",
        prefilled: [],
        orderArm: "survey2",
        detailsArm: "a",
        rewardsArm: "on",
        ...extra,
      });
    const replaces = (
      detailsVisit: DetailsQuestionsVisit,
      rewardsVisit: MicroRewardsVisit = null
    ) => previewReplacesRun("survey2", { detailsVisit, rewardsVisit });

    afterEach(() => window.history.replaceState(null, "", "/"));

    it("replaces a run in version A when the link names version B", () => {
      ls.store[STORAGE_KEY] = run();
      expect(replaces("b")).toBe(true);
    });

    it("keeps a run when the link names its own versions", () => {
      ls.store[STORAGE_KEY] = run();
      expect(replaces("a", "on")).toBe(false);
    });

    it("keeps a run when the page names no version", () => {
      ls.store[STORAGE_KEY] = run();
      expect(replaces("test", "test")).toBe(false);
      expect(replaces(null)).toBe(false);
    });

    it("replaces a run on today's details page when the link names a version", () => {
      ls.store[STORAGE_KEY] = run({ detailsArm: null, rewardsArm: null, currentIndex: 61 });
      expect(replaces("b")).toBe(true);
    });

    it("replaces a run in the other half of the micro-rewards test", () => {
      ls.store[STORAGE_KEY] = run({ currentIndex: 30 });
      expect(replaces("a", "off")).toBe(true);
    });

    it("replaces a classic run when the link names Survey 2.0's order", () => {
      ls.store[STORAGE_KEY] = run({ orderArm: "variant", detailsArm: null, rewardsArm: null });
      window.history.replaceState(null, "", "/survey?order=survey2");
      expect(replaces(null)).toBe(true);
    });

    it("keeps a classic run when the link names only Survey 2.0's tests", () => {
      ls.store[STORAGE_KEY] = run({ orderArm: "variant", detailsArm: null, rewardsArm: null });
      expect(replaces("b", "on")).toBe(false);
    });

    it("leaves a run not yet begun to the link, its landing card answer kept", () => {
      ls.store[STORAGE_KEY] = JSON.stringify({
        answers: { "01002": 5 },
        currentIndex: 0,
        startedAt: "2026-12-21T09:00:00.000Z",
        prefilled: ["01002"],
      });
      expect(replaces("b", "on")).toBe(false);
    });

    it("replaces a finished run whose submit is pending", () => {
      ls.store[STORAGE_KEY] = run();
      ls.store["loveiq-survey-pending-completion"] = JSON.stringify({
        sessionId: "00000000-0000-4000-8000-000000000001",
        email: "sam@example.com",
        startedAt: "2026-12-21T09:00:00.000Z",
        answers: { "00000": "sam@example.com" },
        currentIndex: 63,
      });
      expect(replaces("b")).toBe(true);
    });

    it("opens the questions on a new run when another tab saved the other version's since", () => {
      // SurveyPage checks when the page opens; a tab still open on version A saves its run again
      // while this tab's reader is on the intro, and the questions open after that.
      ls.store[STORAGE_KEY] = run();
      const { result } = renderHook(() =>
        useSurveyState({ freshArm: "survey2", detailsVisit: "b", rewardsVisit: "on" })
      );
      expect(result.current.currentIndex).toBe(0);
      expect(result.current.answers).toEqual({});
      expect(result.current.detailsArm).toBe("b");
    });
  });
});
