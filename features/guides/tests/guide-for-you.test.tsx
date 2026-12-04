// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FOR_YOU } from "@features/guides/content/body-confidence";
import { TYPICAL } from "@features/guides/content/body-confidence-lists";
import { ForYou } from "@features/guides/ui/ForYou";

/**
 * "Is this you?" (#for-you): how low body confidence in sex shows up, and the rows of what's
 * typical for it (Mark's board "MVP v2"): chips that open to all on wider screens, an accordion
 * on phones whose open rows hold a strip of chips that swipes. Both are in the page; the
 * stylesheet shows one.
 */

const page = () => render(<ForYou copy={FOR_YOU} rows={TYPICAL} />);
const FIRST = TYPICAL[0]!;
const SECOND = TYPICAL[1]!;

/** A row on wider screens: its expander, and the chips beside it. */
const expander = (title: string) =>
  screen.getByRole("button", {
    name: (name) => name === `Expand ${title}` || name === `Collapse ${title}`,
  });
const chipsBeside = (title: string) =>
  Array.from(
    expander(title).parentElement!.querySelectorAll(":scope > span"),
    (s) => s.textContent
  );
const moreIn = (title: string) =>
  within(expander(title).parentElement!).queryByRole("button", { name: /more$|^Show less$/ });

/**
 * A row on phones: the button that opens it, and the strip of chips it opens (a group named by the
 * row's title, so a keyboard landing on it hears which row), or null while the row is closed.
 */
const phoneRow = (title: string) =>
  screen.getByRole("button", { name: (name) => name.startsWith(title) });
const phoneChips = (title: string) => {
  const strip = screen.queryByRole("group", { name: title });
  return strip ? Array.from(strip.querySelectorAll("span"), (s) => s.textContent) : null;
};

beforeEach(() => {
  // jsdom has no canvas: the rows fit their chips with the board's own fallback measure.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the for-you section", () => {
  it("says how it feels, when and who, then what's typical, row by row", () => {
    page();
    const section = document.querySelector("section#for-you") as HTMLElement;
    expect(within(section).getByRole("heading", { level: 2 })).toHaveTextContent(FOR_YOU.title);
    for (const card of FOR_YOU.cards) expect(section).toHaveTextContent(card.title);
    expect(section).toHaveTextContent(FOR_YOU.typicalTitle);
    for (const row of TYPICAL) {
      expect(expander(row.title)).toBeInTheDocument();
      expect(phoneRow(row.title)).toHaveTextContent(row.sub);
    }
  });
});

describe("the typical rows on wider screens", () => {
  it("show the chips that fit, then how many more, every row closed", () => {
    page();
    for (const row of TYPICAL) {
      expect(expander(row.title)).toHaveAccessibleName(`Expand ${row.title}`);
      expect(expander(row.title)).toHaveAttribute("aria-expanded", "false");
      const shown = chipsBeside(row.title);
      expect(shown.length).toBeGreaterThan(0);
      expect(shown).toEqual(row.chips.slice(0, shown.length));
      const rest = row.chips.length - shown.length;
      if (rest > 0) {
        expect(moreIn(row.title)).toHaveTextContent(`+${rest} more`);
        expect(moreIn(row.title)).toHaveAttribute("aria-expanded", "false");
      } else {
        expect(moreIn(row.title)).toBeNull();
      }
    }
    // The first row's long chips don't all fit, so its "+N more" is there to test.
    expect(chipsBeside(FIRST.title).length).toBeLessThan(FIRST.chips.length);
  });

  it("open to every chip from '+N more' and close again from 'Show less'", () => {
    page();
    const closed = chipsBeside(FIRST.title);
    const more = moreIn(FIRST.title)!;
    expect(more).toHaveTextContent(`+${FIRST.chips.length - closed.length} more`);
    fireEvent.click(more);
    expect(chipsBeside(FIRST.title)).toEqual(FIRST.chips);
    expect(moreIn(FIRST.title)).toHaveTextContent(FOR_YOU.showLess);
    expect(moreIn(FIRST.title)).toHaveAttribute("aria-expanded", "true");
    expect(expander(FIRST.title)).toHaveAccessibleName(`Collapse ${FIRST.title}`);
    expect(expander(FIRST.title)).toHaveAttribute("aria-expanded", "true");
    expect(expander(SECOND.title)).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(moreIn(FIRST.title)!);
    expect(chipsBeside(FIRST.title)).toEqual(closed);
    expect(moreIn(FIRST.title)).toHaveTextContent(`+${FIRST.chips.length - closed.length} more`);
    expect(expander(FIRST.title)).toHaveAttribute("aria-expanded", "false");
  });

  it("open and close from the round button too", () => {
    page();
    const closed = chipsBeside(FIRST.title);
    fireEvent.click(expander(FIRST.title));
    expect(expander(FIRST.title)).toHaveAttribute("aria-expanded", "true");
    expect(chipsBeside(FIRST.title)).toEqual(FIRST.chips);
    fireEvent.click(screen.getByRole("button", { name: `Collapse ${FIRST.title}` }));
    expect(expander(FIRST.title)).toHaveAccessibleName(`Expand ${FIRST.title}`);
    expect(chipsBeside(FIRST.title)).toEqual(closed);
  });
});

/**
 * Mark, 4 Dec: "can we go back to how it was before", the rows as toggles, after trying every row
 * open on 3 Dec. As his phone board draws them: the first row open, the rest closed, and an open
 * row's chips in the strip that swipes.
 */
describe("the typical rows on phones", () => {
  it("start with the first row open and the rest closed", () => {
    page();
    expect(phoneRow(FIRST.title)).toHaveAttribute("aria-expanded", "true");
    expect(phoneChips(FIRST.title)).toEqual(FIRST.chips);
    for (const row of TYPICAL.slice(1)) {
      expect(phoneRow(row.title)).toHaveAttribute("aria-expanded", "false");
      expect(phoneChips(row.title)).toBeNull();
    }
  });

  it("open a row to all its chips and close it again", () => {
    page();
    const needs = TYPICAL.find((r) => r.kind === "gold")!;
    fireEvent.click(phoneRow(needs.title));
    expect(phoneRow(needs.title)).toHaveAttribute("aria-expanded", "true");
    expect(phoneChips(needs.title)).toEqual(needs.chips);
    fireEvent.click(phoneRow(needs.title));
    expect(phoneRow(needs.title)).toHaveAttribute("aria-expanded", "false");
    expect(phoneChips(needs.title)).toBeNull();

    fireEvent.click(phoneRow(FIRST.title));
    expect(phoneRow(FIRST.title)).toHaveAttribute("aria-expanded", "false");
    expect(phoneChips(FIRST.title)).toBeNull();
  });

  it("say to tap a row open, in the board's words", () => {
    page();
    expect(FOR_YOU.typicalHintPhone).toBe("Tap a row to open it");
    expect(screen.getByText(FOR_YOU.typicalHintPhone)).toBeInTheDocument();
  });
});
