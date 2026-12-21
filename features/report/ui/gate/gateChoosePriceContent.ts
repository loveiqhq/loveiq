import {
  tightOption,
  tileCents,
  type ChoosePriceTileOption,
  type MenuOption,
} from "@features/report/logic/choosePrice";
import type { GatePickerArm } from "@shared/experiments/gatePriceArm";
import { GATE_COPY, euros } from "./gateContent";

/**
 * Every word the "Choose your price" half of the EUR 1.99 page test adds to the gate (Marcus's
 * board "Paygate · €1,99 (Figma recreation) copy 2", Claude Design "Paygate exit pages", RFD
 * 24 Nov 2026, and his hotfix of 27 Nov: board "copy 3", EUR 1.99 "If money is tight" in the EUR
 * 0 tile's place, and "Custom €0,00 · Are you sure?"; shared/experiments/gatePriceArm.ts).
 * Everything else on that page is today's gate, word for word (gateContent.ts): the boards only
 * change the headline, the card, the box under it and the sheet an own amount of EUR 0 opens.
 *
 * The picker test's other half (`choose_399`, his board "copy 4", 7 Dec 2026) changes the tiles'
 * order and notes, EUR 3.99 where 1.99 was in the box's second row and its mark, and the guide's
 * first row; its "Are you sure?" sheet is the same board with its picker's prices. On 9 Dec
 * ("many users don't seem to get they can unlock for 0€") it also took a headline, a badge and a
 * card title of its own (`head`), and both halves an own amount drawn as a fourth price tile,
 * "Or set your own". Fatih's hotfix of 19 Dec (board "copy 2" in Claude Design's "Paygate
 * journey") put dashes in that field where "0.00" stood, and a line under the tiles on both
 * halves: EUR 0 is a valid price.
 * As the gate's other words (gateContent.ts):
 *   - prices print as the gate prints them, "€6.99" where the board writes "€6,99", and the
 *     income guide's "€2.000" as "€2,000" beside them;
 *   - headings are in the report's 02.10 heading case (logic/titleCase.ts);
 *   - the guarantee, the four lines under it and the badge are today's card's, so the board's
 *     older "4× full chapters" and "Premium Report" stay as the live card words them.
 */

/**
 * The exit page's "Choose your price" buttons (exit/PreUnlockExit.tsx): back on the gate, the
 * gate brings its picker into view (InitialUnlockGate).
 */
export const GATE_PICK_PRICE_EVENT = "iug:pick-price";

/**
 * The exit page's "Unlock for €0" (exit/PreUnlockExit.tsx, Marcus's board "Main-c07s", 9 Dec
 * 2026): back on the gate, the gate opens its "Are you sure?" sheet (InitialUnlockGate), whose
 * "Yes, continue for free" stays the only button that takes EUR 0.
 */
export const GATE_ZERO_SHEET_EVENT = "iug:zero-sheet";

/** A heading in two runs, its `emph` in the brand gradient. */
interface ChooseHeadline {
  lead: string;
  emph: string;
}

/** The card's title: its `emph`, if any, in the brand gradient between `lead` and `tail`. */
interface ChooseCardTitle {
  lead: string;
  emph?: string;
  tail?: string;
}

export const GATE_CHOOSE_COPY = {
  /**
   * Each picker's headline, the badge over its card and the card's title. Today's picker keeps
   * its board's: "Unlock your" over today's "Sexual Archetypes", today's badge, and "Pay what is
   * fair to you, choose a price." with "fair" in the brand gradient. Marcus's EUR 3.99 picker
   * reads his board "copy 4" of 9 Dec 2026: "Choose a price / fair to you", "Unlock your report"
   * and "Pick any price or set one", which says before any tile that the reader sets the price.
   */
  head: {
    choose_199: {
      headline: { lead: "Unlock Your", emph: GATE_COPY.headline.emph },
      badge: GATE_COPY.card.badge,
      title: { lead: "Pay What Is ", emph: "Fair", tail: " to You, Choose a Price." },
    },
    choose_399: {
      headline: { lead: "Choose a Price", emph: "Fair to You" },
      badge: "Unlock your report",
      title: { lead: "Pick Any Price or Set One" },
    },
  } satisfies {
    [A in GatePickerArm]: { headline: ChooseHeadline; badge: string; title: ChooseCardTitle };
  },
  card: {
    /** The tiles' radio group, as the board names it. */
    group: "Choose your price",
    /**
     * Each picker's tile notes, as its board words them (tileNote), but EUR 3.99's: "If the money
     * is tight", Fatih's words (7 Dec 2026), where the board writes "If money is tight".
     */
    notes: {
      choose_199: {
        tight: "If money is tight",
        fair: "Recommended",
        support: "Support our research",
      },
      choose_399: {
        fair: "Most fair",
        tight399: "If the money is tight",
        support: "Support our research",
      },
    } satisfies { [A in GatePickerArm]: Record<MenuOption<A>, string> },
    /** The own amount's words under its field (boards "copy 3" and "copy 4", 9 Dec 2026). */
    own: "Or set your own",
    /** Dashes, so the empty field doesn't read as EUR 0 typed in (the board's "–,––"). */
    ownPlaceholder: "–.––",
    ownAria: "Your own amount in euros",
    /** Under the tiles, on both halves (Fatih's hotfix of 19 Dec 2026). */
    zeroNote: "€0 is a valid price too.",
    /**
     * Shown only while the typed amount can't be charged (logic/choosePrice.ts). It names EUR 0
     * first, as the line under it does, so a red "from €0.50" never reads as EUR 0 refused
     * (Eman, 21 Dec 2026).
     */
    ownRange: (minCents: number, maxCents: number) =>
      `Your own amount can be €0, or from ${euros(minCents)} to ${euros(maxCents)}.`,
    cta: {
      /** An own amount of EUR 0: the button opens the "Are you sure?" sheet (`zero`). */
      free: "Get my result for free",
      paid: (cents: number) => `Unlock for ${euros(cents)}`,
      empty: "Enter your amount",
    },
    /** The board's new first line under the guarantee (Mark's "V5", 24 Nov). */
    oneTime: { strong: "One-time payment", text: ", no subscription" },
  },
  /** The box under the card on a picker: its EUR 1.99 or 3.99 in the second row and the guide. */
  why: (arm: GatePickerArm) => {
    const low = euros(tileCents(tightOption(arm)));
    return {
      title: "Why You Choose the Price",
      lead: "We believe in fairness. So you set the price, not us.",
      rows: [
        { strong: "Knowing your sexuality", text: " shouldn’t depend on your budget." },
        { strong: "Really can’t afford more?", text: ` Then ${low} is fair.` },
        {
          strong: "Paying more",
          text: " keeps it affordable for those who can’t, and funds our research.",
        },
      ],
      /** The board's "€1,99" or "€3,99" mark on the second row (the EUR 0 mark before 27 Nov). */
      lowMark: low,
      guide: {
        caption: "A fair guide by monthly net income",
        rows: [
          { income: "Under €500", price: low, highlight: false },
          { income: "€500 to €2,000", price: euros(tileCents("fair")), highlight: false },
          {
            income: "Over €2,000",
            price: `${euros(tileCents("support"))} or more`,
            highlight: true,
          },
        ],
      },
    };
  },
  /**
   * The board "Custom €0,00 · Are you sure?": the sheet an own amount of EUR 0 opens. Its guide
   * is the box's (`why(arm).guide`), its prices the picker's three tiles' from the lowest up,
   * EUR 6.99 picked as it opens.
   */
  zero: {
    /** "Are you sure? €0,00 means free.", the amount in the brand gradient. */
    title: { lead: "Are You Sure? ", amount: "€0.00", tail: " Means Free." },
    body: "That’s okay if money is really tight. We believe in fairness, so you set the price, not us.",
    point: {
      strong: "Every payment",
      text: " keeps LoveIQ affordable for those who can’t pay more, and funds our research.",
    },
    /** The three prices' group, for a screen reader (the board draws no label). */
    prices: "Choose a price",
    cta: (cents: number) => `Unlock for ${euros(cents)}`,
    free: "Yes, continue for free",
    /** The handle at its top, a button for whoever can't swipe. */
    close: "Close",
  },
  sticky: {
    free: "Get my result for free",
    paid: (cents: number) => `Unlock for ${euros(cents)} now`,
    empty: "Enter your amount",
  },
  checkout: {
    /** "Get my result for free" while the free unlock is written. */
    opening: "Opening your result…",
  },
} as const;

/** A tile's note on a picker, as its board words it; nothing for a tile it doesn't show. */
export function tileNote(arm: GatePickerArm, option: ChoosePriceTileOption): string {
  const notes: Partial<Record<ChoosePriceTileOption, string>> = GATE_CHOOSE_COPY.card.notes[arm];
  return notes[option] ?? "";
}
