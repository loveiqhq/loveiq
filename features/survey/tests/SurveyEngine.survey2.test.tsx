// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * Survey 2.0 in the real question screen, with the real question data: 16016 asked on two
 * screens (the areas, then the topics inside them), and new areas dropping the topics outside
 * them from the draft.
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
  // Version A of the last questions asks the email on a screen of its own, which sends the email
  // question's exposure as every run that sees the question does.
  setEmailQuestionArm: vi.fn(),
  trackExperimentExposure: vi.fn(),
}));
const run = vi.hoisted(() => ({
  submit: vi.fn(),
  clear: vi.fn(),
  status: "idle" as "idle" | "error",
  errorKind: null as string | null,
}));
vi.mock("@features/survey/ui/hooks/useSubmitSurvey", () => ({
  useSubmitSurvey: () => ({
    submit: run.submit,
    retryPending: vi.fn(),
    clearPendingCompletion: run.clear,
    status: run.status,
    errorKind: run.errorKind,
    hasPendingCompletion: false,
  }),
}));
// The animated steps after the last screen, as the classic engine test stands them in.
vi.mock("@features/survey/ui/ProcessingSequence", () => ({
  default: ({ onComplete }: { onComplete: () => void }) => (
    <button onClick={onComplete}>Finish Processing</button>
  ),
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
import { askedScreens, orderAskedQuestions } from "@features/survey/ui/questionOrder";
import { trackSurveySheetClosed } from "@features/analytics/client";
import { SURVEY_SESSION_KEY } from "@features/survey/ui/hooks/surveySession";
import { optInLabels } from "@features/survey/survey2/details";

const SCREENS = askedScreens(surveyQuestions, "survey2", []);
const at = (qId: string) => SCREENS.findIndex((q) => q.qId === qId);
const DATING = "Dating & Finding Love";
const WORK = "Work, Purpose & Money";
const STUCK = "Feeling stuck in your career";

const draft = () =>
  JSON.parse(localStorage.getItem("loveiq-survey-answers") ?? "{}") as {
    answers: Record<string, unknown>;
  };

beforeEach(() => {
  // jsdom draws no layout: the country search scrolls its highlighted option into view.
  Element.prototype.scrollIntoView = vi.fn();
  sessionStorage.setItem(SURVEY_SESSION_KEY, "00000000-0000-4000-8000-000000000001");
  localStorage.setItem(
    "loveiq-survey-answers",
    JSON.stringify({
      answers: {},
      currentIndex: at("16016a"),
      startedAt: new Date().toISOString(),
      prefilled: [],
      orderArm: "survey2",
    })
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

// Every new survey is Survey 2.0 since it won its test (17 Dec 2026). The two session ids drew one
// half each while the test ran: neither decides anything now.
describe("a fresh run", () => {
  const firstOf = (arm: "variant" | "survey2") => orderAskedQuestions(surveyQuestions, arm)[0]!;

  it.each(["00000000-0000-4000-8000-000000000000", "00000000-0000-4000-8000-000000000001"])(
    "is asked Survey 2.0 with the switch on, session %s",
    async (session) => {
      localStorage.removeItem("loveiq-survey-answers");
      sessionStorage.setItem(SURVEY_SESSION_KEY, session);
      render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
      expect(
        await screen.findByRole("heading", { name: firstOf("survey2").question })
      ).toBeInTheDocument();
    }
  );

  it("is asked the classic survey with the switch off", async () => {
    localStorage.removeItem("loveiq-survey-answers");
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} />);
    expect(
      await screen.findByRole("heading", { name: firstOf("variant").question })
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: firstOf("survey2").question })).toBeNull();
  });
});

describe("Survey 2.0's two 16016 screens", () => {
  it("asks the areas, then only the topics inside them", async () => {
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    await screen.findByText(
      "Beyond sex, which areas would you most like to understand about yourself?"
    );
    await user.click(screen.getByText(DATING));
    await user.click(screen.getByText(WORK));
    await user.click(screen.getByRole("button", { name: /^next/i }));

    await screen.findByText(
      "In the areas you picked, which of these matter most to you right now?"
    );
    expect(screen.getByText(DATING)).toBeTruthy();
    expect(screen.getByText(WORK)).toBeTruthy();
    expect(screen.queryByText("Mood & Energy")).toBeNull();
  });

  it("prunes topics when areas change", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers: { "16016a": [DATING, WORK], "16016": [STUCK] },
        currentIndex: at("16016a"),
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
      })
    );
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    await screen.findByText(
      "Beyond sex, which areas would you most like to understand about yourself?"
    );
    await user.click(screen.getByText(WORK)); // unpick the area STUCK sits in
    await waitFor(() => expect(draft().answers["16016"]).toEqual([]));
    expect(draft().answers["16016a"]).toEqual([DATING]);
  });
});

describe("Survey 2.0's details screen", () => {
  const OPT_IN = surveyQuestions.find((q) => q.qId === "16015")!;
  const { yes: YES, no: NO } = optInLabels(OPT_IN.options);
  /** Mark's board 2b: the newsletter switch that opens under the email. */
  const SWITCH = { name: "Keep learning after your report" };
  const onDetails = (answers: Record<string, unknown>) =>
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers,
        currentIndex: at("00010"),
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
      })
    );
  const next = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole("button", { name: /^next/i }));
  /** The miss-out sheet ignores taps for its first 400 ms. */
  const pastTapGuard = () => new Promise((r) => setTimeout(r, 450));

  it("steps through the fields on Next, the switch under the email, and submits the three answers under today's ids", async () => {
    run.submit.mockClear();
    onDetails({});
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);

    await user.type(await screen.findByLabelText("Name or nickname"), "Sam");
    await next(user);
    await user.type(await screen.findByLabelText("Email"), "sam.private@example.com");
    await user.click(await screen.findByRole("switch", SWITCH));
    await next(user);
    expect(screen.queryByRole("dialog")).toBeNull(); // switched on: no miss-out sheet

    // No country or postal code since 19 Dec 2026: the Next that leaves the email submits.
    await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
    const submitted = run.submit.mock.calls[0]![0] as Record<string, unknown>;
    expect(submitted).toMatchObject({
      "00001": "Sam",
      "00000": "sam.private@example.com",
      "16015": YES,
    });
    // Today's page names no version of the A/B test.
    expect(run.submit.mock.calls[0]![3]?.detailsArm).toBeUndefined();
    expect(submitted).not.toHaveProperty("15001");
    expect(submitted).not.toHaveProperty("15002");
  });

  it("asks 'Sure you want to miss out?' when the email is left with the switch off; Not now keeps the No and submits", async () => {
    run.submit.mockClear();
    const { trackSurveyFormError } = await import("@features/analytics/client");
    vi.mocked(trackSurveyFormError).mockClear();
    onDetails({ "00001": "Sam" });
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    await user.type(await screen.findByLabelText("Email"), "sam.private@example.com");
    expect(screen.queryByRole("combobox", { name: /country/i })).toBeNull(); // no country search
    await next(user);

    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/Sure you want to/)).toBeTruthy();
    await pastTapGuard();
    await user.click(within(sheet).getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
    expect((run.submit.mock.calls[0]![0] as Record<string, unknown>)["16015"]).toBe(NO);
    expect(vi.mocked(trackSurveyFormError)).not.toHaveBeenCalled();
  });

  it("takes the sheet's Yes as the switch turned on, and submits", async () => {
    run.submit.mockClear();
    onDetails({ "00001": "Sam" });
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    await user.type(await screen.findByLabelText("Email"), "sam.private@example.com");
    await next(user);

    const sheet = await screen.findByRole("dialog");
    await pastTapGuard();
    await user.click(within(sheet).getByRole("button", { name: "Yes, I want to keep learning" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
    expect((run.submit.mock.calls[0]![0] as Record<string, unknown>)["16015"]).toBe(YES);
  });

  it("offers the miss-out sheet once: closed, the next Next submits with today's No", async () => {
    run.submit.mockClear();
    onDetails({ "00001": "Sam", "00000": "sam.private@example.com" });
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    expect(await screen.findByRole("switch", SWITCH)).toHaveAttribute("aria-checked", "false");
    await next(user);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("switch", SWITCH)).toBeTruthy(); // still on the email

    await next(user);
    await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((run.submit.mock.calls[0]![0] as Record<string, unknown>)["16015"]).toBe(NO);
  });

  /**
   * Next looked ready on the empty details page, so readers tapped it first: 88 refused Nexts
   * from 48 readers, 28 Nov to 8 Dec (PostHog's survey_form_error on 00010). It is drawn as on
   * every other screen now: faint until the open field is filled.
   */
  it("draws Next faint until the open field is filled", async () => {
    onDetails({});
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    const nextButton = () => screen.getByRole("button", { name: /^next/i });

    await screen.findByLabelText("Name or nickname");
    expect(nextButton()).toHaveAttribute("aria-disabled", "true");
    expect(nextButton()).toHaveAccessibleDescription("Add a name or nickname to continue.");
    await user.type(screen.getByLabelText("Name or nickname"), "Sam");
    expect(nextButton()).not.toHaveAttribute("aria-disabled");
    expect(nextButton()).toHaveAccessibleDescription("");

    await next(user);
    await screen.findByText("Where should we send your report?");
    expect(nextButton()).toHaveAttribute("aria-disabled", "true");
    await user.type(screen.getByLabelText("Email"), "sam.private@example");
    expect(nextButton()).toHaveAttribute("aria-disabled", "true"); // not an address yet
    await user.type(screen.getByLabelText("Email"), ".com");
    expect(nextButton()).not.toHaveAttribute("aria-disabled");
  });

  it("still says at the field what is missing when the faint Next is tapped", async () => {
    const { trackSurveyFormError } = await import("@features/analytics/client");
    vi.mocked(trackSurveyFormError).mockClear();
    onDetails({});
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    await screen.findByLabelText("Name or nickname");
    await next(user);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Add a name or nickname to continue."
    );
    expect(screen.queryByText("Answer this question to continue.")).toBeNull();
    expect(vi.mocked(trackSurveyFormError)).toHaveBeenCalledWith({
      question_id: "00010",
      error_kind: "required",
    });
  });

  it("takes Enter in a filled box as Next", async () => {
    onDetails({});
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    await user.type(await screen.findByLabelText("Name or nickname"), "Sam{Enter}");
    expect(await screen.findByText("Where should we send your report?")).toBeTruthy();
  });
});

/**
 * Survey 2.0's expert question (17004, Mark's board "Q-new-expert"): a Yes opens the phone
 * number one of our experts calls, and Next waits for it (Marcus, 24 Nov). Retired at the sync of
 * 16 Dec 2026: a new run never sees it, and a run saved with an answer to it keeps its screen.
 */
describe("Survey 2.0's expert question", () => {
  const EXPERT = surveyQuestions.find((q) => q.qId === "17004")!;
  const [YES, LATER] = EXPERT.options as [string, string];
  const HEADING = { name: EXPERT.question };
  const DETAILS = { name: /^Last step to your report to become a/ };
  /** Where a draft saved before it was retired stands: the question was screen 61 of 62. */
  const saved = (currentIndex: number, answers: Record<string, unknown>) =>
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers,
        currentIndex,
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
      })
    );
  const onExpert = () => saved(60, { "17004": LATER });
  const yes = () => screen.findByRole("radio", { name: /^Yes, I'd like a free talk/ });

  it("goes from the price question to the details page in a new run", async () => {
    const price = surveyQuestions.find((q) => q.qId === "17003")!;
    saved(59, { "17003": price.options[0] });
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    expect(await screen.findByRole("heading", { name: price.question })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^next/i }));
    expect(await screen.findByRole("heading", DETAILS)).toBeTruthy();
  });

  it("goes on to the details page for a reader who had left on it unanswered", async () => {
    saved(60, {});
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    expect(await screen.findByRole("heading", DETAILS)).toBeTruthy();
  });

  // One screen fewer would put this reader past the end: the pre-report, and no report.
  it("keeps a reader who had answered it on the details page they left", async () => {
    saved(61, { "17004": LATER });
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    expect(await screen.findByRole("heading", DETAILS)).toBeTruthy();
  });

  it("holds Next on a Yes until the number is in, then goes on to the details page", async () => {
    onExpert();
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    await user.click(await yes());
    await user.click(screen.getByRole("button", { name: /^next/i }));
    expect(screen.getByRole("heading", HEADING)).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toMatch(/phone number/);

    await user.type(screen.getByLabelText("Your phone number"), "151 2345678");
    await user.click(screen.getByRole("button", { name: /^next/i }));
    expect(
      await screen.findByRole("heading", { name: /^Last step to your report to become a/ })
    ).toBeTruthy();
    expect(draft().answers).toMatchObject({ "17004": YES, "17004_other": "+49 151 2345678" });
  });

  it("does not auto-advance on a Yes, which still needs the number", async () => {
    localStorage.setItem("loveiq-survey-autoadvance", "true");
    onExpert();
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    await user.click(await yes());
    await new Promise((r) => setTimeout(r, 500)); // Auto-advance moves on after 350 ms
    expect(screen.getByRole("heading", HEADING)).toBeTruthy();
    expect(screen.getByLabelText("Your phone number")).toBeTruthy();
  });
});

/**
 * Classic asks the expert's sheet BEFORE 01005 and leaves the reader there to answer it; 2.0
 * shows it AFTER 03012 (Mark's spot), so closing it carries on to the next screen, 08002.
 */
describe("Survey 2.0's expert sheet", () => {
  const onLastBeforeIt = () =>
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers: { "03012": 4 },
        currentIndex: at("03012"),
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
      })
    );
  /** Past the sheet's guard against taps that land as it opens. */
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  const nextScreen = () => screen.findByRole("heading", { name: SCREENS[at("08002")]!.question });

  it("opens after 03012, and Keep going carries on to 08002", async () => {
    onLastBeforeIt();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 sheets={["expert"]} />);
    fireEvent.click(await screen.findByRole("button", { name: /^next/i }));
    const keepGoing = await screen.findByRole("button", { name: "Keep going" });
    await settle();
    fireEvent.click(keepGoing);
    expect(await nextScreen()).toBeTruthy();
  });

  it("carries on to 08002 when closed with Esc too", async () => {
    onLastBeforeIt();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 sheets={["expert"]} />);
    fireEvent.click(await screen.findByRole("button", { name: /^next/i }));
    await screen.findByRole("button", { name: "Keep going" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await nextScreen()).toBeTruthy();
  });
});

// Mark's "How to read your report" (8 Dec 2026) tells the reader they choose their price, so it
// opens only while Choose your price runs (`gatePrice`).
describe("Survey 2.0's report map", () => {
  const onIt = () =>
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers: { "17002": 5 },
        currentIndex: at("17002"),
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
      })
    );

  it("opens after 17002 and counts the two screens left", async () => {
    onIt();
    const user = userEvent.setup();
    render(
      <SurveyEngine
        onExit={() => {}}
        onComplete={() => {}}
        survey2
        sheets={["reportMap"]}
        gatePrice
      />
    );
    await user.click(await screen.findByRole("button", { name: /^next/i }));
    expect(await screen.findByText(/2 questions left/)).toBeTruthy();
    expect(screen.getByText("You choose the price")).toBeTruthy();
  });

  it("stays closed after 17002 while nobody chooses their price", async () => {
    onIt();
    const user = userEvent.setup();
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 sheets={["reportMap"]} />);
    await user.click(await screen.findByRole("button", { name: /^next/i }));
    expect(
      await screen.findByRole("heading", { name: SCREENS[at("17002") + 1]!.question })
    ).toBeTruthy();
    expect(screen.queryByText(/questions left/)).toBeNull();
  });
});

// Mark's card "Upsell Survey Instruments" (9 Dec 2026): the premium survey upsell halfway, where
// the counter reads 31, with each survey's own minutes: after 14021 in Survey 2.0, after 11001
// in the classic survey's new order.
describe("the premium survey upsell at question 31", () => {
  const CLASSIC = askedScreens(surveyQuestions, "variant", []);
  const PREMIUM = { name: "Upgrade to premium survey €1.99" };
  const resumeOn = (index: number, answers: Record<string, unknown>, orderArm: string) =>
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers,
        currentIndex: index,
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm,
      })
    );
  const upsell = () =>
    screen.findByRole("dialog", { name: "Want a deeper survey and a more complete report?" });
  /** Past the screen's guard against taps that land as it opens. */
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  const engine = () =>
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 sheets={["upsell"]} />);

  it("opens after 14021 in Survey 2.0 at 31/61, ~5 min left; premium and Next carry on", async () => {
    vi.mocked(trackSurveySheetClosed).mockClear();
    resumeOn(at("14021"), { "14021": 4 }, "survey2");
    engine();
    fireEvent.click(await screen.findByRole("button", { name: /^next/i }));
    const sheet = await upsell();
    expect(within(sheet).getByText("31/61")).toBeTruthy();
    expect(within(sheet).getByText("~5 min")).toBeTruthy();

    await settle();
    fireEvent.click(within(sheet).getByRole("radio", PREMIUM));
    fireEvent.click(within(sheet).getByRole("button", { name: /^next$/i }));
    expect(
      await screen.findByRole("heading", { name: SCREENS[at("14021") + 1]!.question })
    ).toBeTruthy();
    expect(vi.mocked(trackSurveySheetClosed)).toHaveBeenCalledWith(
      { sheet: "upsell", question_id: "14021" },
      expect.objectContaining({ via: "keep_going", ticked: true })
    );
  });

  it("opens after 11001 in the classic survey's new order at 31/62, ~8 min left", async () => {
    const index = CLASSIC.findIndex((q) => q.qId === "11001");
    expect(index + 1).toBe(31);
    resumeOn(index, { "11001": CLASSIC[index]!.options[0] }, "variant");
    engine();
    fireEvent.click(await screen.findByRole("button", { name: /^next/i }));
    const sheet = await upsell();
    expect(within(sheet).getByText("31/62")).toBeTruthy();
    expect(within(sheet).getByText("~8 min")).toBeTruthy();
  });
});

/**
 * Survey 2.0's own time (Mark's short guide: "It takes about 9 minutes from start to finish"):
 * the progress and the sheets' minutes left tell the same, never the classic survey's 15.
 */
describe("Survey 2.0's time", () => {
  it("shows the guide's 9 minutes on its first screen", async () => {
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers: {},
        currentIndex: 0,
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
      })
    );
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
    expect(await screen.findByText("1/61")).toBeTruthy();
    expect(screen.getByText("~9 min")).toBeTruthy();
    expect(screen.queryByText("~15 min")).toBeNull();
  });

  it("counts minutes left from 2.0's total, and the classic survey's from its own", async () => {
    const { minutesLeft } = await import("@features/survey/ui/SurveyProgress");
    const { SURVEY_2_MINUTES } = await import("@features/survey/survey2/order");
    expect(SURVEY_2_MINUTES).toBe(9);
    expect(minutesLeft(0, 61, SURVEY_2_MINUTES)).toBe(9);
    expect(minutesLeft(59, 61, SURVEY_2_MINUTES)).toBe(1);
    expect(minutesLeft(0, 62)).toBe(15);
  });
});

/**
 * Review Focus 4: the server refuses the email (an invalid address) after a 2.0 run's last
 * screen. Fix my email brings the reader back to the details page with the email field open,
 * the rest kept. (The five-minute limit is a 429: the retry screen, as in the classic survey.)
 */
describe("Survey 2.0's details screen after the server refused the email", () => {
  it("returns to the details page on an email refusal, the email field open and the rest kept", async () => {
    const OPT_IN = surveyQuestions.find((q) => q.qId === "16015")!;
    const { no: NO } = optInLabels(OPT_IN.options);
    run.status = "error";
    run.errorKind = "email";
    run.clear.mockClear();
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers: {
          "00001": "Sam",
          "00000": "sam@not-an-address",
          "15001": "Germany",
          "15002": "101",
          "16015": NO,
          "17001": 4,
        },
        currentIndex: SCREENS.length, // past the last screen: the submission's outcome
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
      })
    );
    try {
      const user = userEvent.setup();
      render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
      await user.click(await screen.findByRole("button", { name: /finish processing/i }));
      await user.click(await screen.findByRole("button", { name: /fix my email/i }));

      expect(await screen.findByText("Where should we send your report?")).toBeTruthy();
      expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("sam@not-an-address");
      expect(screen.getByText("Sam")).toBeTruthy();
      expect(run.clear).toHaveBeenCalled();
    } finally {
      run.status = "idle";
      run.errorKind = null;
    }
  });
});

/**
 * The test of Survey 2.0's last questions (Mark, card "New Survey 2.0 iteration", 17 Dec 2026), in
 * the real engine: version A asks the email, the newsletter question and the name on screens of
 * their own, B a page with the name and email, then the newsletter question. A No on the
 * newsletter opens "Sure you want to miss out?" in both, wherever the question stands.
 */
describe("the last questions in the A/B test", () => {
  const OPT_IN = surveyQuestions.find((q) => q.qId === "16015")!;
  const { yes: YES, no: NO } = optInLabels(OPT_IN.options);
  const EMAIL = "sam.private@example.com";
  const NEWSLETTER_HELPER =
    "This includes insights on sexuality, intimacy, research papers, news and future advanced tests.";
  const LIST = {
    a: askedScreens(surveyQuestions, "survey2", [], [], "a"),
    b: askedScreens(surveyQuestions, "survey2", [], [], "b"),
  };
  /** A run of version `v` resumed on `qId`, with these answers. */
  const onScreen = (v: "a" | "b", qId: string, answers: Record<string, unknown> = {}) =>
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers: { "17001": 6, "17002": 5, ...answers },
        currentIndex: LIST[v].findIndex((q) => q.qId === qId),
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
        detailsArm: v,
      })
    );
  const engine = () => render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 />);
  const next = () => fireEvent.click(screen.getByRole("button", { name: /^next/i }));
  const sheet = () => screen.queryByRole("dialog", { name: "Sure you want to miss out?" });
  /** The miss-out sheet ignores taps for its first 400 ms. */
  const settle = () => act(() => new Promise((r) => setTimeout(r, 450)));
  const sent = () => run.submit.mock.calls[0]![0] as Record<string, unknown>;

  beforeEach(() => {
    run.submit.mockClear();
    // jsdom keeps one history for the whole file: an entry an earlier test stacked would make the
    // submit step back through it, and that Back lands in the next test's engine.
    window.history.replaceState(null, "", "/survey");
  });

  describe("version A", () => {
    it("asks the email on two lines, with the board's helper and one underlined field", async () => {
      onScreen("a", "00000");
      engine();
      const title = await screen.findByRole("heading", {
        level: 2,
        name: "What\u2019s your email? Feel free to use an anonymous one.",
      });
      expect(title.querySelectorAll("br")).toHaveLength(1);
      expect(
        screen.getByText(/^We send your report link here, so pick an inbox you check\./)
      ).toBeTruthy();
      expect(screen.getByText("Enter a valid email address.")).toBeTruthy();
      expect(screen.getAllByRole("textbox")).toHaveLength(1);
      expect(screen.getByPlaceholderText("e.g. nickname@example.com")).toBeTruthy();
      expect(screen.getByText("61/63")).toBeTruthy();
    });

    it("after a No on the newsletter, asks 'Sure you want to miss out?'; Not now goes on to the name", async () => {
      onScreen("a", "16015", { "00000": EMAIL, "16015": NO });
      engine();
      expect(await screen.findByText(NEWSLETTER_HELPER)).toBeTruthy();
      expect(screen.getByText("62/63")).toBeTruthy();
      next();
      expect(sheet()).toBeInTheDocument();
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      expect(await screen.findByRole("heading", { name: "What is your name?" })).toBeTruthy();
      expect(run.submit).not.toHaveBeenCalled();
      expect(draft().answers["16015"]).toBe(NO);
    });

    it("takes the sheet's Yes as the answer and goes on to the name", async () => {
      onScreen("a", "16015", { "00000": EMAIL, "16015": NO });
      engine();
      await screen.findByText(NEWSLETTER_HELPER);
      next();
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Yes, I want to keep learning" }));
      expect(await screen.findByRole("heading", { name: "What is your name?" })).toBeTruthy();
      await waitFor(() => expect(draft().answers["16015"]).toBe(YES));
    });

    it("offers the sheet once: closed, the next Next goes on to the name", async () => {
      onScreen("a", "16015", { "00000": EMAIL, "16015": NO });
      const user = userEvent.setup();
      engine();
      await screen.findByText(NEWSLETTER_HELPER);
      next();
      expect(sheet()).toBeInTheDocument();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(sheet()).toBeNull());
      next();
      expect(await screen.findByRole("heading", { name: "What is your name?" })).toBeTruthy();
      expect(sheet()).toBeNull();
    });

    it("holds the survey while the sheet is open", async () => {
      onScreen("a", "16015", { "00000": EMAIL, "16015": NO });
      engine();
      await screen.findByText(NEWSLETTER_HELPER);
      next();
      fireEvent.keyDown(window, { key: "Enter" });
      fireEvent.keyDown(window, { key: "ArrowRight" });
      expect(sheet()).toBeInTheDocument();
      expect(screen.getByText("62/63")).toBeTruthy();
    });

    it("asks the name on the underlined field with Mark's example name, and sends the three answers", async () => {
      onScreen("a", "00001", { "00000": EMAIL, "16015": YES });
      const user = userEvent.setup();
      engine();
      const box = await screen.findByRole("textbox", { name: "What is your name?" });
      expect(box).toHaveAttribute("placeholder", "e.g. Banana Bandit");
      expect(box.className).toContain("h-[48px]");
      expect(screen.getByText("63/63")).toBeTruthy();
      await user.type(box, "Sam");
      next();
      await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
      expect(sent()).toMatchObject({ "00000": EMAIL, "16015": YES, "00001": "Sam" });
      expect(sent()).not.toHaveProperty("15001");
      expect(sent()).not.toHaveProperty("15002");
      // The version goes with them: the server files the Yes and counts the run by it.
      expect(run.submit.mock.calls[0]![3]).toMatchObject({ detailsArm: "a" });
    });
  });

  describe("version B", () => {
    it("asks the name and email on one page with its own line, then the newsletter", async () => {
      onScreen("b", "00011");
      const user = userEvent.setup();
      engine();
      expect(
        await screen.findByText("We use these to send your personalised report to you.")
      ).toBeTruthy();
      expect(screen.getByText("61/62")).toBeTruthy();
      await user.type(screen.getByLabelText("Name or nickname"), "Sam");
      next();
      await user.type(await screen.findByLabelText("Email"), EMAIL);
      expect(screen.queryByRole("switch")).toBeNull();
      next();
      expect(
        await screen.findByRole("heading", {
          name: "Would you like to receive free LoveIQ hints and insights?",
        })
      ).toBeTruthy();
      expect(screen.getByText(NEWSLETTER_HELPER)).toBeTruthy();
      expect(screen.getByText("62/62")).toBeTruthy();
      expect(run.submit).not.toHaveBeenCalled();
      expect(draft().answers).not.toHaveProperty("16015");
    });

    it("after a No on the newsletter, asks 'Sure you want to miss out?'; Not now sends the run", async () => {
      onScreen("b", "16015", { "00001": "Sam", "00000": EMAIL, "16015": NO });
      engine();
      await screen.findByText(NEWSLETTER_HELPER);
      next();
      expect(sheet()).toBeInTheDocument();
      expect(run.submit).not.toHaveBeenCalled();
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      await waitFor(() => expect(run.submit).toHaveBeenCalledTimes(1));
      expect(sent()).toMatchObject({ "00001": "Sam", "00000": EMAIL, "16015": NO });
      expect(sent()).not.toHaveProperty("15001");
      expect(run.submit.mock.calls[0]![3]).toMatchObject({ detailsArm: "b" });
    });
  });

  // The server refused the email (handleFixEmail): back to where the version asks it, the rest
  // kept, as on today's page.
  it.each([
    ["a", () => screen.findByPlaceholderText("e.g. nickname@example.com")],
    ["b", () => screen.findByLabelText("Email")],
  ] as const)("returns version %s to its email after the server refused it", async (v, field) => {
    run.status = "error";
    run.errorKind = "email";
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers: {
          "17001": 6,
          "17002": 5,
          "00001": "Sam",
          "00000": "sam@not-an-address",
          "16015": NO,
        },
        currentIndex: LIST[v].length, // past the last screen: the submission's outcome
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
        detailsArm: v,
      })
    );
    try {
      const user = userEvent.setup();
      engine();
      await user.click(await screen.findByRole("button", { name: /finish processing/i }));
      await user.click(await screen.findByRole("button", { name: /fix my email/i }));
      expect(((await field()) as HTMLInputElement).value).toBe("sam@not-an-address");
      expect(screen.getByText(v === "a" ? "61/63" : "61/62")).toBeTruthy();
    } finally {
      run.status = "idle";
      run.errorKind = null;
    }
  });

  it.each([
    ["a", 4],
    ["b", 3],
  ] as const)("counts version %s's screens left on the report map: %i", async (v, left) => {
    onScreen(v, "17002");
    render(
      <SurveyEngine
        onExit={() => {}}
        onComplete={() => {}}
        survey2
        sheets={["reportMap"]}
        gatePrice
      />
    );
    fireEvent.click(await screen.findByRole("button", { name: /^next/i }));
    expect(await screen.findByText(new RegExp(`${left} questions left`))).toBeTruthy();
  });

  it("draws a fresh run's version while the test runs, and keeps it in the draft", async () => {
    localStorage.removeItem("loveiq-survey-answers");
    sessionStorage.setItem(SURVEY_SESSION_KEY, "00000000-0000-4000-8000-000000000003"); // draws "b"
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 details="test" />);
    await waitFor(() => expect((draft() as { detailsArm?: unknown }).detailsArm).toBe("b"));
  });
});

/**
 * Mark's six micro-rewards (card "Six micro-rewards in survey"): the half that sees them is asked
 * 01002, 03010 and 09013 later, and keeps that order in its draft, so a reload resumes on the
 * screen it left. The other half resumes on Survey 2.0's order.
 */
describe("the micro-rewards half's order", () => {
  const MICRO = askedScreens(surveyQuestions, "survey2", [], [], null, "on");
  const title = (qId: string) => SCREENS.find((q) => q.qId === qId)!.question;
  const resume = (rewardsArm: "on" | "off", index: number) =>
    localStorage.setItem(
      "loveiq-survey-answers",
      JSON.stringify({
        answers: { "10003": 4 },
        currentIndex: index,
        startedAt: new Date().toISOString(),
        prefilled: [],
        orderArm: "survey2",
        rewardsArm,
      })
    );
  const engine = (rewards: "test" | "on" | "off" | null = null) =>
    render(<SurveyEngine onExit={() => {}} onComplete={() => {}} survey2 rewards={rewards} />);

  it("asks 02002 as question 11 and 01002 as question 25", async () => {
    resume("on", 10);
    engine();
    expect(await screen.findByRole("heading", { level: 2, name: title("02002") })).toBeTruthy();
    expect(screen.getByText("11/61")).toBeTruthy();
    cleanup();
    resume(
      "on",
      MICRO.findIndex((q) => q.qId === "01002")
    );
    engine();
    expect(await screen.findByRole("heading", { level: 2, name: title("01002") })).toBeTruthy();
    expect(screen.getByText("25/61")).toBeTruthy();
  });

  it("resumes the other half on Survey 2.0's order", async () => {
    resume("off", 10);
    engine("test");
    expect(await screen.findByRole("heading", { level: 2, name: title("01002") })).toBeTruthy();
    expect(screen.getByText("11/61")).toBeTruthy();
  });

  it("draws a fresh run's half while the test runs, and keeps it in the draft", async () => {
    localStorage.clear();
    engine("test");
    expect(await screen.findByRole("heading", { level: 2, name: title("10003") })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("loveiq-survey-answers")!)).toMatchObject({
      orderArm: "survey2",
      rewardsArm: "on",
    });
  });
});
