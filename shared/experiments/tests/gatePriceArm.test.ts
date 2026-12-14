import { describe, expect, it } from "vitest";
import { assignGateRevealArm } from "@shared/experiments/gateRevealArm";
import {
  assignGatePickerArm,
  assignGatePriceArm,
  GATE_PICKER_COUNT_FROM_AT,
  GATE_PICKER_EXPERIMENT,
  GATE_PICKER_START_AT,
  GATE_PRICE_EXPERIMENT,
  isGateArmStamp,
  isGatePickerArm,
  isGatePriceArm,
} from "@shared/experiments/gatePriceArm";

const session = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

// Marcus, 24 Nov 2026: "Replace & Retire the 'Core Archetype shown' … with the new 'Choose your
// price'". The half that met that page chooses its price, so a reader its sheets told the
// archetype was free lands where EUR 0 is one of the prices.
describe("assignGatePriceArm", () => {
  it("is Mark's 50/50's own split: the reveal's half chooses, today's page's half stays", () => {
    for (let i = 0; i < 2_000; i += 1) {
      const id = session(i);
      expect(assignGatePriceArm(id)).toBe(
        assignGateRevealArm(id) === "reveal" ? "choose" : "fixed"
      );
    }
  });

  it("keeps a run with no session id on today's EUR 1.99 page", () => {
    for (const empty of [null, undefined, "", "   "]) {
      expect(assignGatePriceArm(empty)).toBe("fixed");
    }
  });

  it("names its exposure apart from the reveal's", () => {
    expect(GATE_PRICE_EXPERIMENT).toBe("gate_price_2026_11");
  });
});

// Marcus, 7 Dec 2026: "retire 'fixed €1.99' and start a new experiment based on the 'choose your
// price' where we turn 1.99 to 3.99". The half that met the EUR 1.99 page gets his EUR 3.99
// picker, so its readers who come back unpaid meet it in that page's place; the half already
// choosing keeps today's, so none of them meets new prices.
describe("assignGatePickerArm", () => {
  it("keeps the price test's halves: the choosing half keeps today's picker, the EUR 1.99 page's half gets the EUR 3.99 one", () => {
    for (let i = 0; i < 2_000; i += 1) {
      const id = session(i);
      expect(assignGatePickerArm(id)).toBe(
        assignGatePriceArm(id) === "choose" ? "choose_199" : "choose_399"
      );
    }
  });

  it("deals both pickers to about half the sessions each", () => {
    let cheap = 0;
    for (let i = 0; i < 2_000; i += 1)
      if (assignGatePickerArm(session(i)) === "choose_199") cheap += 1;
    expect(cheap).toBeGreaterThan(900);
    expect(cheap).toBeLessThan(1_100);
  });

  it("gives a run with no session id the EUR 3.99 picker, as the price test gave it the EUR 1.99 page's half", () => {
    for (const empty of [null, undefined, "", "   "]) {
      expect(assignGatePickerArm(empty)).toBe("choose_399");
    }
  });

  it("names its exposure apart from the test before it", () => {
    expect(GATE_PICKER_EXPERIMENT).toBe("gate_price_2026_12");
    expect(GATE_PICKER_EXPERIMENT).not.toBe(GATE_PRICE_EXPERIMENT);
  });

  it("starts at its release, an exact UTC moment after the price test began", () => {
    expect(GATE_PICKER_START_AT).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(Date.parse(GATE_PICKER_START_AT)).toBeGreaterThanOrEqual(
      Date.parse("2026-12-07T00:00:00Z")
    );
  });

  // Fatih, 9 Dec 2026: the readout restarts with the release of Marcus's 9 Dec changes, which
  // changed both halves' pages.
  it("restarts its readout's count at a later exact UTC moment, the release of Marcus's 9 Dec changes", () => {
    expect(GATE_PICKER_COUNT_FROM_AT).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(Date.parse(GATE_PICKER_COUNT_FROM_AT)).toBeGreaterThan(Date.parse(GATE_PICKER_START_AT));
  });
});

describe("its stamp under gate_reveal_arm", () => {
  it("knows its own halves, and either test's as a stamp", () => {
    expect(isGatePriceArm("fixed")).toBe(true);
    expect(isGatePriceArm("choose")).toBe(true);
    expect(isGatePriceArm("control")).toBe(false);
    expect(isGatePriceArm("reveal")).toBe(false);
    for (const v of ["fixed", "choose", "control", "reveal"]) expect(isGateArmStamp(v)).toBe(true);
    for (const v of ["", "Choose", null, undefined, 1]) expect(isGateArmStamp(v)).toBe(false);
  });

  it("knows the picker test's halves apart from the tests before it, and takes them as a stamp", () => {
    expect(isGatePickerArm("choose_199")).toBe(true);
    expect(isGatePickerArm("choose_399")).toBe(true);
    for (const v of ["fixed", "choose", "control", "reveal", "choose_299", "", null, undefined]) {
      expect(isGatePickerArm(v)).toBe(false);
    }
    expect(isGatePriceArm("choose_199")).toBe(false);
    expect(isGatePriceArm("choose_399")).toBe(false);
    for (const v of ["choose_199", "choose_399"]) expect(isGateArmStamp(v)).toBe(true);
    expect(isGateArmStamp("choose_299")).toBe(false);
  });
});
