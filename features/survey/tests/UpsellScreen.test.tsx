// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import UpsellScreen, { type UpsellScreenProps } from "@features/survey/ui/sheets/UpsellScreen";

/**
 * Sheet 7 on its own, the premium survey upsell (Mark's card "Upsell Survey Instruments", 9 Dec
 * 2026): his board's words, one radio group with standard picked, the pick read when Next is
 * pressed, and the survey's own top row and footer around it. Where it opens and what it sends
 * are SurveyEngine.sheets.test.tsx's.
 */
const PREMIUM = { name: "Upgrade to premium survey €1.99" };
const STANDARD = { name: "Continue with standard Free" };

function setup(over: Partial<UpsellScreenProps> = {}) {
  const props: UpsellScreenProps = {
    open: true,
    progressIndex: 30,
    total: 62,
    autoAdvance: false,
    onToggleAutoAdvance: vi.fn(),
    onPause: vi.fn(),
    paused: false,
    onNext: vi.fn(),
    onPrevious: vi.fn(),
    onDismiss: vi.fn(),
    ...over,
  };
  const view = render(<UpsellScreen {...props} />);
  const rerender = (next: Partial<UpsellScreenProps>) =>
    view.rerender(<UpsellScreen {...props} {...next} />);
  return { props, rerender };
}
const upsell = () =>
  screen.getByRole("dialog", { name: "Want a deeper survey and a more complete report?" });
const button = (name: string | RegExp) => within(upsell()).getByRole("button", { name });
const radio = (option: { name: string }) => screen.getByRole("radio", option);
/** Past the screen's guard against taps that land as it opens. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 450)));
/** Past the fade away. */
const gone = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));

afterEach(() => cleanup());

describe("the premium survey upsell's screen", () => {
  it("says what Mark's board says, with its quote reworded so it is true", () => {
    setup();
    const dialog = upsell();
    expect(within(dialog).getByRole("heading", { level: 1 })).toHaveTextContent(
      "Want a deeper survey and a more complete report?"
    );
    expect(dialog).toHaveTextContent("Select one option.");
    expect(dialog).toHaveTextContent("+18 questions from 2 validated scientific tests");
    expect(dialog).toHaveTextContent("2 extra results: your attachment style and arousal triggers");
    expect(dialog).toHaveTextContent("One-time €1.99, paid only after the survey");
    const quote = dialog.querySelector("blockquote")!;
    // Her view as a researcher: the board's line had her saying she took the premium survey,
    // which nobody can yet.
    expect(quote).toHaveTextContent(
      "“Extra tests are worth every cent. They make a report far more complete.”"
    );
    expect(quote).not.toHaveTextContent(/premium survey|my report/i);
    // The gradient stays where the board has it.
    expect(within(quote).getByText("worth every cent")).toHaveClass("text-transparent");
    const credit = dialog.querySelector("figcaption")!;
    expect(credit).toHaveTextContent("Dr. Dijana Galijašević");
    expect(credit).toHaveTextContent("Business Ethics & Social Science · HHL & ESADE");
    // Her name is beside the portrait: it has nothing to add for a screen reader.
    expect(credit.querySelector("img")).toHaveAttribute("alt", "");
  });

  it("is one radio group, standard picked, each option named with its price", () => {
    setup();
    const group = within(upsell()).getByRole("radiogroup", { name: "Choose your survey" });
    const [premium, standard] = within(group).getAllByRole("radio");
    expect(premium).toHaveAccessibleName(PREMIUM.name);
    expect(standard).toHaveAccessibleName(STANDARD.name);
    expect(premium).toHaveAccessibleDescription(/\+18 questions from 2 validated scientific tests/);
    expect(standard).toBeChecked();
    expect(premium).not.toBeChecked();
    // One name: the arrows move between them and Tab stops once, as in any radio group.
    expect(premium).toHaveAttribute("name", standard!.getAttribute("name")!);
  });

  it("ignores a pick in its first moments: the tap that pressed Next never picks premium", async () => {
    setup();
    fireEvent.click(radio(PREMIUM));
    expect(radio(STANDARD)).toBeChecked();
    await settle();
    fireEvent.click(radio(PREMIUM));
    expect(radio(PREMIUM)).toBeChecked();
    expect(radio(STANDARD)).not.toBeChecked();
  });

  it("tells Next which was picked when it is pressed", async () => {
    const untouched = setup();
    await settle();
    fireEvent.click(button(/^next$/i));
    expect(untouched.props.onNext).toHaveBeenCalledWith(false);
    cleanup();

    const premium = setup();
    await settle();
    fireEvent.click(radio(PREMIUM));
    fireEvent.click(button(/^next$/i));
    expect(premium.props.onNext).toHaveBeenCalledWith(true);
    cleanup();

    // A change of mind: the pick on screen when Next is pressed is the one that counts.
    const changed = setup();
    await settle();
    fireEvent.click(radio(PREMIUM));
    fireEvent.click(radio(STANDARD));
    fireEvent.click(button(/^next$/i));
    expect(changed.props.onNext).toHaveBeenCalledWith(false);
  });

  it("takes one press per opening: a Previous straight after Next is ignored", async () => {
    const { props } = setup();
    await settle();
    fireEvent.click(button(/^next$/i));
    fireEvent.click(button(/^previous$/i));
    expect(props.onNext).toHaveBeenCalledTimes(1);
    expect(props.onPrevious).not.toHaveBeenCalled();
  });

  it("goes back with Previous, and with Esc", async () => {
    const previous = setup();
    await settle();
    fireEvent.click(button(/^previous$/i));
    expect(previous.props.onPrevious).toHaveBeenCalledTimes(1);
    expect(previous.props.onNext).not.toHaveBeenCalled();
    cleanup();

    const escape = setup();
    fireEvent.keyDown(window, { key: "Escape" });
    await gone();
    expect(escape.props.onDismiss).toHaveBeenCalledWith("escape");
  });

  it("keeps the survey's top row live: Auto-advance and Pause answer at once and use up nothing", async () => {
    const { props } = setup();
    fireEvent.click(button(/^Auto-advance$/));
    fireEvent.click(button("Pause"));
    expect(props.onToggleAutoAdvance).toHaveBeenCalledTimes(1);
    expect(props.onPause).toHaveBeenCalledTimes(1);
    await settle();
    fireEvent.click(button(/^next$/i));
    expect(props.onNext).toHaveBeenCalledWith(false);
  });

  it("counts as the question under it does: 31/62, in the classic survey's minutes or the ones given", () => {
    setup();
    expect(within(upsell()).getByText("31/62")).toBeInTheDocument();
    expect(within(upsell()).getByText("~8 min")).toBeInTheDocument();
    cleanup();
    // Survey 2.0's 9 minutes.
    setup({ totalMinutes: 9 });
    expect(within(upsell()).getByText("~5 min")).toBeInTheDocument();
  });

  it("stops once in Tab's order, on the picked option, as a browser's radio group does", async () => {
    setup();
    act(() => radio(STANDARD).focus());
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(button("Pause"));
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(radio(STANDARD));
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(button(/^previous$/i));
    // Premium picked: the stop moves to it.
    await settle();
    fireEvent.click(radio(PREMIUM));
    act(() => button("Pause").focus());
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(radio(PREMIUM));
  });

  it("leaves Esc and Tab to the Pause dialog over it, and takes the focus back after", async () => {
    const { props, rerender } = setup();
    // Opened, its heading has the focus; the reader moves on to Pause.
    await settle();
    expect(document.activeElement).toHaveAttribute("id", upsell().getAttribute("aria-labelledby"));
    const pause = button("Pause");
    act(() => pause.focus());
    rerender({ paused: true });
    const root = document.querySelector('[data-survey-sheet="upsell"]')!;
    expect(root).toHaveAttribute("inert");
    // The dialog takes the focus (SurveyPauseModal focuses its first button).
    const outside = document.body.appendChild(document.createElement("button"));
    act(() => outside.focus());
    fireEvent.keyDown(window, { key: "Tab" });
    fireEvent.keyDown(window, { key: "Escape" });
    await gone();
    expect(document.activeElement).toBe(outside);
    expect(props.onDismiss).not.toHaveBeenCalled();

    rerender({ paused: false });
    expect(root).not.toHaveAttribute("inert");
    expect(document.activeElement).toBe(pause);
    outside.remove();
  });
});
