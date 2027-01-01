// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * The third version of "Skip the landing page" (Mark, 30 Dec 2026: "skip the entire pre-survey
 * wizard, dive into the first question and after asking the name, we show the consent page"), in
 * the real question screen with the real questions and the browser's own history. Survey 2.0 asks
 * the name last, so the page comes right before the report.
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
const run = vi.hoisted(() => ({ submit: vi.fn() }));
vi.mock("@features/survey/ui/hooks/useSubmitSurvey", () => ({
  useSubmitSurvey: () => ({
    submit: run.submit,
    retryPending: vi.fn(),
    clearPendingCompletion: vi.fn(),
    status: "idle",
    errorKind: null,
    hasPendingCompletion: false,
  }),
}));
vi.mock("@features/survey/ui/ProcessingSequence", () => ({
  default: () => <p>Processing</p>,
}));
vi.mock("@features/survey/ui/hooks/useSurveyTracking", () => ({
  useSurveyTracking: () => ({ trackNavigation: vi.fn() }),
}));
vi.mock("@features/survey/ui/hooks/useUtmCapture", () => ({
  useUtmCapture: () => null,
}));

import posthog from "posthog-js";
import { surveyQuestions } from "@/data/survey-data";
import {
  trackOptInSheetClosed,
  trackOptInSheetShown,
  trackSurveySheetClosed,
  trackSurveySheetShown,
} from "@features/analytics/client";
import type { SurveySheetId } from "@features/survey/surveySheets";
import SurveyEngine from "@features/survey/ui/SurveyEngine";
import { askedScreens } from "@features/survey/ui/questionOrder";
import { SURVEY_SESSION_KEY } from "@features/survey/ui/hooks/surveySession";
import {
  __resetSurveyConsentForTests,
  hasSurveyConsent,
  recordSurveyConsent,
} from "@features/survey/ui/hooks/surveyStorage";
import { optInLabels } from "@features/survey/survey2/details";
import { SKIPPED_WAY_BACK } from "@shared/experiments/landingVariant";

const optionsOf = (qId: string) => surveyQuestions.find((q) => q.qId === qId)!.options;
const { yes: YES, no: NO } = optInLabels(optionsOf("16015"));
const EMAIL = "sam.private@example.com";
const NAMED = { "00001": "Sam", "00000": EMAIL, "16015": YES };

const LISTS = {
  /** Version A of the last questions: the email, the newsletter, then the name. */
  a: askedScreens(surveyQuestions, "survey2", [], [], "a"),
  /** Version B: the name and the email on one page, then the newsletter. */
  b: askedScreens(surveyQuestions, "survey2", [], [], "b"),
  /** Today's page: the name, the email and the newsletter's switch. */
  today: askedScreens(surveyQuestions, "survey2", []),
  /** The classic survey, which asks the name first. */
  classic: askedScreens(surveyQuestions, "variant", []),
};
type List = keyof typeof LISTS;

/** A run resumed on the screen `index` of `list`, holding these answers. */
function resumeAt(list: List, index: number, answers: Record<string, unknown>) {
  localStorage.setItem(
    "loveiq-survey-answers",
    JSON.stringify({
      answers,
      currentIndex: index,
      startedAt: "2027-01-01T10:00:00.000Z",
      prefilled: [],
      orderArm: list === "classic" ? "variant" : "survey2",
      detailsArm: list === "a" || list === "b" ? list : null,
    })
  );
}
const at = (list: List, qId: string) => LISTS[list].findIndex((q) => q.qId === qId);

/** The version under test: SurveyPage hands the questions its consent page. */
const engine = (sheets?: readonly SurveySheetId[]) =>
  render(
    <SurveyEngine
      onExit={() => {}}
      onComplete={() => {}}
      survey2
      sheets={sheets}
      lateConsent={(onAgree) => <button onClick={onAgree}>I agree</button>}
    />
  );
const consentPage = () => screen.queryByRole("button", { name: "I agree" });
const questions = () => document.getElementById("main-content")!;
const next = () => fireEvent.click(screen.getByRole("button", { name: /^next/i }));
const agree = () => fireEvent.click(consentPage()!);
/** A sheet takes no tap in its first moments (OPEN_GUARD_MS). */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 500)));
/** What PostHog notes by itself, read off the real library. */
const recorders = () => {
  const { autocapture, capture_heatmaps, capture_dead_clicks, disable_session_recording } =
    posthog.config;
  return [autocapture, capture_heatmaps, capture_dead_clicks, !disable_session_recording];
};
const clarity = () => (window as { clarity?: { q?: unknown[] } }).clarity?.q;
/** The browser's own Back and Forward, and the page's answer to them. */
const travel = (by: 1 | -1) =>
  act(async () => {
    window.history.go(by);
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

/** What the browser sent to the server's drafts. */
const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true }));
const draftsSent = () =>
  fetchSpy.mock.calls
    .filter(([url]) => url === "/api/survey-partial")
    .map(
      ([, init]) => JSON.parse(String(init?.body)) as { answers: unknown; currentIndex: number }
    );

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  fetchSpy.mockClear();
  run.submit.mockClear();
  vi.mocked(trackOptInSheetShown).mockClear();
  vi.mocked(trackOptInSheetClosed).mockClear();
  vi.mocked(trackSurveySheetShown).mockClear();
  vi.mocked(trackSurveySheetClosed).mockClear();
  delete (window as { clarity?: unknown }).clarity;
  __resetSurveyConsentForTests();
  sessionStorage.setItem(SURVEY_SESSION_KEY, "00000000-0000-4000-8000-000000000001");
  // An entry of its own per test: jsdom keeps one history for the whole file.
  window.history.pushState({ surveyStep: 6 }, "", "/survey");
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("the consent page after the name", () => {
  it("opens on Next from the name, and nothing is sent without it", async () => {
    resumeAt("a", at("a", "00001"), { ...NAMED, "00001": "" });
    engine();
    expect(consentPage()).toBeNull();
    next(); // no name yet
    expect(consentPage()).toBeNull();

    await userEvent.type(screen.getByRole("textbox"), "Sam");
    next();

    expect(consentPage()).toBeInTheDocument();
    expect(questions()).not.toBeVisible();
    expect(run.submit).not.toHaveBeenCalled();
    expect(hasSurveyConsent()).toBe(false);
  });

  it("sends the survey once the reader agrees", async () => {
    resumeAt("a", at("a", "00001"), NAMED);
    engine();
    next();
    agree();

    await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
    expect(run.submit.mock.calls[0]![0]).toMatchObject(NAMED);
    expect(hasSurveyConsent()).toBe(true);
    expect(consentPage()).toBeNull();
    expect(screen.getByText("Processing")).toBeInTheDocument();
  });

  it("comes after today's page with the name, the email and the newsletter", async () => {
    resumeAt("today", LISTS.today.length - 1, NAMED);
    engine();
    next();
    expect(consentPage()).toBeInTheDocument();
    agree();
    await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
  });

  it("comes between version B's page and its newsletter question", async () => {
    const details = at("b", "00011");
    resumeAt("b", details, { "00001": "Sam", "00000": EMAIL });
    engine();
    next();
    expect(consentPage()).toBeInTheDocument();
    agree();

    expect(await screen.findByText(`${details + 2}/${LISTS.b.length}`)).toBeInTheDocument();
    expect(questions()).toBeVisible();
    expect(run.submit).not.toHaveBeenCalled();
  });

  it("comes after question 1 in the classic survey, which asks the name there", async () => {
    resumeAt("classic", at("classic", "00001"), { "00001": "Sam" });
    engine();
    next();
    expect(consentPage()).toBeInTheDocument();
    agree();
    expect(await screen.findByText(`2/${LISTS.classic.length}`)).toBeInTheDocument();
  });

  it("is never later than the last question: staging's jump menu can pass the name", async () => {
    resumeAt("b", at("b", "16015"), { "16015": YES });
    engine();
    next();
    expect(consentPage()).toBeInTheDocument();
    expect(run.submit).not.toHaveBeenCalled();
  });

  it("is not shown to a run that agreed already", async () => {
    recordSurveyConsent();
    resumeAt("a", at("a", "00001"), NAMED);
    engine();
    next();
    expect(consentPage()).toBeNull();
    await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
  });
});

describe("the consent page and the browser's Back", () => {
  it("goes back to the name, which can be changed, and Next asks again", async () => {
    resumeAt("a", at("a", "00001"), NAMED);
    engine();
    next();
    await travel(-1);

    expect(consentPage()).toBeNull();
    expect(questions()).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveValue("Sam");
    expect(run.submit).not.toHaveBeenCalled();
    expect(hasSurveyConsent()).toBe(false);

    next();
    expect(consentPage()).toBeInTheDocument();
  });

  it("opens again on Forward, unless the name was taken out", async () => {
    resumeAt("a", at("a", "00001"), NAMED);
    engine();
    next();
    await travel(-1);
    await travel(1);
    expect(consentPage()).toBeInTheDocument();

    await travel(-1);
    await userEvent.clear(screen.getByRole("textbox"));
    await travel(1);
    expect(consentPage()).toBeNull();
    expect(questions()).toBeVisible();
    // And the entry on screen is the question's again, so the next Back is not a dead one.
    expect(window.history.state.surveyConsent).toBeUndefined();
  });

  it("gives its entry to the next question, so Previous from there works at once", async () => {
    const details = at("b", "00011");
    resumeAt("b", details, { "00001": "Sam", "00000": EMAIL });
    engine();
    next();
    agree();
    await screen.findByText(`${details + 2}/${LISTS.b.length}`);

    await travel(-1);
    expect(screen.getByText(`${details + 1}/${LISTS.b.length}`)).toBeInTheDocument();
    expect(consentPage()).toBeNull();

    next(); // agreed already
    expect(consentPage()).toBeNull();
    expect(screen.getByText(`${details + 2}/${LISTS.b.length}`)).toBeInTheDocument();
  });

  it("steps back over every entry it stacked once the survey is sent", async () => {
    resumeAt("a", at("a", "16015"), NAMED);
    engine();
    const go = vi.spyOn(window.history, "go");
    try {
      next(); // the newsletter → the name
      await screen.findByText(`${LISTS.a.length}/${LISTS.a.length}`);
      next();
      agree();
      await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
      // The name's own entry and the consent page's.
      expect(go).toHaveBeenCalledWith(-2);
    } finally {
      go.mockRestore();
    }
  });

  it("is open again after a reload on it, and only on it", async () => {
    resumeAt("a", at("a", "00001"), NAMED);
    const first = engine();
    next();
    first.unmount();

    const reloaded = engine();
    expect(consentPage()).toBeInTheDocument();
    agree();
    await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
    reloaded.unmount();

    // A new run begun on that entry starts on its question.
    localStorage.removeItem("loveiq-survey-answers");
    __resetSurveyConsentForTests();
    localStorage.removeItem("loveiq-survey-consent");
    window.history.replaceState({ surveyStep: 6, surveyQuestion: 0, surveyConsent: true }, "");
    engine();
    expect(consentPage()).toBeNull();
  });

  it("leaves nothing of itself to a new run begun on its entry: Back from question 2 stays", async () => {
    window.history.replaceState(null, ""); // what is under it is not the survey's
    window.history.pushState(
      { surveyStep: 6, surveyQuestion: 61, surveyQuestionBase: 61, surveyConsent: true },
      ""
    );
    resumeAt("a", 0, { [LISTS.a[0]!.qId]: 4 });
    engine();
    next();
    expect(await screen.findByText(`2/${LISTS.a.length}`)).toBeInTheDocument();
    await travel(-1);
    expect(screen.getByText(`1/${LISTS.a.length}`)).toBeInTheDocument();
  });

  it("keeps the keys and swipes from the question under it", async () => {
    resumeAt("a", at("a", "00001"), NAMED);
    engine();
    next();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "Enter" });
    fireEvent.touchStart(window, { touches: [{ clientX: 20, clientY: 300 }] });
    fireEvent.touchEnd(window, { touches: [], changedTouches: [{ clientX: 300, clientY: 300 }] });
    await travel(1);

    expect(consentPage()).toBeInTheDocument();
    expect(run.submit).not.toHaveBeenCalled();
  });
});

describe("before the reader agrees", () => {
  it("sends where they are and none of their answers", async () => {
    resumeAt("b", 0, { [LISTS.b[0]!.qId]: 4, "17002": 5 });
    engine();
    next();
    await waitFor(() => expect(draftsSent()).toHaveLength(1));
    expect(draftsSent()[0]!.answers).toEqual({});
    expect(draftsSent()[0]!.currentIndex).toBe(0);
  });

  it("sends the answers from the moment they agree", async () => {
    resumeAt("b", at("b", "00011"), { "10003": 4, "00001": "Sam", "00000": EMAIL });
    engine();
    next();
    expect(draftsSent()).toEqual([]);
    agree();
    await waitFor(() => expect(draftsSent()).toHaveLength(1));
    expect(draftsSent()[0]!.answers).toMatchObject({ "10003": 4, "00000": EMAIL });
  });

  it("promises no reminder email from Pause: the address is still only in the browser", async () => {
    resumeAt("a", at("a", "00001"), NAMED);
    engine();
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    const box = screen.getByRole("dialog");
    expect(box).toHaveTextContent("your progress is saved on this device");
    expect(box).not.toHaveTextContent(EMAIL);
  });

  it("keeps the questions out of session recordings and click tracking, until they agree", async () => {
    const details = at("b", "00011");
    resumeAt("b", details, { "00001": "Sam", "00000": EMAIL });
    engine();
    expect(questions()).toHaveClass("ph-no-capture");
    expect(questions()).toHaveAttribute("data-clarity-mask", "true");

    next();
    agree();
    await screen.findByText(`${details + 2}/${LISTS.b.length}`);
    expect(questions()).not.toHaveClass("ph-no-capture");
    expect(questions()).not.toHaveAttribute("data-clarity-mask");
  });

  // Hidden or not, where a tap landed says which option it was.
  it("runs no recorder at all, and starts them again once they agree", async () => {
    const details = at("b", "00011");
    resumeAt("b", details, { "00001": "Sam", "00000": EMAIL });
    engine();
    expect(recorders()).toEqual([false, false, false, false]);
    expect(clarity()).toEqual([["stop"]]);

    next();
    expect(recorders()).toEqual([false, false, false, false]);
    agree();
    await screen.findByText(`${details + 2}/${LISTS.b.length}`);
    expect(recorders()).toEqual([true, true, true, true]);
  });

  it("starts them again for a reader who leaves for the landing page", () => {
    resumeAt("a", 0, {});
    engine().unmount();
    expect(recorders()).toEqual([true, true, true, true]);
  });

  it("says nothing of the newsletter's sheet: it opens on a No, and its taps are the answer", async () => {
    resumeAt("a", at("a", "16015"), { ...NAMED, "16015": NO });
    engine();
    next();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Yes, I want to keep learning" }));
    expect(await screen.findByText(`${LISTS.a.length}/${LISTS.a.length}`)).toBeInTheDocument();
    expect(trackOptInSheetShown).not.toHaveBeenCalled();
    expect(trackOptInSheetClosed).not.toHaveBeenCalled();
  });

  it("says it as every version does when they agreed before it", async () => {
    const details = at("b", "00011");
    resumeAt("b", details, { "00001": "Sam", "00000": EMAIL, "16015": NO });
    engine();
    next();
    agree();
    await screen.findByText(`${details + 2}/${LISTS.b.length}`);
    next();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(trackOptInSheetShown).toHaveBeenCalledTimes(1);
    expect(trackOptInSheetClosed).toHaveBeenCalledWith({ outcome: "not_now" });
  });

  // Told that it opened and not what was picked, AP's share of picks (of everyone who saw it) would fall.
  it("says nothing of a sheet that asks for something", async () => {
    resumeAt("a", at("a", "16005"), { "16005": optionsOf("16005")[0] });
    engine(["desire"]);
    next();
    await settle();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /keep going/i }));
    expect(await screen.findByText(`${at("a", "16005") + 2}/${LISTS.a.length}`)).toBeVisible();
    expect(trackSurveySheetShown).not.toHaveBeenCalled();
    expect(trackSurveySheetClosed).not.toHaveBeenCalled();
  });

  it("says that one which only tells something opened and closed", async () => {
    resumeAt("a", at("a", "02004"), { "02004": optionsOf("02004")[0] });
    engine(["science"]);
    next();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /keep going/i }));
    expect(trackSurveySheetShown).toHaveBeenCalledWith({ sheet: "science", question_id: "02004" });
    expect(trackSurveySheetClosed).toHaveBeenCalledTimes(1);
  });
});

describe("question 1, the first thing these readers see", () => {
  const logo = () => screen.queryByRole("link", { name: "LoveIQ" });
  const first = LISTS.a[0]!.qId;
  /** On a phone the bar with Next lies under the cookie box instead of on top of it. */
  const waitsUnderTheBox = () =>
    document.querySelector("[data-survey-footer]")!.classList.contains("max-sm:bottom-0");

  it("has our logo in its top row, leading to the landing page, and no other question does", async () => {
    resumeAt("a", 0, { [first]: 4 });
    engine();
    expect(logo()).toHaveAttribute("href", SKIPPED_WAY_BACK);
    expect(logo()!.closest("[data-survey-controls]")).not.toBeNull();
    next();
    await screen.findByText(`2/${LISTS.a.length}`);
    expect(logo()).toBeNull();
  });

  // Their cookie box is still up: pinned above it, the bar covered the answers (390x664).
  it("keeps Next out of the way of the answers until there is one, or something to say", async () => {
    resumeAt("a", 0, {});
    engine();
    expect(waitsUnderTheBox()).toBe(true);
    next();
    expect(screen.getByText("Answer this question to continue.")).toBeInTheDocument();
    expect(waitsUnderTheBox()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "4 of 7" }));
    expect(waitsUnderTheBox()).toBe(false);
    next();
    await screen.findByText(`2/${LISTS.a.length}`);
    expect(waitsUnderTheBox()).toBe(false);
  });
});

describe("every other version", () => {
  it("keeps its question screen as it was", async () => {
    recordSurveyConsent();
    resumeAt("a", 0, { [LISTS.a[0]!.qId]: 4, "00000": EMAIL });
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    expect(screen.queryByRole("link", { name: "LoveIQ" })).toBeNull();
    expect(document.querySelector("[data-survey-footer]")).not.toHaveClass("max-sm:bottom-0");
    expect(questions()).not.toHaveClass("ph-no-capture");
    expect(questions()).not.toHaveAttribute("data-clarity-mask");
    expect(recorders()).not.toContain(false);
    expect(clarity()).toBeUndefined();

    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(EMAIL);
  });
});
