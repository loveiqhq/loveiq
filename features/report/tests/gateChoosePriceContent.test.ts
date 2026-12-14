import { describe, expect, it } from "vitest";
import { CHOOSE_PRICE_MENUS } from "@features/report/logic/choosePrice";
import { GATE_CHOOSE_COPY, tileNote } from "@features/report/ui/gate/gateChoosePriceContent";
import type { GatePickerArm } from "@shared/experiments/gatePriceArm";

const PICKERS: ReadonlyArray<GatePickerArm> = ["choose_199", "choose_399"];

// Today's picker is Marcus's board "copy 3" (27 Nov 2026); his "copy 4" (7 Dec 2026) changes the
// tiles' order and notes, the why box's second row and the guide's first row, nothing else.
describe("each picker's words", () => {
  it("note today's tiles as they are live", () => {
    expect(CHOOSE_PRICE_MENUS.choose_199.map((t) => tileNote("choose_199", t.option))).toEqual([
      "If money is tight",
      "Recommended",
      "Support our research",
    ]);
  });

  // Fatih, 7 Dec 2026: "If the money is tight" under EUR 3.99, where the board writes "If money
  // is tight" (his call on minor copy). Today's picker keeps its EUR 1.99 words.
  it("note Marcus's tiles: EUR 6.99 is the most fair, EUR 3.99 is for when the money is tight", () => {
    expect(CHOOSE_PRICE_MENUS.choose_399.map((t) => tileNote("choose_399", t.option))).toEqual([
      "Most fair",
      "If the money is tight",
      "Support our research",
    ]);
  });

  it("price the why box's second row and its mark at the picker's money-is-tight tile", () => {
    expect(GATE_CHOOSE_COPY.why("choose_199").rows[1]).toEqual({
      strong: "Really can’t afford more?",
      text: " Then €1.99 is fair.",
    });
    expect(GATE_CHOOSE_COPY.why("choose_199").lowMark).toBe("€1.99");
    expect(GATE_CHOOSE_COPY.why("choose_399").rows[1]).toEqual({
      strong: "Really can’t afford more?",
      text: " Then €3.99 is fair.",
    });
    expect(GATE_CHOOSE_COPY.why("choose_399").lowMark).toBe("€3.99");
  });

  it("start the income guide at that tile too, its other rows the same on both", () => {
    const rows = (arm: GatePickerArm) =>
      GATE_CHOOSE_COPY.why(arm).guide.rows.map((r) => `${r.income} · ${r.price}`);
    expect(rows("choose_199")).toEqual([
      "Under €500 · €1.99",
      "€500 to €2,000 · €6.99",
      "Over €2,000 · €19.99 or more",
    ]);
    expect(rows("choose_399")).toEqual([
      "Under €500 · €3.99",
      "€500 to €2,000 · €6.99",
      "Over €2,000 · €19.99 or more",
    ]);
  });

  it("keep the rest of the box the same on both", () => {
    const [a, b] = PICKERS.map((arm) => GATE_CHOOSE_COPY.why(arm));
    expect(b!.title).toBe(a!.title);
    expect(b!.lead).toBe(a!.lead);
    expect([b!.rows[0], b!.rows[2]]).toEqual([a!.rows[0], a!.rows[2]]);
    expect(b!.guide.caption).toBe(a!.guide.caption);
  });
});
