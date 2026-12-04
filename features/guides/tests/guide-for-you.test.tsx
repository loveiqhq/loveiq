// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FOR_YOU } from "@features/guides/content/body-confidence";
import { TYPICAL } from "@features/guides/content/body-confidence-lists";
import { ForYou } from "@features/guides/ui/ForYou";

/**
 * "Is this you?" (#for-you): how low body confidence in sex shows up, and the rows of what's
 * typical for it (Mark's board "MVP v2"): chips that open to all on wider screens, a strip of
 * chips that swipes on phones. Both are in the page; the stylesheet shows one.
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

/** A row on phones: the strip of its chips (named by the row's title), and the row around it. */
const phoneStrip = (title: string) => screen.getByRole("group", { name: title });
const phoneChips = (title: string) =>
  Array.from(phoneStrip(title).querySelectorAll("span"), (s) => s.textContent);
const phoneRow = (title: string) => phoneStrip(title).parentElement!.parentElement!;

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
 * Mark, 3 Dec: on phones "some of the aspects are listed rather than everything toggled away",
 * with "the horizontal scroll how it works when I opened the toggle". So every row is drawn as an
 * opened row was, its chips in the strip that swipes, and nothing opens or closes.
 */
describe("the typical rows on phones", () => {
  it("show every row's chips in a strip that swipes, with nothing to open", () => {
    page();
    for (const row of TYPICAL) {
      expect(phoneRow(row.title).textContent!.startsWith(row.title + row.sub)).toBe(true);
      expect(phoneChips(row.title)).toEqual(row.chips);
      expect(screen.queryByRole("button", { name: (n) => n.startsWith(row.title) })).toBeNull();
    }
  });

  it("say to swipe a row, as there is nothing to tap open", () => {
    page();
    const hint = screen.getByText(FOR_YOU.typicalHintPhone);
    expect(hint).toBeInTheDocument();
    expect(FOR_YOU.typicalHintPhone).not.toMatch(/\b(tap|open)\b/i);
  });
});
