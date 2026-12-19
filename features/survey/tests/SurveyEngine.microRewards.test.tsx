// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * Mark's six micro-rewards in the real question screen (card "Six micro-rewards in survey"): in
 * the half that sees them, the first way on from one of six questions holds the move while the
 * screen shows how others answered, once per run; Next again, or 4 seconds, moves on.
 */
vi.mock("@features/analytics/client", () => ({
  trackSurveyStart: vi.fn(),
  trackSurveyAnswer: vi.fn(),
  trackSurveyProgress: vi.fn(),
  trackSurveyComplete: vi.fn(),
  trackSurveyFormError: vi.fn(),
  trackSurveyGuidanceExpanded: vi.fn(),
  trackSurveyPause: vi.fn(),
  trackOptInSheetShown: vi.fn(),
  trackOptInSheetClosed: vi.fn(),
  trackSurveySheetShown: vi.fn(),
  trackSurveySheetClosed: vi.fn(),
  setReportSubmissionContext: vi.fn(),
  setSurveyVariant: vi.fn(),
  setEmailQuestionArm: vi.fn(),
  trackExperimentExposure: vi.fn(),
}));
vi.mock("@features/survey/ui/hooks/useSubmitSurvey", () => ({
  useSubmitSurvey: () => ({
    submit: vi.fn(),
    retryPending: vi.fn(),
    clearPendingCompletion: vi.fn(),
    status: "idle",
    errorKind: null,
    hasPendingCompletion: false,
  }),
}));
vi.mock("@features/survey/ui/hooks/usePartialSave", () => ({
  usePartialSave: () => ({ savePartial: vi.fn() }),
}));
vi.mock("@features/survey/ui/hooks/useSurveyTracking", () => ({
  useSurveyTracking: () => ({ trackNavigation: vi.fn() }),
}));
vi.mock("@features/survey/ui/hooks/useUtmCapture", () => ({
  useUtmCapture: () => ({ utm: null }),
}));

import { surveyQuestions } from "@/data/survey-data";
import SurveyEngine from "@features/survey/ui/SurveyEngine";
import { askedScreens } from "@features/survey/ui/questionOrder";
import { trackSurveyAnswer, trackSurveySheetShown } from "@features/analytics/client";
import { SURVEY_SESSION_KEY } from "@features/survey/ui/hooks/surveySession";
import { BASE_STATE_KEY, QUESTION_STATE_KEY } from "@features/survey/ui/hooks/surveyStorage";
import {
  MICRO_REWARDS,
  echoesShownFor,
  forgetEchoesShown,
  rememberEchoShown,
} from "@features/survey/survey2/microRewards";
import type { SurveySheetId } from "@features/survey/surveySheets";

const MICRO = askedScreens(surveyQuestions, "survey2", [], [], null, "on");
const PLAIN = askedScreens(surveyQuestions, "survey2", []);
const RUN = "2026-12-19T08:00:00.000Z";

const screenOf = (screens: typeof MICRO, qId: string) => screens.find((q) => q.qId === qId)!;
const after = (screens: typeof MICRO, qId: string) =>
  screens[screens.findIndex((q) => q.qId === qId) + 1]!;
const title = (qId: string) => screenOf(MICRO, qId).question;
const answerFor = (qId: string) => {
  const q = screenOf(MICRO, qId);
  return q.answerType === "scale" ? 5 : q.options[0];
};

/** A run resumed on `qId`, answered or not, in one half; `more` answers other questions. */
function onQuestion(
  qId: string,
  answer: unknown,
  half: "on" | "off" = "on",
  more: Record<string, unknown> = {}
) {
  const screens = half === "on" ? MICRO : PLAIN;
  localStorage.setItem(
    "loveiq-survey-answers",
    JSON.stringify({
      answers: { "10003": 4, ...more, ...(answer === undefined ? {} : { [qId]: answer }) },
      currentIndex: screens.findIndex((q) => q.qId === qId),
      startedAt: RUN,
      prefilled: [],
      orderArm: "survey2",
      rewardsArm: half,
    })
  );
}

const engine = (sheets: SurveySheetId[] = []) =>
  render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 sheets={sheets} />);
const next = () => screen.getByRole("button", { name: /^next/i });
const shows = (qId: string, screens = MICRO) =>
  expect(
    screen.getByRole("heading", { level: 2, name: screenOf(screens, qId).question })
  ).toBeTruthy();
const opened = (qId: string) => screen.findByRole("heading", { level: 2, name: title(qId) });
const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });
const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
const draft = () =>
  JSON.parse(localStorage.getItem("loveiq-survey-answers") ?? "{}") as {
    answers: Record<string, unknown>;
  };

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  sessionStorage.setItem(SURVEY_SESSION_KEY, "00000000-0000-4000-8000-000000000001");
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

describe("an echo question in the micro-rewards half", () => {
  it("holds the move for the statistics, then moves on 4 seconds later", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    shows("11003");
    expect(screen.getByText("2/61")).toBeTruthy();
    wait(3999);
    shows("11003");
    wait(1);
    shows("11002");
  });

  it("moves on at once on a second Next, and the 4 seconds then move nothing", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    fireEvent.click(next());
    shows("11002");
    wait(5000);
    shows("11002");
  });

  it("moves one question when the 4 seconds and a tap on Next come together", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    const entries = window.history.length;
    // One tick: the tap's handler is the screen's before the timer's move redraws it.
    act(() => {
      vi.advanceTimersByTime(4000);
      fireEvent.click(next());
    });
    shows("11002");
    expect(window.history.length).toBe(entries + 1);
    expect(trackSurveyAnswer).toHaveBeenCalledTimes(1);
  });

  it("locks the answers while they show: a tap changes nothing and starts no move", async () => {
    localStorage.setItem("loveiq-survey-autoadvance", "true");
    onQuestion("11003", undefined, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "6 of 7" }));
    wait(1000);
    fireEvent.click(screen.getByRole("button", { name: "2 of 7" }));
    expect(screen.getByRole("button", { name: "6 of 7" })).toHaveAttribute("aria-pressed", "true");
    expect(draft().answers["11003"]).toBe(6);
    // Auto-advance's 350 ms would have moved on from the tap by now.
    wait(400);
    shows("11003");
    wait(3600);
    shows("11002");
    wait(2000);
    shows("11002");
  });

  it("waits a second with Auto-advance on before the statistics show", async () => {
    localStorage.setItem("loveiq-survey-autoadvance", "true");
    onQuestion("11003", undefined, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "6 of 7" }));
    // 350 ms, then 4 s, would be on 11002 by now; 1 s, then 4 s, is not.
    wait(4400);
    shows("11003");
    wait(600);
    shows("11002");
  });

  it("stops the 4 seconds on Pause; after Continue, Next moves on", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    wait(5000);
    shows("11003");
    fireEvent.click(screen.getByRole("button", { name: /Continue where I left off/ }));
    wait(5000);
    shows("11003");
    fireEvent.click(next());
    shows("11002");
  });

  it("goes with Previous, and the question then moves on without it", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    fireEvent.click(screen.getByRole("button", { name: /previous/i }));
    shows("10003");
    wait(5000);
    shows("10003");
    fireEvent.click(next());
    shows("11003");
    fireEvent.click(next());
    shows("11002");
  });

  it("waits for the browser's Back after Previous without moving on", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    // An entry above the questions' base: Previous asks the browser, whose Back is slow here.
    window.history.replaceState({ [QUESTION_STATE_KEY]: 1, [BASE_STATE_KEY]: 0 }, "");
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    fireEvent.click(next());
    wait(3800);
    fireEvent.click(screen.getByRole("button", { name: /previous/i }));
    wait(200);
    shows("11003");
    expect(trackSurveyAnswer).not.toHaveBeenCalled();
    // No Back came: Previous moves anyway.
    wait(300);
    shows("10003");
  });

  it("goes with the phone's Back too", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    shows("11003");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: { [QUESTION_STATE_KEY]: 0 } }));
    });
    shows("10003");
    wait(5000);
    shows("10003");
  });

  it("shows once per run, a reload included", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fireEvent.click(next());
    shows("11003");
    cleanup();
    engine();
    await opened("11003");
    fireEvent.click(next());
    shows("11002");
  });

  it("stops the 4 seconds when the page goes", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    const entries = window.history.length;
    cleanup();
    wait(5000);
    expect(trackSurveyAnswer).not.toHaveBeenCalled();
    expect(window.history.length).toBe(entries);
  });

  it("shows again after the staging jump menu, as the sheets do", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fireEvent.click(next());
    fireEvent.click(next());
    shows("11002");
    fireEvent.change(screen.getByLabelText("Jump to question"), {
      target: { value: String(MICRO.findIndex((q) => q.qId === "11003")) },
    });
    shows("11003");
    fireEvent.click(next());
    shows("11003");
  });

  it.each(MICRO_REWARDS.map((r) => r.qId))("holds the move once on %s", async (qId) => {
    onQuestion(qId, answerFor(qId));
    engine();
    await opened(qId);
    fireEvent.click(next());
    shows(qId);
    fireEvent.click(next());
    shows(after(MICRO, qId).qId);
  });
});

describe("the half without micro-rewards", () => {
  it("moves on at once, as Survey 2.0 does today", async () => {
    onQuestion("11003", 6, "off");
    engine();
    await screen.findByRole("heading", { level: 2, name: screenOf(PLAIN, "11003").question });
    fireEvent.click(next());
    shows(after(PLAIN, "11003").qId, PLAIN);
  });

  it("keeps the Science sheet after 02004", async () => {
    onQuestion("02004", answerFor("02004"), "off");
    engine(["science"]);
    await screen.findByRole("heading", { level: 2, name: screenOf(PLAIN, "02004").question });
    fireEvent.click(next());
    expect(trackSurveySheetShown).toHaveBeenCalledWith({ sheet: "science", question_id: "02004" });
  });
});

describe("the Science sheet in the micro-rewards half", () => {
  it("is gone: 02004's own echo shows its shares instead", async () => {
    onQuestion("02004", answerFor("02004"));
    engine(["science"]);
    await opened("02004");
    fireEvent.click(next());
    shows("02004");
    fireEvent.click(next());
    shows(after(MICRO, "02004").qId);
    expect(trackSurveySheetShown).not.toHaveBeenCalledWith(
      expect.objectContaining({ sheet: "science" })
    );
  });
});

describe("which echoes a run has seen", () => {
  it("are kept for that run only, and the jump menu's replay forgets them", () => {
    rememberEchoShown(RUN, "11003");
    rememberEchoShown(RUN, "01002");
    expect([...echoesShownFor(RUN)]).toEqual(["11003", "01002"]);
    expect(echoesShownFor("2026-12-20T08:00:00.000Z").size).toBe(0);
    forgetEchoesShown();
    expect(echoesShownFor(RUN).size).toBe(0);
  });

  it("are none when storage holds something else", () => {
    localStorage.setItem("loveiq-survey-echoes", "{not json");
    expect(echoesShownFor(RUN).size).toBe(0);
  });
});
