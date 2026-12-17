// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * The sheets between questions in the real question screen (Mark, 11 Nov 2026): a sheet
 * placed after a question holds the move, whichever way the reader moves on, and Keep going
 * carries on; one placed before a question rises over it as it arrives; each opens once per
 * run, only with its switch on, never with a price for a reader who paid before the survey,
 * and never when it would draw nothing.
 */
const analytics = vi.hoisted(() => ({ shown: vi.fn(), closed: vi.fn() }));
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
  trackSurveySheetShown: analytics.shown,
  trackSurveySheetClosed: analytics.closed,
  setReportSubmissionContext: vi.fn(),
  setSurveyVariant: vi.fn(),
}));
const run = vi.hoisted(() => ({ submit: vi.fn(), save: vi.fn(), navigation: vi.fn() }));
vi.mock("@features/survey/ui/hooks/useSubmitSurvey", () => ({
  useSubmitSurvey: () => ({
    submit: run.submit,
    retryPending: vi.fn(),
    status: "idle",
    hasPendingCompletion: false,
  }),
}));

const scale = (qId: string, question: string) => ({
  qId,
  cId: Number(qId.slice(0, 2)),
  chapter: "Chapter",
  question,
  answerType: "scale",
  options: [],
  required: true,
  guide: "",
  supportAndGuidance: "",
});
const single = (qId: string, question: string, options: string[]) => ({
  ...scale(qId, question),
  answerType: "single",
  options,
  formatGuidance: "Select one option.",
});
const QUESTIONS = vi.hoisted(() => [] as unknown[]);
vi.mock("@/data/survey-data", () => ({ surveyQuestions: QUESTIONS }));
vi.mock("@features/survey/ui/hooks/usePartialSave", () => ({
  usePartialSave: () => ({ savePartial: run.save }),
}));
vi.mock("@features/survey/ui/hooks/useSurveyTracking", () => ({
  useSurveyTracking: () => ({ trackNavigation: run.navigation }),
}));
vi.mock("@features/survey/ui/hooks/useUtmCapture", () => ({
  useUtmCapture: () => ({ utm: null }),
}));

import SurveyEngine from "@features/survey/ui/SurveyEngine";
import { orderAskedQuestions } from "@features/survey/ui/questionOrder";
import { SURVEY_SHEET_IDS, type SurveySheetId } from "@features/survey/surveySheets";
import { SURVEY_SESSION_KEY } from "@features/survey/ui/hooks/surveySession";
import { assignGateRevealArm } from "@shared/experiments/gateRevealArm";

const RESPOND = "The other person starts things — I respond to them";
QUESTIONS.push(
  scale("01001", "How satisfied are you right now?"),
  single("02004", "What kind of starting point usually leads to the best sex for you?", [
    "I'm the one who starts things — I make the first move",
    RESPOND,
    "It works best when we plan it ahead and both know it's coming",
    "It happens naturally, with no one having to start",
  ]),
  scale("03008", "I prefer sex that is intense and high-energy."),
  scale("01003", "Filler three."),
  ...Array.from({ length: 8 }, (_, i) => scale(`9000${i + 1}`, `Filler ${i + 4}.`)),
  scale("01005", "I want more variety."),
  // Question 31 of 62, where the premium survey upsell opens (Mark's card, 9 Dec 2026).
  scale("11001", "Which power dynamic most naturally turns you on?"),
  scale("11003", "During sex, I focus more on the other person's pleasure."),
  single("16005", "Which of these best describes where your sexuality feels right now?", [
    "Pausing",
    "Steady",
  ]),
  scale("90010", "Three questions follow this one."),
  scale("90011", "Tail one."),
  scale("90012", "Tail two."),
  scale("90013", "Tail three.")
);

const ORDER = orderAskedQuestions(
  QUESTIONS as Parameters<typeof orderAskedQuestions>[0],
  "control"
);
const at = (qId: string) => ORDER.findIndex((q) => q.qId === qId);
const RUN = "2026-11-12T01:00:00.000Z";

/** A run resumed on the question at `index`, answered. */
function onQuestion(index: number, answer: unknown = 4) {
  localStorage.setItem(
    "loveiq-survey-answers",
    JSON.stringify({
      answers: { [ORDER[index]!.qId]: answer },
      currentIndex: index,
      startedAt: RUN,
      prefilled: [],
    })
  );
}

/** A session id in the given half of Mark's 50/50 of the new EUR 1.99 page. */
const sessionIn = (arm: "control" | "reveal") => {
  for (let i = 0; ; i += 1) {
    const id = `11111111-2222-4333-8444-${String(i).padStart(12, "0")}`;
    if (assignGateRevealArm(id) === arm) return id;
  }
};

/**
 * The engine with these sheets, its run in one half of Mark's 50/50: the new page's
 * (`reveal`) unless a test asks for today's. The half decides how the halfway sheet and the
 * map tell the offer; the arm has tests of its own below.
 */
const engine = (
  sheets: readonly SurveySheetId[] = SURVEY_SHEET_IDS,
  payToStart = false,
  arm: "control" | "reveal" = "reveal",
  gatePrice = false
) => {
  sessionStorage.setItem(SURVEY_SESSION_KEY, sessionIn(arm));
  return render(
    <SurveyEngine
      onExit={vi.fn()}
      onComplete={vi.fn()}
      sheets={sheets}
      payToStart={payToStart}
      gatePrice={gatePrice}
    />
  );
};
const next = () => screen.getByRole("button", { name: /^next$/i });
const heading = (index: number) =>
  screen.queryByRole("heading", { name: ORDER[index]!.question, level: 1 }) ??
  screen.queryByText(ORDER[index]!.question);
const dialog = (name: string | RegExp) => screen.queryByRole("dialog", { name });
/** Past the sheet's guard against taps that land as it opens. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 450)));
/** Past the slide away. */
const gone = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));
const keepGoing = () => screen.getByRole("button", { name: "Keep going" });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("the sheets between questions", () => {
  it("lays the test's questions out where the placements need them", () => {
    expect(at("02004")).toBeGreaterThanOrEqual(0);
    expect(at("01005")).toBeGreaterThanOrEqual(10);
    expect(at("11001")).toBe(at("11003") - 1);
    expect(ORDER[ORDER.length - 4]!.qId).toBe("90010");
  });

  it("holds the move after 02004 and shows Mark's message, the same for every answer", () => {
    onQuestion(at("02004"), RESPOND);
    engine();
    fireEvent.click(next());

    expect(dialog("More people love to respond")).toBeInTheDocument();
    const sheet = screen.getByRole("dialog");
    expect(sheet).toHaveTextContent(
      "say their best sex starts when the other person makes the first move. Only"
    );
    expect(sheet).toHaveTextContent("say it’s when they start.");
    // The shares a screen reader hears, before the digits count up to them: the 12% counts
    // up too since Mark's second review (13 Nov).
    expect([...sheet.querySelectorAll(".sr-only")].map((n) => n.textContent)).toEqual(
      expect.arrayContaining(["36%", "12%"])
    );
    expect(sheet.querySelectorAll("[data-count-up]")).toHaveLength(2);
    expect(heading(at("02004"))).toBeInTheDocument();
    expect(analytics.shown).toHaveBeenCalledWith({ sheet: "science", question_id: "02004" });
  });

  it("Keep going closes it and carries on to the next question", async () => {
    onQuestion(at("02004"), RESPOND);
    engine();
    fireEvent.click(next());
    await settle();
    fireEvent.click(keepGoing());
    await gone();

    expect(dialog(/More people love to respond/)).not.toBeInTheDocument();
    expect(heading(at("02004") + 1)).toBeInTheDocument();
    expect(analytics.closed).toHaveBeenCalledWith(
      { sheet: "science", question_id: "02004" },
      expect.objectContaining({ via: "keep_going" })
    );
  });

  it("ignores Keep going in its first moments, so a double tap on Next cannot skip it", () => {
    onQuestion(at("02004"), RESPOND);
    engine();
    fireEvent.click(next());
    fireEvent.click(keepGoing());

    expect(dialog(/More people love to respond/)).toBeInTheDocument();
    expect(heading(at("02004"))).toBeInTheDocument();
  });

  it("takes the keyboard while open: Enter and the arrows neither move nor go back", () => {
    onQuestion(at("02004"), RESPOND);
    engine();
    fireEvent.click(next());
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "Enter" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });

    expect(dialog(/More people love to respond/)).toBeInTheDocument();
    expect(heading(at("02004"))).toBeInTheDocument();
  });

  it("carries on when closed without the button (Esc): these sheets ask nothing", async () => {
    onQuestion(at("02004"), RESPOND);
    engine();
    fireEvent.click(next());
    fireEvent.keyDown(window, { key: "Escape" });
    await gone();

    expect(heading(at("02004") + 1)).toBeInTheDocument();
    expect(analytics.closed).toHaveBeenCalledWith(
      { sheet: "science", question_id: "02004" },
      expect.objectContaining({ via: "escape" })
    );
  });

  it("opens instead of Auto-advance's move", async () => {
    localStorage.setItem("loveiq-survey-autoadvance", "true");
    onQuestion(at("02004"), null);
    const user = userEvent.setup();
    engine();
    await user.click(screen.getByRole("radio", { name: RESPOND }));

    await waitFor(() => expect(dialog(/More people love to respond/)).toBeInTheDocument(), {
      timeout: 2000,
    });
    expect(heading(at("02004"))).toBeInTheDocument();
  });

  it("goes with the question on Back", async () => {
    onQuestion(at("02004"), RESPOND);
    engine();
    fireEvent.click(next());
    act(() => {
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: { surveyQuestion: at("02004") - 1 } })
      );
    });
    await gone();

    expect(dialog(/More people love to respond/)).not.toBeInTheDocument();
    expect(analytics.closed).toHaveBeenCalledWith(
      { sheet: "science", question_id: "02004" },
      expect.objectContaining({ via: "back" })
    );
  });

  it("opens once per run, also after a reload", () => {
    onQuestion(at("02004"), RESPOND);
    const first = engine();
    fireEvent.click(next());
    expect(dialog(/More people love to respond/)).toBeInTheDocument();
    first.unmount();

    engine();
    fireEvent.click(next());
    expect(dialog(/More people love to respond/)).not.toBeInTheDocument();
    expect(heading(at("02004") + 1)).toBeInTheDocument();
    expect(analytics.shown).toHaveBeenCalledTimes(1);
  });

  // Fatih, 15 Nov: reviewing them, a sheet seen once never came back without a new run. The
  // staging jump menu replays them: a jump forgets which sheets this run has seen.
  it("opens again after a jump in the staging menu, which forgets what this run has seen", () => {
    onQuestion(at("02004"), RESPOND);
    const first = engine();
    fireEvent.click(next());
    expect(dialog(/More people love to respond/)).toBeInTheDocument();
    first.unmount();

    engine();
    fireEvent.click(next());
    expect(heading(at("02004") + 1)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Jump to question"), {
      target: { value: String(at("02004")) },
    });
    expect(heading(at("02004"))).toBeInTheDocument();
    fireEvent.click(next());
    expect(dialog(/More people love to respond/)).toBeInTheDocument();
    expect(analytics.shown).toHaveBeenCalledTimes(2);
  });

  it("rises over 01005 as it arrives; Keep going leaves the reader there", async () => {
    onQuestion(at("01005") - 1);
    engine();
    fireEvent.click(next());

    expect(dialog("Dr. Dijana Galijašević")).toBeInTheDocument();
    expect(heading(at("01005"))).toBeInTheDocument();
    await settle();
    fireEvent.click(keepGoing());
    await gone();
    expect(dialog("Dr. Dijana Galijašević")).not.toBeInTheDocument();
    expect(heading(at("01005"))).toBeInTheDocument();
  });

  it("opens nothing with its switch off", () => {
    onQuestion(at("02004"), RESPOND);
    engine([]);
    fireEvent.click(next());

    expect(dialog(/More people love to respond/)).not.toBeInTheDocument();
    expect(heading(at("02004") + 1)).toBeInTheDocument();
    expect(analytics.shown).not.toHaveBeenCalled();
  });

  it("never shows a reader who paid before the survey a sheet with a price", () => {
    onQuestion(at("11003"));
    engine(SURVEY_SHEET_IDS, true);
    fireEvent.click(next());

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(heading(at("11003") + 1)).toBeInTheDocument();
  });

  it("never holds the move for a Trustpilot sheet that would draw nothing", () => {
    // No Trustpilot switch or numbers in the test environment.
    onQuestion(at("03008"));
    engine(["trustpilot"]);
    fireEvent.click(next());

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(heading(at("03008") + 1)).toBeInTheDocument();
  });

  it("halfway: the steps, with the minutes the progress strip counts", () => {
    onQuestion(at("11003"));
    engine();
    fireEvent.click(next());

    const sheet = dialog(/You’re already halfway/);
    expect(sheet).toBeInTheDocument();
    expect(sheet).toHaveTextContent(/Only ~\d+ more minutes\./);
    expect(sheet).toHaveTextContent("Your Core Archetype is taking shape.");
    // Mark's review (12 Nov): no tick beside the heading; the three steps arrive one by one.
    expect(screen.queryByRole("img", { name: "First half done" })).not.toBeInTheDocument();
    const steps = sheet!.querySelectorAll("[data-halfway-step]");
    expect(steps).toHaveLength(3);
    const delays = [...steps].map((s) =>
      Number.parseInt((s as HTMLElement).style.getPropertyValue("--sheet-delay"), 10)
    );
    expect(delays[1]! - delays[0]!).toBeGreaterThanOrEqual(250);
    expect(delays[2]! - delays[1]!).toBeGreaterThanOrEqual(250);
  });

  it("State of Desire: the box starts unticked; Keep going says whether it was ticked", async () => {
    onQuestion(at("16005"), "Steady");
    engine();
    fireEvent.click(next());
    const box = screen.getByRole("checkbox");
    expect(box).not.toBeChecked();
    // One line of text on a wide sheet: no forced break before "5€ off" (Mark's review, 12 Nov).
    expect(box.closest("label")!.querySelector("br")).toBeNull();
    expect(box.closest("label")).toHaveTextContent("Email me a 5€ off code.");
    await settle();
    fireEvent.click(box);
    expect(box).toBeChecked();
    fireEvent.click(keepGoing());

    expect(analytics.closed).toHaveBeenCalledWith(
      { sheet: "desire", question_id: "16005" },
      expect.objectContaining({ via: "keep_going", ticked: true })
    );
  });

  // A tick is consent: the tap that pressed Next must never tick it unseen (as the sheet's
  // buttons, it waits OPEN_GUARD_MS), and closing the sheet some other way keeps it.
  it("State of Desire: a tap in its first moments does not tick the box", async () => {
    onQuestion(at("16005"), "Steady");
    engine();
    fireEvent.click(next());
    const box = screen.getByRole("checkbox");
    fireEvent.click(box);
    expect(box).not.toBeChecked();
    await settle();
    fireEvent.click(box);
    expect(box).toBeChecked();
  });

  it("State of Desire: the tick is kept when the sheet is closed with Esc", async () => {
    onQuestion(at("16005"), "Steady");
    engine();
    fireEvent.click(next());
    await settle();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.keyDown(window, { key: "Escape" });
    await gone();

    expect(analytics.closed).toHaveBeenCalledWith(
      { sheet: "desire", question_id: "16005" },
      expect.objectContaining({ via: "escape", ticked: true })
    );
  });

  it("the map: three left; Previous stays on the question, Next carries on", async () => {
    const index = ORDER.length - 4;
    onQuestion(index);
    // It runs only while Choose your price does (see "the sheets while Choose your price runs").
    engine(SURVEY_SHEET_IDS, false, "reveal", true);
    fireEvent.click(next());
    const map = dialog(/Only 3 questions left/);
    expect(map).toBeInTheDocument();
    expect(map).toHaveTextContent("17 Chapters");
    // Bigger from 640px (Mark's review, 12 Nov), fitted to the window there so the screen does
    // not scroll (Mark, 9 Dec): 0.7872 on a phone, --map-zoom (at most 1.2) on a desktop.
    const zoomed = map!.querySelector("[data-report-map]")!;
    expect(zoomed.className).toMatch(/sm:\[--map-s:var\(--map-zoom,1\.2\)\]/);
    // On a phone it sits in the 169px slot of Hana's board (11 Dec 2026), as her board's legend
    // beside it does at 390px.
    expect(zoomed.parentElement!.className).toMatch(/(^| )w-\[169px\]( |$)/);
    expect(zoomed.parentElement!.className).toMatch(/(^| )sm:w-auto( |$)/);
    await settle();
    const previous = screen
      .getAllByRole("button", { name: /previous/i })
      .find((b) => map!.contains(b))!;
    fireEvent.click(previous);
    await gone();
    expect(dialog(/Only 3 questions left/)).not.toBeInTheDocument();
    expect(heading(index)).toBeInTheDocument();
    expect(analytics.closed).toHaveBeenCalledWith(
      { sheet: "reportMap", question_id: "90010" },
      expect.objectContaining({ via: "previous" })
    );
  });
});

// Mark's write-up of his 50/50 (16 Nov, the round-2 thread): the half that meets today's EUR 1.99
// page, which shows no archetype, gets his version of the halfway sheet with the Core Archetype
// in the EUR 1.99 (Variant A); the new page's half keeps it as it was (Variant B). The half comes
// from the run's session id, the one the report's server reads for the gate. (The halfway sheet
// is out of the survey since 26 Nov; a staging preview that names it still shows it.)
describe("the halfway sheet in Mark's 50/50 of the new EUR 1.99 page", () => {
  it("today's page's half: the halfway sheet sells the Core Archetype for €1.99", () => {
    onQuestion(at("11003"));
    engine(SURVEY_SHEET_IDS, false, "control");
    fireEvent.click(next());

    const sheet = dialog(/You’re already halfway/)!;
    expect(sheet).toHaveTextContent("Your Core Archetype is taking shape.");
    expect(sheet).toHaveTextContent("Unlock your Core Archetype for €1.99");
    expect(sheet).toHaveTextContent("with a 14-day money-back guarantee");
    expect(sheet).toHaveTextContent(
      "Your highest scored sexual personality and its motivation. Dive deeper into your sexual behavior & improve your sex life."
    );
    expect(within(sheet).getByRole("img", { name: "Step 2, locked" })).toBeInTheDocument();
    expect(within(sheet).getByText("€1.99")).toBeInTheDocument();
    // Two steps: no free archetype and no separate Light Report.
    expect(sheet.querySelectorAll("[data-halfway-step]")).toHaveLength(2);
    expect(within(sheet).queryByText("Free")).not.toBeInTheDocument();
    expect(within(sheet).queryByText("Optional")).not.toBeInTheDocument();
    expect(sheet).not.toHaveTextContent("Light Report");
  });

  it("the new page's half: the Core Archetype free, then the Light Report for €1.99", () => {
    onQuestion(at("11003"));
    engine(SURVEY_SHEET_IDS, false, "reveal");
    fireEvent.click(next());

    const sheet = dialog(/You’re already halfway/)!;
    expect(sheet).toHaveTextContent("Discover your Core Archetype");
    expect(within(sheet).getByText("Free")).toBeInTheDocument();
    expect(sheet).toHaveTextContent("Unlock your Light Report for €1.99");
    expect(sheet.querySelectorAll("[data-halfway-step]")).toHaveLength(3);
  });
});

/** The next run on the same page: nothing it has seen or answered carries over. */
const freshRun = () => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
};

// Fatih, 24 Nov 2026: in the price test that replaced the 50/50, the half that chooses its price
// meets no sheet that tells what EUR 1.99 opens; in the picker test (Marcus, 7 Dec 2026) both
// halves choose, so neither half meets the halfway sheet. Mark's "How to read your report"
// (#all-loveiq, 8 Dec 2026) replaces the map that showed a price: it tells the reader they choose
// their price, so both halves meet it, and it names no amount.
describe("the sheets while Choose your price runs", () => {
  it("no halfway sheet after 11003, in either half", () => {
    for (const arm of ["reveal", "control"] as const) {
      onQuestion(at("11003"));
      engine(SURVEY_SHEET_IDS, false, arm, true);
      fireEvent.click(next());
      expect(dialog(/You’re already halfway/)).toBeNull();
      expect(heading(at("11003") + 1)).toBeInTheDocument();
      freshRun();
    }
  });

  it("both halves meet Mark's How to read your report at three left, with no amount on it", () => {
    for (const arm of ["reveal", "control"] as const) {
      onQuestion(ORDER.length - 4);
      engine(SURVEY_SHEET_IDS, false, arm, true);
      fireEvent.click(next());

      const map = dialog(/Only 3 questions left/)!;
      expect(map).toHaveTextContent("This is waiting:");
      // Mark: "replace the current one that shows a price": no amount and no Free pill.
      expect(map.textContent).not.toMatch(/€|\d[.,]\d\d/);
      expect(within(map).queryByText("Free")).not.toBeInTheDocument();
      // The Light Report's four chapters carry the price tag, the Core Archetype among them.
      const tags = within(map).getAllByRole("img", { name: "Choose your price" });
      expect(
        tags.map((tag) => tag.closest("[data-map-row-id]")?.getAttribute("data-map-row-id"))
      ).toEqual(["introduction", "what_shaped_this_report", "top_archetypes", "core_archetype"]);
      expect(within(map).getByText("You choose the price")).toBeInTheDocument();
      expect(map).toHaveTextContent(
        "Unlock your Light Report for what feels fair to you, even for free. It also opens part of each featured chapter."
      );
      expect(map).toHaveTextContent("The full report unlocks all chapters.");
      // A screen reader hears what each badge and lock means, in the words of Hana's board (11
      // Dec), and the keyboard can reach the scrolling area.
      expect(
        within(map).getAllByRole("img", { name: "Partly opens with your price" })
      ).toHaveLength(4);
      expect(within(map).getAllByRole("img", { name: "Locked" })).toHaveLength(11);
      expect(within(map).getByRole("region")).toHaveAttribute("tabindex", "0");
      freshRun();
    }
  });

  it("never shows the map to a reader who paid before the survey", () => {
    onQuestion(ORDER.length - 4);
    engine(SURVEY_SHEET_IDS, true, "reveal", true);
    fireEvent.click(next());
    expect(dialog(/Only 3 questions left/)).toBeNull();
    expect(heading(ORDER.length - 3)).toBeInTheDocument();
  });

  it("keeps every other sheet for both halves", () => {
    for (const arm of ["reveal", "control"] as const) {
      onQuestion(at("02004"));
      engine(SURVEY_SHEET_IDS, false, arm, true);
      fireEvent.click(next());
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      // Each half's own run: a sheet seen is remembered for the run.
      freshRun();
    }
  });
});

// With Choose your price off every reader meets the fixed EUR 1.99 page, where nothing on Mark's
// map is true: it stays closed, whatever its switch or a staging preview says.
describe("the map without Choose your price", () => {
  it("stays closed at three left in either half, and Next moves on", () => {
    for (const arm of ["reveal", "control"] as const) {
      onQuestion(ORDER.length - 4);
      engine(SURVEY_SHEET_IDS, false, arm, false);
      fireEvent.click(next());
      expect(dialog(/Only 3 questions left/)).toBeNull();
      expect(heading(ORDER.length - 3)).toBeInTheDocument();
      expect(analytics.shown).not.toHaveBeenCalled();
      freshRun();
    }
  });
});

// Mark's card "Upsell Survey Instruments" (9 Dec 2026): a fake door after question 31. Standard
// is picked; Next carries on to the next question whichever is picked, and says which (premium
// is the sheet's click-through on AP). Previous and Esc go back to the question, as the map's do.
describe("the premium survey upsell", () => {
  const UPSELL = { sheet: "upsell", question_id: "11001" };
  const PREMIUM = { name: "Upgrade to premium survey €1.99" };
  const STANDARD = { name: "Continue with standard Free" };
  const upsell = () => dialog("Want a deeper survey and a more complete report?");
  const inUpsell = () => within(upsell()!);
  const press = (name: string | RegExp) =>
    fireEvent.click(inUpsell().getByRole("button", { name }));
  const PAUSED = { name: "You’ve paused the test" };
  const openIt = () => {
    onQuestion(at("11001"));
    engine();
    fireEvent.click(next());
  };

  it("opens after 11001, a full screen with the question's own top row and count, standard picked", () => {
    openIt();

    expect(upsell()).toBeInTheDocument();
    expect(analytics.shown).toHaveBeenCalledWith(UPSELL);
    expect(inUpsell().getByRole("radio", STANDARD)).toBeChecked();
    expect(inUpsell().getByRole("radio", PREMIUM)).not.toBeChecked();
    expect(inUpsell().getByText(`${at("11001") + 1}/${ORDER.length}`)).toBeInTheDocument();
    expect(inUpsell().getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(inUpsell().getByRole("button", { name: /^Auto-advance$/ })).toBeInTheDocument();
    expect(heading(at("11001") + 1)).not.toBeInTheDocument();
  });

  it("premium, then Next: one click-through, and on to the next question", async () => {
    openIt();
    await settle();
    fireEvent.click(inUpsell().getByRole("radio", PREMIUM));
    press(/^next$/i);
    await gone();

    expect(upsell()).not.toBeInTheDocument();
    expect(heading(at("11001") + 1)).toBeInTheDocument();
    expect(analytics.closed).toHaveBeenCalledTimes(1);
    expect(analytics.closed).toHaveBeenCalledWith(
      UPSELL,
      expect.objectContaining({ via: "keep_going", ticked: true })
    );
  });

  it("standard, then Next: on to the next question, no click-through", async () => {
    openIt();
    await settle();
    press(/^next$/i);
    await gone();

    expect(heading(at("11001") + 1)).toBeInTheDocument();
    expect(analytics.closed).toHaveBeenCalledWith(
      UPSELL,
      expect.objectContaining({ via: "keep_going", ticked: false })
    );
  });

  it("Previous goes back to the question with no click-through, premium picked or not; Next then moves on", async () => {
    openIt();
    await settle();
    fireEvent.click(inUpsell().getByRole("radio", PREMIUM));
    press(/^previous$/i);
    await gone();

    expect(upsell()).not.toBeInTheDocument();
    expect(heading(at("11001"))).toBeInTheDocument();
    expect(analytics.closed).toHaveBeenCalledWith(
      UPSELL,
      expect.objectContaining({ via: "previous" })
    );
    expect(analytics.closed.mock.calls[0]![1]).not.toHaveProperty("ticked");
    // Seen once this run: Next goes straight on.
    fireEvent.click(next());
    expect(upsell()).not.toBeInTheDocument();
    expect(heading(at("11001") + 1)).toBeInTheDocument();
    expect(analytics.shown).toHaveBeenCalledTimes(1);
  });

  it("Esc goes back to the question, as Previous does", async () => {
    openIt();
    fireEvent.keyDown(window, { key: "Escape" });
    // It fades on the key, then fades away as the question comes back.
    await waitFor(() => expect(upsell()).not.toBeInTheDocument());

    expect(heading(at("11001"))).toBeInTheDocument();
    expect(analytics.closed).toHaveBeenCalledWith(
      UPSELL,
      expect.objectContaining({ via: "previous" })
    );
  });

  // A reader who leaves from the Pause dialog must count as one who left with it open (AP's
  // bounce), so Pause never closes the screen: the dialog opens over it.
  it("Pause opens the pause dialog over it and closes nothing; Continue and Esc come back to it", async () => {
    const user = userEvent.setup();
    openIt();
    await settle();
    const pause = inUpsell().getByRole("button", { name: "Pause" });
    await user.click(pause);

    expect(await screen.findByRole("dialog", PAUSED)).toBeInTheDocument();
    const root = document.querySelector('[data-survey-sheet="upsell"]')!;
    expect(root).toHaveAttribute("inert");
    await user.click(screen.getByRole("button", { name: /Continue where I left off/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", PAUSED)).not.toBeInTheDocument());
    expect(root).not.toHaveAttribute("inert");
    expect(upsell()).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(pause));

    // Esc answers the dialog on top (Continue), never the screen under it.
    await user.click(pause);
    expect(await screen.findByRole("dialog", PAUSED)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", PAUSED)).not.toBeInTheDocument());
    await gone();
    expect(upsell()).toBeInTheDocument();
    expect(analytics.closed).not.toHaveBeenCalled();
    // Still its one press: Next carries on.
    press(/^next$/i);
    await gone();
    expect(heading(at("11001") + 1)).toBeInTheDocument();
  });

  it("ignores a double tap on Next: the second neither moves on nor picks premium", () => {
    openIt();
    // The second tap lands on what is under the thumb: the screen's Next, or the premium card.
    fireEvent.click(inUpsell().getByRole("radio", PREMIUM));
    press(/^next$/i);

    expect(upsell()).toBeInTheDocument();
    expect(inUpsell().getByRole("radio", STANDARD)).toBeChecked();
    expect(analytics.closed).not.toHaveBeenCalled();
  });

  it("never opens for a reader who paid before the survey, or with its switch off", () => {
    onQuestion(at("11001"));
    engine(SURVEY_SHEET_IDS, true);
    fireEvent.click(next());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(heading(at("11001") + 1)).toBeInTheDocument();
    freshRun();

    onQuestion(at("11001"));
    engine(SURVEY_SHEET_IDS.filter((id) => id !== "upsell"));
    fireEvent.click(next());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(heading(at("11001") + 1)).toBeInTheDocument();
    expect(analytics.shown).not.toHaveBeenCalled();
  });

  it("opens once per run, also after a reload, and again after a jump in the staging menu", () => {
    onQuestion(at("11001"));
    const first = engine();
    fireEvent.click(next());
    expect(upsell()).toBeInTheDocument();
    first.unmount();

    engine();
    fireEvent.click(next());
    expect(upsell()).not.toBeInTheDocument();
    expect(heading(at("11001") + 1)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Jump to question"), {
      target: { value: String(at("11001")) },
    });
    fireEvent.click(next());
    expect(upsell()).toBeInTheDocument();
    expect(analytics.shown).toHaveBeenCalledTimes(2);
  });
});
