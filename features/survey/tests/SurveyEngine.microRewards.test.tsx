// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * Mark's six micro-rewards in the real question screen (card "Six micro-rewards in survey"): in
 * the half that sees them, the first way on from one of six questions holds the move while the
 * screen shows how others answered, once per run, the rest of the screen greyed out; Next again,
 * or its seconds (6 for a card, 8 for bars), moves on.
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
import {
  trackSurveyAnswer,
  trackSurveySheetClosed,
  trackSurveySheetShown,
} from "@features/analytics/client";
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
/** The clock too: a close's ms_open, and the guard after the statistics open, read it. */
const fakeClock = () =>
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date"],
    now: new Date("2026-12-19T09:00:00.000Z"),
  });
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
  it("holds the move for the statistics, then moves on 6 seconds later", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    shows("11003");
    expect(screen.getByText("2/61")).toBeTruthy();
    wait(5999);
    shows("11003");
    wait(1);
    shows("11002");
  });

  it("holds bars for 6 seconds too: 8 was too long (Fatih, 22 Dec)", async () => {
    onQuestion("11001", answerFor("11001"));
    engine();
    await opened("11001");
    fakeTimers();
    fireEvent.click(next());
    wait(5999);
    shows("11001");
    wait(1);
    shows(after(MICRO, "11001").qId);
  });

  it("moves on at once on a second Next, and the 6 seconds then move nothing", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(400);
    fireEvent.click(next());
    shows("11002");
    wait(7000);
    shows("11002");
  });

  it("keeps the statistics on a double tap: a second Next within 0.4 s moves nothing", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(399);
    fireEvent.click(next());
    shows("11003");
    // The 6 seconds still move it on, one question.
    wait(5601);
    shows("11002");
    expect(trackSurveyAnswer).toHaveBeenCalledTimes(1);
  });

  it("keeps them while Enter is held down: its repeats move nothing, a new press does", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.keyDown(window, { key: "Enter" });
    shows("11003");
    wait(600);
    fireEvent.keyDown(window, { key: "Enter", repeat: true });
    fireEvent.keyDown(window, { key: "ArrowRight", repeat: true });
    shows("11003");
    // On a focused Next the browser turns each repeat into a press: the repeat is cancelled.
    next().focus();
    expect(fireEvent.keyDown(next(), { key: "Enter", repeat: true })).toBe(false);
    shows("11003");
    fireEvent.keyDown(window, { key: "Enter" });
    shows("11002");
  });

  it("moves one question when the 6 seconds and a tap on Next come together", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    const entries = window.history.length;
    // One tick: the tap's handler is the screen's before the timer's move redraws it.
    act(() => {
      vi.advanceTimersByTime(6000);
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
    wait(5600);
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
    // 350 ms, then 6 s, would be on 11002 by now; 1 s, then 6 s, is not.
    wait(6400);
    shows("11003");
    wait(600);
    shows("11002");
  });

  it("stops the 6 seconds on Pause; after Continue, Next moves on", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    wait(7000);
    shows("11003");
    fireEvent.click(screen.getByRole("button", { name: /Continue where I left off/ }));
    wait(7000);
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
    wait(7000);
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
    wait(5800);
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
    wait(7000);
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

  it("stops the 6 seconds when the page goes", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeTimers();
    fireEvent.click(next());
    const entries = window.history.length;
    cleanup();
    wait(7000);
    expect(trackSurveyAnswer).not.toHaveBeenCalled();
    expect(window.history.length).toBe(entries);
  });

  it("shows again after the staging jump menu, as the sheets do", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(400);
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
    fakeClock();
    fireEvent.click(next());
    shows(qId);
    wait(400);
    fireEvent.click(next());
    shows(after(MICRO, qId).qId);
  });
});

describe("what the statistics show", () => {
  /** The polite live regions' words: a screen reader hears the statistic as it shows. */
  const spoken = () =>
    [...document.querySelectorAll('[aria-live="polite"]')].map((el) => el.textContent ?? "");
  /** Echo A's sentence, whose number sits in a span of its own, on the card (not the live line). */
  const card = (text: string) =>
    screen.queryByText((_, el) => el?.textContent === text, { selector: "p:not([aria-live])" });
  const fill = () => next().querySelector('span[aria-hidden="true"]') as HTMLElement | null;
  const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const radio = (label: string, share?: number) =>
    screen.getByRole("radio", {
      name: new RegExp(`^${esc(label)}${share === undefined ? "" : `\\s*${share}%`}$`),
    });

  it.each([
    [6, "64% put their partner’s pleasure first too."],
    [4, "22% sit right in the middle, like you."],
    [2, "Only 14% see it like you. You’re in rarer company."],
  ])("words Echo A's card by the answer: %s", async (answer, text) => {
    onQuestion("11003", answer);
    engine();
    await opened("11003");
    expect(card(text)).toBeNull();
    fireEvent.click(next());
    expect(card(text)).not.toBeNull();
    expect(spoken()).toContain(text);
  });

  it("draws the card under the answers, above Why we ask this", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    fireEvent.click(next());
    const drawn = card("64% put their partner’s pleasure first too.")!;
    const scale = screen.getByRole("button", { name: "7 of 7" });
    const why = screen.getByRole("button", { name: /why we ask this/i });
    expect(scale.compareDocumentPosition(drawn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(drawn.compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: "nearest" })
    );
  });

  it("locks the scale and fills Next over its 6 seconds, its name still Next", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    expect(fill()).toBeNull();
    expect(screen.getByRole("button", { name: "6 of 7" })).not.toHaveAttribute("aria-disabled");
    fireEvent.click(next());
    for (let v = 1; v <= 7; v++) {
      expect(screen.getByRole("button", { name: `${v} of 7` })).toHaveAttribute(
        "aria-disabled",
        "true"
      );
    }
    expect(screen.getByRole("button", { name: "Next" })).toBe(next());
    expect(fill()?.style.animationDuration).toBe("6000ms");
  });

  /** The grey over everything but the statistic (Mark, 21 Dec): one hole, the statistic in it. */
  const hole = () => document.querySelector("[data-echo-spotlight]");
  const lit = () => hole()!.parentElement!;

  it("greys out everything but Echo A's card", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    expect(hole()).toBeNull();
    fireEvent.click(next());
    expect(hole()).toHaveAttribute("aria-hidden", "true");
    expect(lit()).toContainElement(card("64% put their partner’s pleasure first too."));
    // Mark, 23 Dec: the 1-7 questions say how many people answered too, above the card.
    const count = screen.getByRole("heading", { level: 3, name: "How 2,960 people answered this" });
    expect(lit()).toContainElement(count);
    expect(
      count.compareDocumentPosition(card("64% put their partner’s pleasure first too.")!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(lit()).not.toContainElement(
      screen.getByRole("heading", { level: 2, name: title("11003") })
    );
    expect(lit()).not.toContainElement(screen.getByRole("button", { name: "6 of 7" }));
    expect(lit()).not.toContainElement(next());
  });

  it("keeps Next lit: the footer rises over the grey and greys itself, Next on top (Fatih, 22 Dec)", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    const footer = document.querySelector("[data-survey-footer]")!;
    const scrim = () => footer.querySelector("[data-echo-footer-scrim]");
    expect(scrim()).toBeNull();
    expect(footer.className).toContain("z-20");
    fireEvent.click(next());
    expect(footer.className).toContain("z-40");
    expect(scrim()).toHaveAttribute("aria-hidden", "true");
    expect(scrim()!.className).toContain("z-[1]");
    expect(scrim()!.className).toContain("pointer-events-none");
    expect(next().className).toContain("z-[2]");
    expect(screen.getByRole("button", { name: /previous/i }).className).not.toContain("z-[");
    fireEvent.click(screen.getByRole("button", { name: /previous/i }));
    expect(scrim()).toBeNull();
    expect(footer.className).toContain("z-20");
  });

  it("greys out everything but Echo B's bars and the line under them", async () => {
    onQuestion("11001", answerFor("11001"));
    engine();
    await opened("11001");
    expect(hole()).toBeNull();
    fireEvent.click(next());
    for (const option of screen.getAllByRole("radio")) expect(lit()).toContainElement(option);
    expect(lit()).toContainElement(
      screen.getByRole("heading", { level: 3, name: "How 2,960 people answered this" })
    );
    expect(lit()).not.toContainElement(
      screen.getByRole("heading", { level: 2, name: title("11001") })
    );
    expect(lit()).not.toContainElement(next());
  });

  it("takes the fill away on Pause: Next no longer moves on by itself", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    fireEvent.click(next());
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(fill()).toBeNull();
    expect(card("64% put their partner’s pleasure first too.")).not.toBeNull();
  });

  it("goes with the move: the next question has no card and its answers are free", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(400);
    fireEvent.click(next());
    shows("11002");
    expect(card("64% put their partner’s pleasure first too.")).toBeNull();
    expect(hole()).toBeNull();
    expect(screen.getByRole("button", { name: "5 of 7" })).not.toHaveAttribute("aria-disabled");
    expect(fill()).toBeNull();
  });

  it("puts each option's share in Echo B's options, with how many people answered", async () => {
    const reward = MICRO_REWARDS.find((r) => r.qId === "11001");
    if (reward?.kind !== "bars") throw new Error("11001 draws bars");
    onQuestion(
      "11001",
      "Letting the other person take charge — following, surrendering, being led"
    );
    engine();
    await opened("11001");
    for (const option of Object.keys(reward.shares)) expect(radio(option)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "How 2,960 people answered this" })).toBeNull();
    fireEvent.click(next());
    for (const [option, share] of Object.entries(reward.shares)) {
      expect(radio(option, share)).toHaveAttribute("aria-disabled", "true");
    }
    expect(
      screen.getByRole("heading", { level: 3, name: "How 2,960 people answered this" })
    ).toBeTruthy();
    // A screen reader hears the shares too, not only the line under them.
    const said = spoken().join(" ");
    expect(said).toContain("How 2,960 people answered this.");
    for (const [option, share] of Object.entries(reward.shares)) {
      expect(said).toContain(`${option}: ${share}%.`);
    }
    expect(fill()?.style.animationDuration).toBe("6000ms");
  });

  it("puts 02004's shares on the words it shows, not the stored answers", async () => {
    onQuestion("02004", "I'm the one who starts things — I make the first move");
    engine();
    await opened("02004");
    fireEvent.click(next());
    expect(radio("I make the first move", 12)).toBeTruthy();
    expect(radio("it just happens, no one has to start", 45)).toBeTruthy();
    // Read out on the same words, in the order shown.
    expect(spoken().join(" ")).toContain(
      "How 2,960 people answered this. I make the first move: 12%. they make the first move: 37%. we planned it ahead: 6%. it just happens, no one has to start: 45%."
    );
  });

  it("shows nothing before Next, and nothing in the half without them", async () => {
    onQuestion("11001", "Switching — sometimes leading, sometimes letting go", "off");
    engine();
    await screen.findByRole("heading", { level: 2, name: screenOf(PLAIN, "11001").question });
    expect(screen.queryByText(/\d+%$/)).toBeNull();
    fireEvent.click(next());
    expect(screen.queryByRole("heading", { name: "How 2,960 people answered this" })).toBeNull();
  });
});

describe("what AP is told", () => {
  const sheetOf = (qId: string) => ({
    sheet: MICRO_REWARDS.find((r) => r.qId === qId)!.apId,
    question_id: qId,
  });

  it("tells the sheets' event when the statistics show, as Micro-Reward 1", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    expect(trackSurveySheetShown).not.toHaveBeenCalled();
    fireEvent.click(next());
    expect(trackSurveySheetShown).toHaveBeenCalledTimes(1);
    expect(trackSurveySheetShown).toHaveBeenCalledWith({
      sheet: "microReward1",
      question_id: "11003",
    });
  });

  it.each(MICRO_REWARDS.map((r) => [r.apId, r.qId]))("sends %s for %s", async (apId, qId) => {
    onQuestion(qId, answerFor(qId));
    engine();
    await opened(qId);
    fireEvent.click(next());
    expect(trackSurveySheetShown).toHaveBeenCalledWith({ sheet: apId, question_id: qId });
  });

  it("closes it via the timer after 6 seconds, with how long it showed", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(5999);
    expect(trackSurveySheetClosed).not.toHaveBeenCalled();
    wait(1);
    expect(trackSurveySheetClosed).toHaveBeenCalledTimes(1);
    expect(trackSurveySheetClosed).toHaveBeenCalledWith(sheetOf("11003"), {
      via: "timer",
      ms_open: 6000,
    });
  });

  it("closes it via keep_going on a second Next, once", async () => {
    onQuestion("11003", 6);
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(1500);
    fireEvent.click(next());
    expect(trackSurveySheetClosed).toHaveBeenCalledWith(sheetOf("11003"), {
      via: "keep_going",
      ms_open: 1500,
    });
    wait(5000);
    expect(trackSurveySheetClosed).toHaveBeenCalledTimes(1);
  });

  it("says keep_going for a later one closed by Next, after an earlier one ran out", async () => {
    const power = screenOf(MICRO, "11001").options[1];
    onQuestion("11003", 6, "on", { "11002": 5, "11001": power });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(6000);
    shows("11002");
    fireEvent.click(next());
    shows("11001");
    fireEvent.click(next());
    wait(700);
    fireEvent.click(next());
    expect(trackSurveySheetClosed).toHaveBeenLastCalledWith(sheetOf("11001"), {
      via: "keep_going",
      ms_open: 700,
    });
  });

  it("closes it via previous on Previous", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(800);
    fireEvent.click(screen.getByRole("button", { name: /previous/i }));
    shows("10003");
    expect(trackSurveySheetClosed).toHaveBeenCalledTimes(1);
    expect(trackSurveySheetClosed).toHaveBeenCalledWith(sheetOf("11003"), {
      via: "previous",
      ms_open: 800,
    });
  });

  it("closes it via previous at once when the browser's Back is slow, and only once", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    window.history.replaceState({ [QUESTION_STATE_KEY]: 1, [BASE_STATE_KEY]: 0 }, "");
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    fireEvent.click(next());
    wait(800);
    fireEvent.click(screen.getByRole("button", { name: /previous/i }));
    expect(trackSurveySheetClosed).toHaveBeenCalledWith(sheetOf("11003"), {
      via: "previous",
      ms_open: 800,
    });
    // The Back arrives after all: the statistics went already.
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: { [QUESTION_STATE_KEY]: 0 } }));
    });
    shows("10003");
    wait(1000);
    expect(trackSurveySheetClosed).toHaveBeenCalledTimes(1);
  });

  it("closes it via back on the phone's Back", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(2000);
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: { [QUESTION_STATE_KEY]: 0 } }));
    });
    expect(trackSurveySheetClosed).toHaveBeenCalledTimes(1);
    expect(trackSurveySheetClosed).toHaveBeenCalledWith(sheetOf("11003"), {
      via: "back",
      ms_open: 2000,
    });
  });

  it("sends nothing more the next time past the question", async () => {
    onQuestion("11003", 6, "on", { "11002": 5 });
    engine();
    await opened("11003");
    fakeClock();
    fireEvent.click(next());
    wait(400);
    fireEvent.click(next());
    shows("11002");
    vi.useRealTimers();
    // Moving on pushed a history entry: Previous goes through the browser's Back.
    fireEvent.click(screen.getByRole("button", { name: /previous/i }));
    await opened("11003");
    fireEvent.click(next());
    shows("11002");
    expect(trackSurveySheetShown).toHaveBeenCalledTimes(1);
    expect(trackSurveySheetClosed).toHaveBeenCalledTimes(1);
  });

  it("sends none in the half without them", async () => {
    onQuestion("11003", 6, "off");
    engine();
    await screen.findByRole("heading", { level: 2, name: screenOf(PLAIN, "11003").question });
    fireEvent.click(next());
    shows("11002", PLAIN);
    expect(trackSurveySheetShown).not.toHaveBeenCalled();
    expect(trackSurveySheetClosed).not.toHaveBeenCalled();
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
    fakeClock();
    fireEvent.click(next());
    shows("02004");
    wait(400);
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
