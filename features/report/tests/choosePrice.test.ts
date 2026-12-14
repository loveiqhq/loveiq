import { describe, expect, it } from "vitest";
import {
  CHOOSE_PRICE_CUSTOM_MAX_CENTS,
  CHOOSE_PRICE_CUSTOM_MIN_CENTS,
  CHOOSE_PRICE_DEFAULT,
  CHOOSE_PRICE_MENUS,
  chosenPriceCents,
  isChoosePriceOption,
  isFreeOwnAmount,
  parseAmountCents,
  tightOption,
  tileCents,
} from "@features/report/logic/choosePrice";
import type { GatePickerArm } from "@shared/experiments/gatePriceArm";

const PICKERS: ReadonlyArray<GatePickerArm> = ["choose_199", "choose_399"];

// Today's picker is Marcus's board "Paygate · €1,99 (Figma recreation) copy 3" (hotfix, 27 Nov
// 2026), after the RFD's "copy 2" (24 Nov): EUR 1.99 "If money is tight" took the EUR 0 tile's
// place. His "copy 4" (7 Dec 2026) is the picker test's other half: EUR 1.99 turns 3.99 and
// EUR 6.99 leads.
describe("the two pickers", () => {
  it("keep today's tiles for the choosing half: EUR 1.99 if money is tight, 6.99, 19.99, then an own amount", () => {
    expect(CHOOSE_PRICE_MENUS.choose_199).toEqual([
      { option: "tight", cents: 199 },
      { option: "fair", cents: 699 },
      { option: "support", cents: 1999 },
    ]);
  });

  it("draw Marcus's board for the EUR 1.99 page's half: EUR 6.99 first, 3.99 where 1.99 was, 19.99, then an own amount", () => {
    expect(CHOOSE_PRICE_MENUS.choose_399).toEqual([
      { option: "fair", cents: 699 },
      { option: "tight399", cents: 399 },
      { option: "support", cents: 1999 },
    ]);
  });

  it("both open with EUR 6.99 picked", () => {
    expect(CHOOSE_PRICE_DEFAULT).toBe("fair");
    for (const arm of PICKERS) {
      expect(CHOOSE_PRICE_MENUS[arm].map((tile) => tile.option)).toContain(CHOOSE_PRICE_DEFAULT);
    }
  });

  it("name each half's money-is-tight tile, a pick of its own so EUR 1.99 and 3.99 sales stay apart", () => {
    expect(tightOption("choose_199")).toBe("tight");
    expect(tightOption("choose_399")).toBe("tight399");
    expect(tileCents("tight")).toBe(199);
    expect(tileCents("tight399")).toBe(399);
  });
});

describe("chosenPriceCents", () => {
  it("charges each tile its own price on the picker that shows it, whatever amount comes with it", () => {
    expect(chosenPriceCents("choose_199", "tight", 500)).toBe(199);
    expect(chosenPriceCents("choose_199", "fair")).toBe(699);
    expect(chosenPriceCents("choose_199", "support", 1)).toBe(1999);
    expect(chosenPriceCents("choose_399", "tight399", 500)).toBe(399);
    expect(chosenPriceCents("choose_399", "fair")).toBe(699);
    expect(chosenPriceCents("choose_399", "support", 1)).toBe(1999);
  });

  it("refuses a tile the reader's picker doesn't show: no EUR 1.99 on Marcus's, no EUR 3.99 on today's", () => {
    expect(chosenPriceCents("choose_399", "tight")).toBeNull();
    expect(chosenPriceCents("choose_199", "tight399")).toBeNull();
  });

  it("still takes EUR 0 on either picker with no tile of its own: an own amount of 0, confirmed on the page", () => {
    for (const arm of PICKERS) expect(chosenPriceCents(arm, "free", 500)).toBe(0);
    for (const zero of ["0", "0,00", "0.0", "€ 0", " 0 ", ",0"]) {
      expect(isFreeOwnAmount(zero)).toBe(true);
    }
    for (const other of ["", " ", "0,01", "0.5", "abc", "-0", "00,001"]) {
      expect(isFreeOwnAmount(other)).toBe(false);
    }
  });

  it("charges an own amount on either picker only from Stripe's EUR 0.50 to EUR 100, in whole cents", () => {
    expect(CHOOSE_PRICE_CUSTOM_MIN_CENTS).toBe(50);
    expect(CHOOSE_PRICE_CUSTOM_MAX_CENTS).toBe(10_000);
    for (const arm of PICKERS) {
      expect(chosenPriceCents(arm, "custom", 50)).toBe(50);
      expect(chosenPriceCents(arm, "custom", 450)).toBe(450);
      expect(chosenPriceCents(arm, "custom", 10_000)).toBe(10_000);
      for (const bad of [49, 0, -100, 10_001, 4.5, Number.NaN, null, undefined]) {
        expect(chosenPriceCents(arm, "custom", bad)).toBeNull();
      }
    }
  });

  it("knows its options", () => {
    for (const o of ["free", "tight", "tight399", "fair", "support", "custom"])
      expect(isChoosePriceOption(o)).toBe(true);
    for (const o of ["", "Fair", "own", "tight299", null])
      expect(isChoosePriceOption(o)).toBe(false);
  });
});

describe("parseAmountCents", () => {
  it("reads a comma or a point for the cents, with or without the euro sign", () => {
    expect(parseAmountCents("6,99")).toBe(699);
    expect(parseAmountCents("6.99")).toBe(699);
    expect(parseAmountCents("7")).toBe(700);
    expect(parseAmountCents("€ 7")).toBe(700);
    expect(parseAmountCents(" 4,5 ")).toBe(450);
    expect(parseAmountCents(",5")).toBe(50);
    expect(parseAmountCents("0.29")).toBe(29);
    expect(parseAmountCents("12.")).toBe(1200);
  });

  it("reads nothing else: no fractions of a cent, signs, words or thousands", () => {
    for (const bad of ["", " ", "abc", "-5", "6.999", "1.000,50", "6,9,9", "1e3", "€"]) {
      expect(parseAmountCents(bad)).toBeNull();
    }
  });
});
