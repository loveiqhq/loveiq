// @vitest-environment jsdom
import { useState, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SurveyPage from "@features/survey/ui/SurveyPage";
import {
  ANSWERS_STORAGE_KEY,
  LANDING_PREFILL_QID,
  PENDING_COMPLETION_KEY,
  SURVEY_CONSENT_KEY,
  SURVEY_STEP_KEY,
  __resetSurveyConsentForTests,
  clearPersistedSurveyState,
  saveLandingPrefill,
} from "@features/survey/ui/hooks/surveyStorage";
import { COMPLETED_REPORT_KEY } from "@features/survey/ui/hooks/surveySession";
import { __resetFunnelPingsForTests } from "@features/analytics/client";
import { SKIPPED_WAY_BACK } from "@shared/experiments/landingVariant";

vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    unoptimized: _unoptimized,
    ..._props
  }: {
    src: string;
    alt: string;
    unoptimized?: boolean;
  }) => <span aria-label={alt} data-next-image={src} />,
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@features/survey/ui/SurveyEngine", () => ({
  // Wired straight to onClick on purpose, as real buttons are: React then passes the
  // click event as the first argument, which is exactly what broke Start Over.
  default: function EngineStub({
    onExit,
    onComplete,
    onStartOver,
    lateConsent,
  }: {
    onExit: () => void;
    onComplete: () => void;
    onStartOver?: () => void;
    lateConsent?: (onAgree: () => void) => ReactNode;
  }) {
    const [asking, setAsking] = useState(false);
    const [agreed, setAgreed] = useState(false);
    return (
      <div data-testid="survey-engine">
        <button onClick={onExit}>Exit Survey</button>
        <button onClick={onComplete}>Complete Survey</button>
        <button onClick={() => (onComplete as (token: string) => void)("rpt_done0123456789abcd")}>
          Complete With Its Report
        </button>
        {onStartOver && <button onClick={onStartOver}>Start Over</button>}
        {lateConsent && <button onClick={() => setAsking((a) => !a)}>Name Given</button>}
        {asking && lateConsent?.(() => setAgreed(true))}
        {agreed && <p>Agreed</p>}
      </div>
    );
  },
}));

const pendingCompletion = {
  sessionId: "550e8400-e29b-41d4-a716-446655440000",
  email: "alice@example.com",
  firstName: "Alice",
  answers: { q1: "yes" },
  startedAt: "2026-04-05T10:00:00.000Z",
  durationMs: 5000,
  utmTracker: '{"utm_source":"google"}',
  currentIndex: 2,
  savedAt: "2026-04-05T10:05:00.000Z",
};

describe("SurveyPage", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    __resetSurveyConsentForTests();
    window.history.replaceState(null, "", "/survey");
    // Most tests here model a reader who already agreed for this run. The ones about the
    // consent gate itself remove this.
    localStorage.setItem(SURVEY_CONSENT_KEY, "2026-10-04T12:00:00.000Z");
  });

  afterEach(() => {
    cleanup();
  });

  it("shows the intro screen after hydration", async () => {
    render(<SurveyPage />);

    expect(
      await screen.findByRole("button", { name: /continue to survey introduction/i })
    ).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: /sexual archetypes/i })).toHaveLength(2);
  });

  describe("a reader who already finished in this tab", () => {
    // Submission clears the answers and the step key, and loadInitialStep()
    // reads only those two — so Back from the report landed on the intro, which
    // says "Let's prepare you well to discover your sexual archetypes". To
    // someone who had just answered every question that reads as losing all of
    // it. Four scanners reported it 24 times in 30 days; it was 69% of every
    // finding the pipeline produced, and the probe covering it never visited
    // the survey, so all of it was reported as passing.
    it("is not shown the intro", async () => {
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");

      render(<SurveyPage />);

      expect(await screen.findByRole("heading", { name: /already finished/i })).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /continue to survey introduction/i })
      ).not.toBeInTheDocument();
    });

    it("is offered their own report, not a restart", async () => {
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");

      render(<SurveyPage />);

      const cta = await screen.findByRole("link", { name: /open my report/i });
      expect(cta).toHaveAttribute("href", "/report/rpt_abc123");
    });

    // The EUR 1.99 page's Back loop (04.11): Back from the report landed here, and this button
    // went on top of it to the report again, round and round. It takes this screen's place now,
    // so the next Back goes further back. A new tab (a modifier or middle click) still opens one.
    it("opens the report in this screen's place", async () => {
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      const nav = captureNavigation();
      try {
        render(<SurveyPage />);
        const cta = await screen.findByRole("link", { name: /open my report/i });
        fireEvent.click(cta, { button: 0, ctrlKey: true });
        expect(nav.replaced, "a new tab is the browser's").toEqual([]);

        await userEvent.click(cta);
        expect(nav.replaced).toEqual(["/report/rpt_abc123"]);
        expect(nav.navigated).toEqual([]);
      } finally {
        nav.restore();
      }
    });

    it("can still choose to start a new one", async () => {
      // A screen with no way out is its own trap.
      const user = userEvent.setup();
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      render(<SurveyPage />);

      await user.click(await screen.findByRole("button", { name: /start a new one/i }));

      expect(
        await screen.findByRole("button", { name: /continue to survey introduction/i })
      ).toBeInTheDocument();
      expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBeNull();
    });

    it("starts a new submission when they go back to consent and agree again", async () => {
      // Round-9 audit: Back from the screens after submitting lands on consent, and
      // "I agree" opened a new run under the finished id, which the server answers with
      // the OLD submission. The same loss as "Start a new one" before #378.
      const user = userEvent.setup();
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      // The survey session key, as the probe verify-start-over-new-session.mjs seeds it.
      sessionStorage.setItem("loveiq-survey-session", "finished-run");
      sessionStorage.setItem(SURVEY_STEP_KEY, "5");
      render(<SurveyPage />);

      const agree = await screen.findByRole("button", { name: /i agree/i });
      for (const box of screen.getAllByRole("checkbox")) await user.click(box);
      await user.click(agree);

      expect(await screen.findByTestId("survey-engine", {}, { timeout: 1000 })).toBeInTheDocument();
      expect(sessionStorage.getItem("loveiq-survey-session")).toBeNull();
      expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBeNull();
    });

    it("starts a new submission when they go back and then forward onto the survey", async () => {
      // Round-10 audit: Forward remounts the survey through popstate and never passes
      // "I agree", so the finished id was reused.
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      sessionStorage.setItem("loveiq-survey-session", "finished-run");
      sessionStorage.setItem(SURVEY_STEP_KEY, "5");
      render(<SurveyPage />);
      await screen.findByRole("button", { name: /i agree/i });

      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 6 } }));
      });

      expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
      expect(sessionStorage.getItem("loveiq-survey-session")).toBeNull();
      expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBeNull();
    });

    it("shows the intro, not the retired report, on the way back from a new run", async () => {
      // Review on #393: the page kept the finished token it read on mount.
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      sessionStorage.setItem(SURVEY_STEP_KEY, "5");
      render(<SurveyPage />);
      await screen.findByRole("button", { name: /i agree/i });

      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 6 } }));
      });
      await screen.findByTestId("survey-engine");
      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
      });

      expect(
        await screen.findByRole("button", { name: /continue to survey introduction/i })
      ).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: /already finished/i })).not.toBeInTheDocument();
    });

    it("keeps a run it just finished when Back lands on a second survey entry", async () => {
      // Round-11 audit: a reload on the survey pushes a second entry for it, and Back from
      // the screens after submitting lands there, step 6 to step 6: no new run begins.
      localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "a" } }));
      render(<SurveyPage />);
      await screen.findByTestId("survey-engine");
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_just_finished");
      sessionStorage.setItem("loveiq-survey-session", "just-finished");

      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 6 } }));
      });

      expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBe("rpt_just_finished");
      expect(sessionStorage.getItem("loveiq-survey-session")).toBe("just-finished");
    });

    it("keeps a run it just submitted when the step back onto its questions comes after the submit", async () => {
      // Staging, 21 Dec: finishing steps the browser back onto the questions' first entry
      // (SurveyEngine), and the submit came back first. Its cleanup drops the run's consent, so
      // that pop, step 6 to step 6, opened the consent screen over the processing screen, and
      // its I agree forgot the report just made: "Haven't taken the test yet?".
      localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "a" } }));
      render(<SurveyPage />);
      await screen.findByTestId("survey-engine");
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_just_finished");
      clearPersistedSurveyState({ clearPendingCompletion: true, clearSurveySession: false });

      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 6 } }));
      });

      expect(screen.getByTestId("survey-engine")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /i agree/i })).not.toBeInTheDocument();
      expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBe("rpt_just_finished");
    });

    it("starts a new submission when a landing answer opens the survey after finishing", async () => {
      // Round-11 audit: the landing page's question saves an answer before /survey opens.
      // It now opens on consent (that run has not agreed yet), and agreeing starts it fresh.
      localStorage.removeItem(SURVEY_CONSENT_KEY);
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      sessionStorage.setItem("loveiq-survey-session", "finished-run");
      localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: 3 } }));
      render(<SurveyPage />);

      await agree();

      expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
      expect(sessionStorage.getItem("loveiq-survey-session")).toBeNull();
      expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBeNull();
    });

    it("leaves a pending completion's session alone", async () => {
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      sessionStorage.setItem("loveiq-survey-session", "pending-run");
      localStorage.setItem(PENDING_COMPLETION_KEY, JSON.stringify(pendingCompletion));
      render(<SurveyPage />);

      expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
      expect(sessionStorage.getItem("loveiq-survey-session")).toBe("pending-run");
    });

    it("keeps a mid-survey reader's session when they go back and forward", async () => {
      sessionStorage.setItem("loveiq-survey-session", "mid-run");
      sessionStorage.setItem(SURVEY_STEP_KEY, "5");
      render(<SurveyPage />);
      await screen.findByRole("button", { name: /i agree/i });

      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 6 } }));
      });

      expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
      expect(sessionStorage.getItem("loveiq-survey-session")).toBe("mid-run");
    });

    it("does not hijack a reader who still has answers", async () => {
      // Someone mid-survey belongs in the engine. The finished screen is only
      // for the case where the step logic would otherwise show the intro.
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "a" } }));

      render(<SurveyPage />);

      expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: /already finished/i })).not.toBeInTheDocument();
    });
  });

  it("transitions from the intro screen to the first slide", async () => {
    const user = userEvent.setup();

    render(<SurveyPage />);

    await user.click(
      await screen.findByRole("button", { name: /continue to survey introduction/i })
    );
    expect(
      await screen.findByRole("heading", { name: /quality in/i }, { timeout: 2000 })
    ).toBeInTheDocument();
    expect(screen.getByText("1 / 4")).toBeInTheDocument();
  });

  it("lets the user skip the slide sequence and go to consent", async () => {
    const user = userEvent.setup();

    render(<SurveyPage />);

    await user.click(
      await screen.findByRole("button", { name: /continue to survey introduction/i })
    );
    await screen.findByRole("heading", { name: /quality in/i }, { timeout: 2000 });

    await user.click(screen.getByRole("button", { name: /skip intro/i }));

    expect(await screen.findByRole("heading", { name: /before we begin/i })).toBeInTheDocument();
  });

  it("requires both consent checkboxes before entering the survey engine", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(SURVEY_STEP_KEY, "5");

    render(<SurveyPage />);

    const agreeButton = await screen.findByRole("button", { name: /i agree/i });
    const checkboxes = screen.getAllByRole("checkbox");

    expect(agreeButton).toBeDisabled();

    await user.click(checkboxes[0]);
    expect(agreeButton).toBeDisabled();

    await user.click(checkboxes[1]);
    expect(agreeButton).toBeEnabled();

    await user.click(agreeButton);
    expect(await screen.findByTestId("survey-engine", {}, { timeout: 1000 })).toBeInTheDocument();
  });

  it("takes Enter as I agree once both boxes are ticked, and as a tick before that", async () => {
    // A click leaves focus on the box: after ticking both with the mouse, Enter unticked
    // the last one (Marcus, 20.10). Space still ticks and unticks.
    const user = userEvent.setup();
    sessionStorage.setItem(SURVEY_STEP_KEY, "5");
    render(<SurveyPage />);
    const agreeButton = await screen.findByRole("button", { name: /i agree/i });
    const [age, terms] = screen.getAllByRole("checkbox");

    await user.click(age!);
    terms!.focus();
    await user.keyboard("{Enter}");
    expect(terms).toHaveAttribute("aria-checked", "true");
    await user.keyboard(" ");
    expect(terms).toHaveAttribute("aria-checked", "false");
    expect(agreeButton).toBeDisabled();

    await user.click(terms!);
    expect(terms).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(terms).toHaveAttribute("aria-checked", "true");
    expect(await screen.findByTestId("survey-engine", {}, { timeout: 1000 })).toBeInTheDocument();
  });

  /**
   * A disabled button cannot explain itself: it takes no pointer events, so
   * there is no hover, no click, nothing. On production 22 people tapped this
   * button while it was disabled in 30 days and 3 never got past the screen —
   * a hard stop at the entrance to the funnel. The checkboxes sit above it and
   * the cookie banner covers the lower one on a Pixel 7 and both on an iPhone
   * SE, so they could not see what was missing.
   */
  it("says why the agree button is not working, and stops once it is", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(SURVEY_STEP_KEY, "5");

    render(<SurveyPage />);

    const agreeButton = await screen.findByRole("button", { name: /i agree/i });
    const checkboxes = screen.getAllByRole("checkbox");

    expect(agreeButton).toBeDisabled();
    expect(screen.getByText(/tick both boxes above to continue/i)).toBeInTheDocument();

    // Still blocked on one box: the reason must still be shown.
    await user.click(checkboxes[0]);
    expect(screen.getByText(/tick both boxes above to continue/i)).toBeInTheDocument();

    // Not nagging once there is nothing to fix.
    await user.click(checkboxes[1]);
    expect(agreeButton).toBeEnabled();
    expect(screen.queryByText(/tick both boxes above to continue/i)).not.toBeInTheDocument();
  });

  it("announces the reason to a screen reader, not just sighted readers", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(SURVEY_STEP_KEY, "5");
    render(<SurveyPage />);
    const hint = await screen.findByText(/tick both boxes above to continue/i);
    expect(hint).toHaveAttribute("aria-live", "polite");

    /**
     * The button must POINT AT the reason, not merely sit above it. This is
     * what a screen reader reads when the disabled button takes focus, and it
     * is also how verify-dead-click-target.mjs tells a dead end apart from a
     * control that is blocked but explains itself — without it that probe
     * reports this correct behaviour as a defect on every run, and D1 is in
     * AUTO_PR_CRITERIA, so it would open a draft PR against it.
     */
    const agreeButton = screen.getByRole("button", { name: /i agree/i });
    expect(agreeButton).toHaveAttribute("aria-describedby", hint.id);
    expect(hint.id).toBeTruthy();

    // ...and stops pointing once there is nothing to explain.
    const checkboxes = screen.getAllByRole("checkbox");
    await user.click(checkboxes[0]);
    await user.click(checkboxes[1]);
    expect(agreeButton).not.toHaveAttribute("aria-describedby");
  });

  it("restores the consent screen from session storage", async () => {
    sessionStorage.setItem(SURVEY_STEP_KEY, "5");

    render(<SurveyPage />);

    expect(await screen.findByRole("heading", { name: /before we begin/i })).toBeInTheDocument();
  });

  // Regression, 2026-09-14: "Return to site" was wired `onClick={onReturn}`,
  // so React handed handleReturn the MouseEvent as its `clearAnswers`
  // argument. Being truthy, it wiped the saved answers and sent the user to
  // the token-less /report ("Can't find your report") instead of the site
  // root. The prop was typed `() => void`, which hid it from the compiler.
  it.each([
    ["the site root", null, "/"],
    // proxy.ts would send a reload of "/" back here (Firefox), or the browser's Back to it (Safari).
    ["the page it skipped, for that half", "lp_skipped", SKIPPED_WAY_BACK],
    ["it, for the version with no wizard either", "lp_wizard_skipped", SKIPPED_WAY_BACK],
  ])("returns to %s from consent without wiping answers", async (_, half, home) => {
    if (half) document.cookie = `__liq_lv=${half}; path=/`;
    sessionStorage.setItem(SURVEY_STEP_KEY, "5");
    localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "yes" } }));

    const original = Object.getOwnPropertyDescriptor(window, "location");
    const navigated: string[] = [];
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        get href() {
          return "/survey";
        },
        set href(value: string) {
          navigated.push(value);
        },
      },
    });

    try {
      render(<SurveyPage />);
      await userEvent.click(await screen.findByRole("button", { name: /return to site/i }));

      expect(navigated).toEqual([home]);
      expect(localStorage.getItem(ANSWERS_STORAGE_KEY)).not.toBeNull();
    } finally {
      if (original) Object.defineProperty(window, "location", original);
      document.cookie = "__liq_lv=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    }
  });

  // Regression, 2026-10-04: a reload restores the step onto the entry it was saved from,
  // and pushing a second copy buried the questions' own entry, so the first Back after a
  // reload did nothing.
  it("does not stack a second history entry for the step a reload restores", async () => {
    window.history.replaceState({ surveyStep: 6, surveyQuestion: 3 }, "", "/survey");
    sessionStorage.setItem(SURVEY_STEP_KEY, "6");
    localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "yes" } }));
    const push = vi.spyOn(window.history, "pushState");
    try {
      render(<SurveyPage />);
      await screen.findByTestId("survey-engine");
      expect(push).not.toHaveBeenCalled();
    } finally {
      push.mockRestore();
    }
  });

  it("still pushes the entry when it arrives at a step from elsewhere", async () => {
    sessionStorage.setItem(SURVEY_STEP_KEY, "6");
    localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "yes" } }));
    const push = vi.spyOn(window.history, "pushState");
    try {
      render(<SurveyPage />);
      await screen.findByTestId("survey-engine");
      expect(push).toHaveBeenCalledWith(expect.objectContaining({ surveyStep: 6 }), "");
    } finally {
      push.mockRestore();
    }
  });

  /** Where the page sends the reader: `navigated` adds a history entry, `replaced` takes this one's place. */
  function captureNavigation() {
    const original = Object.getOwnPropertyDescriptor(window, "location");
    const navigated: string[] = [];
    const replaced: string[] = [];
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        get href() {
          return "/survey";
        },
        set href(value: string) {
          navigated.push(value);
        },
        replace(value: string) {
          replaced.push(value);
        },
      },
    });
    return {
      navigated,
      replaced,
      restore: () => original && Object.defineProperty(window, "location", original),
    };
  }

  // Regression, 2026-10-03: the failed-submission screen's Start Over took the success
  // path with the click event as the report token, so it wiped the answers and opened
  // /report/[object Object]. A reader whose submission kept failing had to redo all
  // 57 questions after a "Can't find your report" detour.
  it("Start Over discards the failed run and reopens the survey", async () => {
    sessionStorage.setItem(SURVEY_STEP_KEY, "6");
    localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "yes" } }));
    localStorage.setItem(PENDING_COMPLETION_KEY, JSON.stringify(pendingCompletion));
    const nav = captureNavigation();
    try {
      render(<SurveyPage />);
      await userEvent.click(await screen.findByRole("button", { name: /start over/i }));

      expect(nav.navigated).toEqual(["/survey"]);
      expect(localStorage.getItem(ANSWERS_STORAGE_KEY)).toBeNull();
      expect(localStorage.getItem(PENDING_COMPLETION_KEY)).toBeNull();
    } finally {
      nav.restore();
    }
  });

  it("never uses a click event as the report token", async () => {
    sessionStorage.setItem(SURVEY_STEP_KEY, "6");
    localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "yes" } }));
    const nav = captureNavigation();
    try {
      render(<SurveyPage />);
      await userEvent.click(await screen.findByRole("button", { name: /complete survey/i }));

      expect(nav.replaced).toEqual(["/report"]);
    } finally {
      nav.restore();
    }
  });

  // Regression, 04.11 (the EUR 1.99 page's Back loop): the report opened on top of the survey,
  // so Back from it found the survey's "You've already finished", whose button led straight
  // back. It takes the survey's place now. Older survey entries stay (iPhone Safari keeps them),
  // which the report's own Back catch answers (gate/useGateBack.ts).
  it("opens the finished run's report in the survey's place", async () => {
    sessionStorage.setItem(SURVEY_STEP_KEY, "6");
    localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "yes" } }));
    const nav = captureNavigation();
    try {
      render(<SurveyPage />);
      await userEvent.click(
        await screen.findByRole("button", { name: /complete with its report/i })
      );

      expect(nav.replaced).toEqual(["/report/rpt_done0123456789abcd"]);
      expect(nav.navigated).toEqual([]);
    } finally {
      nav.restore();
    }
  });

  it("restores the survey engine when answers exist in local storage", async () => {
    localStorage.setItem(
      ANSWERS_STORAGE_KEY,
      JSON.stringify({
        answers: { q1: "yes" },
        currentIndex: 1,
        startedAt: "2026-04-05T10:00:00.000Z",
      })
    );

    render(<SurveyPage />);

    expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
  });

  it("restores the survey engine when a pending completion exists", async () => {
    localStorage.setItem(PENDING_COMPLETION_KEY, JSON.stringify(pendingCompletion));

    render(<SurveyPage />);

    expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
  });

  /**
   * A preview link that names another version than the run in this tab (previewReplacesRun) begins
   * a new run, as Start over does: version A's last screen is past the end of version B's, and the
   * survey opened its pre-report with nothing submitted (staging, 21 Dec).
   */
  describe("a preview link of another version", () => {
    beforeEach(() => {
      localStorage.setItem(
        ANSWERS_STORAGE_KEY,
        JSON.stringify({
          answers: { "10003": 4, "00000": "sam@example.com", "16015": "16015_2" },
          currentIndex: 62, // version A's last screen, the name
          startedAt: "2026-12-21T09:00:00.000Z",
          prefilled: [],
          orderArm: "survey2",
          detailsArm: "a",
          rewardsArm: "on",
        })
      );
      sessionStorage.setItem(SURVEY_STEP_KEY, "6");
      window.history.replaceState(null, "", "/survey?order=survey2&details=b&rewards=on");
    });

    it("begins a new run instead of resuming the other version's", async () => {
      render(<SurveyPage survey2 details="b" rewards="on" />);

      await waitFor(() => expect(localStorage.getItem(ANSWERS_STORAGE_KEY)).toBeNull());
      expect(screen.queryByTestId("survey-engine")).toBeNull();
      expect(localStorage.getItem(SURVEY_CONSENT_KEY)).toBeNull();
    });

    it("resumes the run when the link names its own version", async () => {
      window.history.replaceState(null, "", "/survey?order=survey2&details=a&rewards=on");
      render(<SurveyPage survey2 details="a" rewards="on" />);

      expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem(ANSWERS_STORAGE_KEY)!).currentIndex).toBe(62);
    });

    it("does not offer the other version's finished run in its place", async () => {
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      render(<SurveyPage survey2 details="b" rewards="on" />);

      await waitFor(() => expect(localStorage.getItem(ANSWERS_STORAGE_KEY)).toBeNull());
      expect(screen.queryByRole("heading", { name: /already finished/i })).toBeNull();
      expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBeNull();
    });
  });

  /**
   * The third version of "Skip the landing page" (Mark, 30 Dec 2026: "skip the entire pre-survey
   * wizard, dive into the first question and after asking the name, we show the consent page").
   * The questions are its only step; they ask for the consent themselves (SurveyEngine).
   */
  describe("the version that skips the wizard", () => {
    beforeEach(() => {
      localStorage.removeItem(SURVEY_CONSENT_KEY);
    });

    it("opens on the questions, before any consent", async () => {
      render(<SurveyPage survey2 skipsWizard />);

      expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /i agree/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/skip intro/i)).not.toBeInTheDocument();
      expect(localStorage.getItem(SURVEY_CONSENT_KEY)).toBeNull();
    });

    it("takes the arrival's own history entry, so Back from question 1 leaves the site", async () => {
      window.history.replaceState({ __NA: true }, "", "/survey");
      const push = vi.spyOn(window.history, "pushState");
      try {
        render(<SurveyPage survey2 skipsWizard />);
        await screen.findByTestId("survey-engine");
        expect(push).not.toHaveBeenCalled();
        expect(window.history.state).toEqual({ __NA: true, surveyStep: 6 });
      } finally {
        push.mockRestore();
      }
    });

    it("resumes a run where it was, with no consent page in front of it", async () => {
      localStorage.setItem(
        ANSWERS_STORAGE_KEY,
        JSON.stringify({ answers: { "10003": 4 }, currentIndex: 1 })
      );
      render(<SurveyPage survey2 skipsWizard />);

      expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
      expect(JSON.parse(localStorage.getItem(ANSWERS_STORAGE_KEY)!).answers).toEqual({
        "10003": 4,
      });
    });

    it("asks a run not begun for its own consent, whatever an earlier one left", async () => {
      localStorage.setItem(SURVEY_CONSENT_KEY, "2026-12-01T09:00:00.000Z");
      render(<SurveyPage survey2 skipsWizard />);

      await screen.findByTestId("survey-engine");
      expect(localStorage.getItem(SURVEY_CONSENT_KEY)).toBeNull();
    });

    it("keeps the consent a run in progress already gave", async () => {
      localStorage.setItem(SURVEY_CONSENT_KEY, "2026-12-01T09:00:00.000Z");
      localStorage.setItem(
        ANSWERS_STORAGE_KEY,
        JSON.stringify({ answers: { "10003": 4 }, currentIndex: 1 })
      );
      render(<SurveyPage survey2 skipsWizard />);

      await screen.findByTestId("survey-engine");
      expect(localStorage.getItem(SURVEY_CONSENT_KEY)).toBe("2026-12-01T09:00:00.000Z");
    });

    it("keeps it for a run under way in another tab, when a tab that finished one is reloaded", async () => {
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      sessionStorage.setItem(SURVEY_STEP_KEY, "0");
      localStorage.setItem(SURVEY_CONSENT_KEY, "2026-12-01T09:00:00.000Z");
      localStorage.setItem(
        ANSWERS_STORAGE_KEY,
        JSON.stringify({ answers: { "10003": 4 }, currentIndex: 1 })
      );
      render(<SurveyPage survey2 skipsWizard />);

      await screen.findByRole("heading", { name: /already finished/i });
      expect(localStorage.getItem(SURVEY_CONSENT_KEY)).toBe("2026-12-01T09:00:00.000Z");
    });

    it("still says so when this tab just finished, and starts a new run on its questions", async () => {
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      sessionStorage.setItem("loveiq-survey-session", "finished-run");
      render(<SurveyPage survey2 skipsWizard />);

      expect(await screen.findByRole("heading", { name: /already finished/i })).toBeInTheDocument();
      expect(screen.queryByTestId("survey-engine")).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: /start a new one/i }));

      expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
      expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBeNull();
      expect(sessionStorage.getItem("loveiq-survey-session")).not.toBe("finished-run");
    });

    it("never goes to the wizard on the phone's Back, nor off the finished screen", async () => {
      const pop = (state: unknown) =>
        act(() => {
          window.dispatchEvent(new PopStateEvent("popstate", { state }));
        });
      const first = render(<SurveyPage survey2 skipsWizard />);
      await screen.findByTestId("survey-engine");
      for (const state of [null, { surveyStep: 2 }, { surveyStep: 5 }, { surveyStep: 6 }]) {
        pop(state);
        expect(screen.getByTestId("survey-engine")).toBeInTheDocument();
      }
      first.unmount();

      sessionStorage.clear();
      sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
      render(<SurveyPage survey2 skipsWizard />);
      await screen.findByRole("heading", { name: /already finished/i });
      pop({ surveyStep: 6, surveyQuestion: 3 });
      expect(screen.getByRole("heading", { name: /already finished/i })).toBeInTheDocument();
      expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBe("rpt_abc123");
    });

    it("gives the questions the consent page to show after the name", async () => {
      render(<SurveyPage survey2 skipsWizard />);
      await screen.findByTestId("survey-engine");

      await userEvent.click(screen.getByRole("button", { name: "Name Given" }));
      expect(screen.getByText(/I agree that LoveIQ uses my answers/)).toBeInTheDocument();
      await agree();

      expect(await screen.findByText("Agreed")).toBeInTheDocument();
    });

    it("does not agree for a reader who went Back as the page was closing", async () => {
      render(<SurveyPage survey2 skipsWizard />);
      await screen.findByTestId("survey-engine");
      await userEvent.click(screen.getByRole("button", { name: "Name Given" }));
      await agree();
      await userEvent.click(screen.getByRole("button", { name: "Name Given" }));

      await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
      expect(screen.queryByText("Agreed")).not.toBeInTheDocument();
    });

    it("leads back to the site from that page, keeping the answers", async () => {
      localStorage.setItem(
        ANSWERS_STORAGE_KEY,
        JSON.stringify({ answers: { "10003": 4 }, currentIndex: 1 })
      );
      const nav = captureNavigation();
      try {
        render(<SurveyPage survey2 skipsWizard />);
        await screen.findByTestId("survey-engine");
        await userEvent.click(screen.getByRole("button", { name: "Name Given" }));
        await userEvent.click(screen.getByRole("button", { name: /return to site/i }));
        expect(nav.navigated).toEqual(["/"]);
        expect(localStorage.getItem(ANSWERS_STORAGE_KEY)).toContain("10003");
      } finally {
        nav.restore();
      }
    });

    it("changes nothing for the other versions: their consent comes first", async () => {
      localStorage.setItem(SURVEY_CONSENT_KEY, "2026-12-01T09:00:00.000Z");
      localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { "10003": 4 } }));
      render(<SurveyPage survey2 />);

      await screen.findByTestId("survey-engine");
      expect(screen.queryByRole("button", { name: "Name Given" })).not.toBeInTheDocument();
    });

    // Mark and Marcus open the versions one after the other in one browser: a run that agreed on
    // the wizard's consent page would be resumed, and never asked again after the name.
    describe("a check of it (?variant=) in a browser that began another version", () => {
      const begun = (answers: Record<string, unknown>) => {
        localStorage.setItem(SURVEY_CONSENT_KEY, "2027-01-01T09:00:00.000Z");
        localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers, currentIndex: 1 }));
        sessionStorage.setItem(SURVEY_STEP_KEY, "6");
        window.history.replaceState(null, "", "/survey?variant=lp_wizard_skipped&lp=skipped");
      };

      it("begins a new run", async () => {
        begun({ "10003": 4 });
        render(<SurveyPage survey2 skipsWizard />);

        await screen.findByTestId("survey-engine");
        expect(localStorage.getItem(ANSWERS_STORAGE_KEY)).toBeNull();
        expect(localStorage.getItem(SURVEY_CONSENT_KEY)).toBeNull();
      });

      it("resumes one that agreed after giving its name, as this version asks", async () => {
        begun({ "10003": 4, "00001": "Sam" });
        render(<SurveyPage survey2 skipsWizard />);

        await screen.findByTestId("survey-engine");
        expect(localStorage.getItem(ANSWERS_STORAGE_KEY)).toContain("Sam");
        expect(localStorage.getItem(SURVEY_CONSENT_KEY)).toBeTruthy();
      });

      it("never replaces a reader's run: theirs has no such address", async () => {
        begun({ "10003": 4 });
        window.history.replaceState(null, "", "/survey");
        render(<SurveyPage survey2 skipsWizard />);

        await screen.findByTestId("survey-engine");
        expect(localStorage.getItem(ANSWERS_STORAGE_KEY)).toContain("10003");
      });
    });
  });
});

async function agree() {
  const user = userEvent.setup();
  const agreeButton = await screen.findByRole("button", { name: /i agree/i });
  for (const box of screen.getAllByRole("checkbox")) await user.click(box);
  await user.click(agreeButton);
}

describe("SurveyPage — a visitor who paid before the survey (pay to start)", () => {
  const journey = { kind: "pay_to_start" as const, paid: true };

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    __resetSurveyConsentForTests();
    window.history.replaceState(null, "", "/survey");
    localStorage.setItem(SURVEY_CONSENT_KEY, "2026-10-04T12:00:00.000Z");
  });

  afterEach(() => {
    cleanup();
  });

  /** Capture where the page sends the reader. */
  function captureNavigation(): { navigated: string[]; restore: () => void } {
    const original = Object.getOwnPropertyDescriptor(window, "location");
    const navigated: string[] = [];
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        get href() {
          return "/survey";
        },
        set href(value: string) {
          navigated.push(value);
        },
      },
    });
    return {
      navigated,
      restore: () => {
        if (original) Object.defineProperty(window, "location", original);
      },
    };
  }

  it("starts their paid survey even when this tab finished a free one", async () => {
    sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_free_run");
    render(<SurveyPage journey={journey} />);
    expect(
      await screen.findByRole("button", { name: /continue to survey introduction/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /already finished/i })).not.toBeInTheDocument();
    expect(sessionStorage.getItem(COMPLETED_REPORT_KEY)).toBeNull();
  });

  // Pay to start is retired (27 Nov 2026): its offer pages send visitors to /survey, where the
  // buyer's cookie reopened this survey, so the way out leads home, as everyone's does.
  it("leads the way out home, not to the retired page they paid on", async () => {
    sessionStorage.setItem(SURVEY_STEP_KEY, "5");
    const nav = captureNavigation();
    try {
      render(<SurveyPage journey={journey} />);
      await userEvent.click(await screen.findByRole("button", { name: /return to site/i }));
      expect(nav.navigated).toEqual(["/"]);
    } finally {
      nav.restore();
    }
  });

  it("leaves the survey for home from the questions too", async () => {
    localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "yes" } }));
    sessionStorage.setItem(SURVEY_STEP_KEY, "6");
    const nav = captureNavigation();
    try {
      render(<SurveyPage journey={journey} />);
      await userEvent.click(await screen.findByRole("button", { name: "Exit Survey" }));
      expect(nav.navigated).toEqual(["/"]);
    } finally {
      nav.restore();
    }
  });

  it("keeps everyone else's finished screen and way out", async () => {
    sessionStorage.setItem(COMPLETED_REPORT_KEY, "rpt_abc123");
    render(<SurveyPage journey={null} />);
    expect(await screen.findByRole("heading", { name: /already finished/i })).toBeInTheDocument();
  });
});

describe("SurveyPage — consent comes before any question", () => {
  // Regression, 2026-10-04: the homepage question card saves its answer, and /survey opened
  // straight onto question 1, past the 18+ / terms / sensitive-data screen, while the server
  // stamps consent on every submission.
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    __resetSurveyConsentForTests();
    window.history.replaceState(null, "", "/survey");
  });
  afterEach(() => {
    cleanup();
  });

  it("opens the consent screen, not the questions, after the homepage card", async () => {
    saveLandingPrefill(LANDING_PREFILL_QID, 4);
    render(<SurveyPage />);

    expect(await screen.findByRole("button", { name: /i agree/i })).toBeInTheDocument();
    expect(screen.queryByTestId("survey-engine")).not.toBeInTheDocument();
  });

  it("opens the questions once the reader agrees, keeping the card's answer", async () => {
    saveLandingPrefill(LANDING_PREFILL_QID, 4);
    render(<SurveyPage />);

    await agree();

    expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(ANSWERS_STORAGE_KEY) ?? "{}").answers).toEqual(
      expect.objectContaining({ [LANDING_PREFILL_QID]: 4 })
    );
    expect(localStorage.getItem(SURVEY_CONSENT_KEY)).toBeTruthy();
  });

  it("asks again when the homepage card starts a new run after a consent with no answers", async () => {
    // Agreed, then left before answering (or someone else on this device): the card's
    // fresh draft is a new run, and that consent was not given for it.
    localStorage.setItem(SURVEY_CONSENT_KEY, "2026-10-01T09:00:00.000Z");
    saveLandingPrefill(LANDING_PREFILL_QID, 4);
    render(<SurveyPage />);

    expect(await screen.findByRole("button", { name: /i agree/i })).toBeInTheDocument();
    expect(screen.queryByTestId("survey-engine")).not.toBeInTheDocument();
  });

  it("keeps the consent of a run in progress when the card adds its answer to it", async () => {
    localStorage.setItem(SURVEY_CONSENT_KEY, "2026-10-01T09:00:00.000Z");
    localStorage.setItem(
      ANSWERS_STORAGE_KEY,
      JSON.stringify({ answers: { "00001": "Sam" }, currentIndex: 1 })
    );
    saveLandingPrefill(LANDING_PREFILL_QID, 4);
    render(<SurveyPage />);

    expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
  });

  it("shows consent on a refresh of the questions when this run never agreed", async () => {
    sessionStorage.setItem(SURVEY_STEP_KEY, "6");
    localStorage.setItem(ANSWERS_STORAGE_KEY, JSON.stringify({ answers: { q1: "yes" } }));
    render(<SurveyPage />);

    expect(await screen.findByRole("button", { name: /i agree/i })).toBeInTheDocument();
    expect(screen.queryByTestId("survey-engine")).not.toBeInTheDocument();
  });

  it("asks for consent before the retry screen of a run that never agreed", async () => {
    localStorage.setItem(PENDING_COMPLETION_KEY, JSON.stringify(pendingCompletion));
    render(<SurveyPage />);

    await agree();

    expect(await screen.findByTestId("survey-engine")).toBeInTheDocument();
  });

  it("does not let Forward onto the questions skip consent", async () => {
    sessionStorage.setItem(SURVEY_STEP_KEY, "5");
    render(<SurveyPage />);
    await screen.findByRole("button", { name: /i agree/i });

    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 6 } }));
    });

    expect(screen.getByRole("button", { name: /i agree/i })).toBeInTheDocument();
    expect(screen.queryByTestId("survey-engine")).not.toBeInTheDocument();
  });
});

/**
 * The intro's cards record themselves in funnel_event (AP-Analytics' intro table): each card
 * when shown, Back from it, and Skip Intro on the slide it was pressed on. Only with the
 * visitor cookie, which exists once the cookie banner is accepted.
 */
describe("SurveyPage — the intro's own records", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  const sent = () =>
    fetchSpy.mock.calls
      .filter(([url]) => url === "/api/funnel-event")
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)).event as string);

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    __resetSurveyConsentForTests();
    __resetFunnelPingsForTests();
    window.history.replaceState(null, "", "/survey");
    localStorage.setItem(SURVEY_CONSENT_KEY, "2026-10-04T12:00:00.000Z");
    document.cookie = "__liq_vid=11111111-1111-4111-8111-111111111111; path=/";
    document.cookie = "__csrf=test-token; path=/";
    Object.defineProperty(navigator, "sendBeacon", { value: undefined, configurable: true });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  });

  afterEach(() => {
    cleanup();
    fetchSpy.mockRestore();
    document.cookie = "__liq_vid=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  });

  it("records the intro, the slide reached, Skip Intro on that slide, and the consent", async () => {
    const user = userEvent.setup();
    render(<SurveyPage />);
    await user.click(
      await screen.findByRole("button", { name: /continue to survey introduction/i })
    );
    await screen.findByRole("heading", { name: /quality in/i }, { timeout: 2000 });
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    await screen.findByRole("heading", { name: /before we begin/i });

    expect(sent()).toEqual(["intro_view", "intro_slide_1", "intro_skip_1", "consent_view"]);
  });

  it("records Back from a slide, and the browser's Back from slide 1 and the consent", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(SURVEY_STEP_KEY, "2");
    render(<SurveyPage />);
    await screen.findByRole("heading", { name: /judgment-free zone/i });
    await user.click(screen.getByRole("button", { name: /go to previous slide/i }));
    await screen.findByRole("heading", { name: /quality in/i });
    // The slide's record is sent from an effect, which can run just after its heading shows
    // (on a slow runner, after the test's next step): press Back once it is sent, as a person
    // who saw the slide would. A Back before it is the next test's case.
    await waitFor(() => expect(sent()).toContain("intro_slide_1"));

    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 0 } }));
    });
    await screen.findByRole("button", { name: /continue to survey introduction/i });

    await waitFor(() =>
      expect(sent()).toEqual([
        "intro_slide_2",
        "intro_back_2",
        "intro_slide_1",
        "intro_back_1",
        // Back on the intro: it records its view as it shows.
        "intro_view",
      ])
    );
  });

  it("records the browser's Back from a slide the moment it shows, before its effects run", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(SURVEY_STEP_KEY, "2");
    render(<SurveyPage />);
    await screen.findByRole("heading", { name: /judgment-free zone/i });
    // A mutation observer runs right after React puts slide 1 on screen, before that
    // render's passive effects: Back there once read the step before it, slide 2.
    const observer = new MutationObserver(() => {
      if (!screen.queryByRole("heading", { name: /quality in/i })) return;
      observer.disconnect();
      window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 0 } }));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    await user.click(screen.getByRole("button", { name: /go to previous slide/i }));
    await screen.findByRole("button", { name: /continue to survey introduction/i });

    await waitFor(() => expect(sent()).toContain("intro_back_1"));
  });

  it("records the browser's Back from the consent, and each step once a page", async () => {
    sessionStorage.setItem(SURVEY_STEP_KEY, "5");
    render(<SurveyPage />);
    await screen.findByRole("heading", { name: /before we begin/i });

    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 4 } }));
    });
    await screen.findByRole("heading", { name: /how the test works/i });
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: { surveyStep: 5 } }));
    });
    await screen.findByRole("heading", { name: /before we begin/i });

    // Forward onto the consent again is no Back, and its view was sent already.
    expect(sent()).toEqual(["consent_view", "consent_back", "intro_slide_4"]);
  });

  it("records no Back from slide 1's hidden button, which a keyboard can still reach", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(SURVEY_STEP_KEY, "1");
    render(<SurveyPage />);
    await screen.findByRole("heading", { name: /quality in/i });
    await user.click(screen.getByRole("button", { name: /go to previous slide/i }));
    await new Promise((r) => setTimeout(r, 250));

    expect(screen.getByRole("heading", { name: /quality in/i })).toBeInTheDocument();
    expect(sent()).toEqual(["intro_slide_1"]);
  });

  it("records a visitor who declined cookies too, under this page's own id, stored nowhere", async () => {
    document.cookie = "__liq_vid=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    const user = userEvent.setup();
    render(<SurveyPage />);
    await user.click(
      await screen.findByRole("button", { name: /continue to survey introduction/i })
    );
    await screen.findByRole("heading", { name: /quality in/i }, { timeout: 2000 });
    // The slide's record is sent from an effect, which can run just after its heading shows.
    await waitFor(() => expect(sent()).toEqual(["intro_view", "intro_slide_1"]));
    const ids = fetchSpy.mock.calls
      .filter(([url]) => url === "/api/funnel-event")
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)).visitor_id as string);
    // One id for the page's steps, a UUID, and no cookie or storage written for it.
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(document.cookie).not.toContain(ids[0]);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(ids[0]);
  });
});

/**
 * Nothing on the intro's slides may move past the consent: Skip Intro lands on it, and a
 * Continue already under way must not carry on from there onto the questions unagreed.
 */
describe("SurveyPage — no way past the consent unagreed", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    __resetSurveyConsentForTests();
    __resetFunnelPingsForTests();
    window.history.replaceState(null, "", "/survey");
    sessionStorage.setItem(SURVEY_STEP_KEY, "2");
  });
  afterEach(() => cleanup());

  const settle = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });

  it("Enter on a focused Skip Intro stops on the consent", async () => {
    const user = userEvent.setup();
    render(<SurveyPage />);
    (await screen.findByRole("button", { name: /skip intro/i })).focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("heading", { name: /before we begin/i });
    await settle();
    expect(screen.getByRole("heading", { name: /before we begin/i })).toBeInTheDocument();
    expect(screen.queryByTestId("survey-engine")).not.toBeInTheDocument();
  });

  it("Skip Intro within a Continue's 200 ms stops on the consent", async () => {
    const user = userEvent.setup();
    render(<SurveyPage />);
    const [next] = await screen.findAllByRole("button", { name: /continue to next slide/i });
    await user.click(next!);
    await user.click(screen.getByRole("button", { name: /skip intro/i }));
    await settle();
    expect(screen.getByRole("heading", { name: /before we begin/i })).toBeInTheDocument();
    expect(screen.queryByTestId("survey-engine")).not.toBeInTheDocument();
  });

  it("Enter on a focused Back goes back one slide", async () => {
    const user = userEvent.setup();
    render(<SurveyPage />);
    await screen.findByRole("heading", { name: /judgment-free zone/i });
    screen.getByRole("button", { name: /go to previous slide/i }).focus();
    await user.keyboard("{Enter}");
    await settle();
    expect(screen.getByRole("heading", { name: /quality in/i })).toBeInTheDocument();
  });
});
