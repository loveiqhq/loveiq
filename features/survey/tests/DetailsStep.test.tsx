// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { surveyQuestions } from "@/data/survey-data";
import { detailsLayout, optInLabels, type DetailsLayout } from "@features/survey/survey2/details";
import DetailsStep, {
  DETAILS_NEXT_HINT_ID,
  type DetailsStepHandle,
} from "@features/survey/ui/questions/DetailsStep";

/**
 * Survey 2.0's details screen (Mark's boards "Details · 1 · Name", "2a · Email", "2b · Email
 * entered · opt-in opens"). No country or postal code since 19 Dec 2026.
 */
afterEach(cleanup);

const OPT_IN = surveyQuestions.find((q) => q.qId === "16015")!;
const { yes: YES, no: NO } = optInLabels(OPT_IN.options);
const EMAIL = "sam.private@example.com";
const SWITCH = { name: "Keep learning after your report" };

type Answers = Record<string, unknown>;

/**
 * The screen as the engine holds it: answers kept in state, so what the reader types or switches
 * shows. `sheetOpens` is the engine's answer when the email is left with the switch off: whether
 * the miss-out sheet opened (it does once per run).
 */
function setup(
  initial: Answers = {},
  extra: { focusField?: "email"; sheetOpens?: boolean; layout?: DetailsLayout } = {}
) {
  const onAnswer = vi.fn();
  const onOptInOff = vi.fn(() => extra.sheetOpens ?? false);
  const ref = createRef<DetailsStepHandle>();
  function Engine() {
    const [answers, setAnswers] = useState<Answers>(initial);
    return (
      <DetailsStep
        ref={ref}
        answers={answers}
        onAnswer={(qId, value) => {
          onAnswer(qId, value);
          setAnswers((a) => ({ ...a, [qId]: value }));
        }}
        onOptInOff={onOptInOff}
        optInOptions={OPT_IN.options}
        focusField={extra.focusField}
        layout={extra.layout}
      />
    );
  }
  const utils = render(<Engine />);
  const advance = () => {
    let step: ReturnType<DetailsStepHandle["advance"]> | undefined;
    act(() => {
      step = ref.current!.advance();
    });
    return step;
  };
  return { ...utils, onAnswer, onOptInOff, ref, advance };
}

describe("the details screen", () => {
  it("shows Mark's title, the blurred archetype and the name field first", () => {
    setup();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      "Last step to your report to become a more intelligent lover"
    );
    expect(
      screen.getByText("We use these to personalise your report and send it to you.")
    ).toBeTruthy();
    expect(screen.getByText("Your Core Archetype")).toBeTruthy();
    expect(screen.getByText("What should we call you?")).toBeTruthy();
    expect(screen.getByPlaceholderText("e.g. Banana Bandit")).toBeTruthy();
    expect(screen.getByText("A nickname and an anonymous email are fine")).toBeTruthy();
  });

  it("writes the name under 00001", async () => {
    const { onAnswer } = setup();
    await userEvent.type(screen.getByLabelText("Name or nickname"), "S");
    expect(onAnswer).toHaveBeenLastCalledWith("00001", "S");
  });

  it("opens the email field on Next once there is a name, with the privacy tip", async () => {
    const { advance } = setup();
    await userEvent.type(screen.getByLabelText("Name or nickname"), "Sam");
    expect(advance()).toEqual({ kind: "moved", to: "email" });
    expect(screen.getByText("Where should we send your report?")).toBeTruthy();
    expect(screen.getByText(/Prefer privacy\?/)).toBeTruthy();
    expect(screen.getByText("Name")).toBeTruthy();
    expect(screen.getByText("Sam")).toBeTruthy();
  });

  it("opens on the first step still to take when a run comes back to it", () => {
    setup({ "00001": "Sam" });
    expect(screen.getByText("Where should we send your report?")).toBeTruthy();
    cleanup();
    // An email typed but its switch never passed with Next: the email again, switch showing.
    setup({ "00001": "Sam", "00000": EMAIL });
    expect(screen.getByText("Where should we send your report?")).toBeTruthy();
    expect(screen.getByRole("switch", SWITCH)).toBeTruthy();
  });

  it("says what is missing when Next is pressed on an empty field", () => {
    const { advance } = setup();
    expect(advance()).toEqual({ kind: "blocked", field: "name" });
    expect(screen.getByRole("alert").textContent).toMatch(/name/i);
  });
});

describe("the newsletter switch under the email (Mark's board 2b)", () => {
  it("opens once there is an email, switched off, in place of the privacy tip", async () => {
    setup({ "00001": "Sam" });
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText(/Prefer privacy\?/)).toBeTruthy();

    await userEvent.type(screen.getByLabelText("Email"), EMAIL);

    const toggle = screen.getByRole("switch", SWITCH);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(/Prefer privacy\?/)).toBeNull();
    expect(screen.getByText("New research on desire and intimacy")).toBeTruthy();
    expect(screen.getByText("Small practices to try the same day")).toBeTruthy();
    expect(screen.getByText("First access to new tests")).toBeTruthy();
    expect(
      screen.getByText(
        "Free emails. We track opens and clicks to improve them. Unsubscribe any time."
      )
    ).toBeTruthy();
  });

  it("stores today's Yes and No as it is switched on and off", async () => {
    const { onAnswer } = setup({ "00001": "Sam", "00000": EMAIL });
    const toggle = screen.getByRole("switch", SWITCH);
    await userEvent.click(toggle);
    expect(onAnswer).toHaveBeenLastCalledWith("16015", YES);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(toggle);
    expect(onAnswer).toHaveBeenLastCalledWith("16015", NO);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("is done on the Next that leaves the email, switched on: no sheet", async () => {
    const { advance, onOptInOff } = setup({ "00001": "Sam", "00000": EMAIL });
    await userEvent.click(screen.getByRole("switch", SWITCH));
    expect(advance()).toEqual({ kind: "done" });
    expect(onOptInOff).not.toHaveBeenCalled();
  });

  it("left off, stores today's No and holds the page for the miss-out sheet", () => {
    const { advance, onAnswer, onOptInOff } = setup(
      { "00001": "Sam", "00000": EMAIL },
      { sheetOpens: true }
    );
    expect(advance()).toEqual({ kind: "held" });
    expect(onAnswer).toHaveBeenCalledWith("16015", NO);
    expect(onOptInOff).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("switch", SWITCH)).toBeTruthy();
  });

  it("left off once the sheet has had its turn, is done with today's No", () => {
    const { advance, onAnswer } = setup({ "00001": "Sam", "00000": EMAIL }, { sheetOpens: false });
    expect(advance()).toEqual({ kind: "done" });
    expect(onAnswer).toHaveBeenCalledWith("16015", NO);
  });

  it("shows as it was left when a run comes back: the email open, its switch as it was", () => {
    setup({ "00001": "Sam", "00000": EMAIL, "16015": YES });
    expect(screen.getByRole("button", { name: /Name.*Sam/ })).toBeTruthy();
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe(EMAIL);
    expect(screen.getByRole("switch", SWITCH).getAttribute("aria-checked")).toBe("true");
  });
});

describe("the steps on the details screen", () => {
  it("open one still to come only through Next: its row takes no tap", () => {
    setup();
    expect(screen.getByText("Email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Email/ })).toBeNull();
  });

  it("never ask where the reader lives", () => {
    setup({ "00001": "Sam", "00000": EMAIL, "16015": NO });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/Postal code|Where do you live|Country/)).toBeNull();
  });

  it("open the email field after the server refused it", () => {
    setup({ "00001": "Sam", "00000": EMAIL, "16015": NO }, { focusField: "email" });
    expect(screen.getByText("Where should we send your report?")).toBeTruthy();
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe(EMAIL);
  });
});

/**
 * Marcus's replay (8 Dec 2026): Next on the empty email said "Add an email address we can send
 * your report to.", and the line stayed under the address typed after it, up to the submit. What
 * a refused Next says goes as soon as the reader starts on that field, and a refused Next says it
 * again.
 */
describe("what a refused Next says", () => {
  it("goes as the reader types a name", async () => {
    const { advance } = setup();
    advance();
    expect(screen.getByRole("alert").textContent).toBe("Add a name or nickname to continue.");
    await userEvent.type(screen.getByLabelText("Name or nickname"), "S");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes as the reader types an email, before it is a whole address", async () => {
    const { advance } = setup({ "00001": "Sam" });
    advance();
    expect(screen.getByRole("alert").textContent).toBe(
      "Add an email address we can send your report to."
    );
    await userEvent.type(screen.getByLabelText("Email"), "s");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("comes back on the next Next that is refused", async () => {
    const { advance } = setup({ "00001": "Sam" });
    advance();
    await userEvent.type(screen.getByLabelText("Email"), "sam@");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(advance()).toEqual({ kind: "blocked", field: "email" });
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});

describe("a refused Next's line", () => {
  it("scrolls into view on every refusal and is tied to its field", () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      const { advance } = setup();
      advance();
      const line = screen.getByRole("alert");
      const field = document.querySelector(`[aria-describedby="${line.id}"]`);
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(scroll).toHaveBeenCalledTimes(1);
      advance();
      expect(scroll).toHaveBeenCalledTimes(2);
      expect(scroll).toHaveBeenLastCalledWith({ block: "nearest" });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("says what the faint Next waits for, until the field is filled", async () => {
    const user = userEvent.setup();
    setup();
    expect(document.getElementById(DETAILS_NEXT_HINT_ID)).toHaveTextContent(/name or nickname/i);
    await user.type(screen.getByLabelText("Name or nickname"), "Sam");
    expect(document.getElementById(DETAILS_NEXT_HINT_ID)).toBeNull();
  });
});

/**
 * Version B's page (Mark's boards "One page F1", "Details · step a · before the email" and
 * "Default-on D2"): the name and the email, then the submit's Next; the newsletter is the next
 * screen, so no switch opens under the email.
 */
describe("version B's page", () => {
  const B = detailsLayout("00011");

  it("shows the board's line and only the name and email rows", () => {
    setup({}, { layout: B });
    expect(screen.getByText("We use these to send your personalised report to you.")).toBeTruthy();
    expect(document.querySelectorAll("[data-details-field]")).toHaveLength(2);
    expect(screen.queryByText("Country")).toBeNull();
  });

  it("opens no newsletter switch once there is an email, and is done on Next", async () => {
    const { advance, onOptInOff } = setup({ "00001": "Sam" }, { layout: B });
    expect(screen.getByText(/Prefer privacy\?/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Email"), EMAIL);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText(/Prefer privacy\?/)).toBeNull();
    expect(advance()).toEqual({ kind: "done" });
    expect(onOptInOff).not.toHaveBeenCalled();
  });

  it("stores no newsletter answer", async () => {
    const { advance, onAnswer } = setup({ "00001": "Sam" }, { layout: B });
    await userEvent.type(screen.getByLabelText("Email"), EMAIL);
    advance();
    expect(onAnswer.mock.calls.map(([qId]) => qId)).not.toContain("16015");
  });
});

describe("a mistyped email on a refused Next", () => {
  it("is told so in the email question's words, on today's page and on B's", async () => {
    for (const layout of [undefined, detailsLayout("00011")]) {
      const { advance, unmount } = setup({ "00001": "Sam" }, { layout });
      await userEvent.type(screen.getByLabelText("Email"), "sam@");
      expect(advance()).toEqual({ kind: "blocked", field: "email" });
      expect(screen.getByRole("alert").textContent).toBe(
        "Hmm, that doesn’t look like a valid email. Make sure it follows the format: name@example.com"
      );
      expect(document.getElementById(DETAILS_NEXT_HINT_ID)?.textContent).toMatch(/valid email/);
      unmount();
    }
  });
});
