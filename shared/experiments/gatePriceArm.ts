/**
 * The EUR 1.99 page's price test (Marcus, #all-loveiq, 24 Nov 2026: "Replace & Retire the 'Core
 * Archetype shown' pre-payment wall / funnel with the new 'Choose your price' … two version
 * a) 1.99 to pre-unlock b) choose your price to pre-unlock"). Half the free finishers meet
 * today's EUR 1.99 page (`fixed`); half meet his "Choose your price" page (`choose`, Claude
 * Design "Paygate exit pages", board "Paygate · €1,99 (Figma recreation) copy 2"), where they
 * pick EUR 1.99, 6.99, 19.99 or their own amount for the same pre-unlock (EUR 0 as an own
 * amount of 0 they confirm; it had its own tile until 27 Nov).
 *
 * THE SAME SPLIT AS MARK'S 50/50 (gateRevealArm.ts), on purpose: `choose` is the half that met
 * his "Core Archetype shown" page, so a reader whose survey sheets promised the archetype free
 * lands on a page that can give it for EUR 0, and today's page's half keeps its EUR 1.99. Its
 * own switch, `report_gate_choose_price`, retires that page: while it is on, nobody meets the
 * archetype reveal (gateRevealSwitch.ts).
 *
 * ITS OWN VALUES UNDER THE SAME KEY. The survey's server stamps `fixed` or `choose` in
 * `utm_tracker.gate_reveal_arm` while this test runs (never `control`/`reveal`), so the record
 * says which test a reader was in without a date, and no other key enters the tracker: the
 * funnel digest's channel sparklines leave that key out by name (20261124090000).
 *
 * THE PICKER TEST THAT REPLACED IT (Marcus, #all-loveiq, 7 Dec 2026: "retire 'fixed €1.99' and
 * start a new experiment based on the 'choose your price' where we turn 1.99 to 3.99"; board
 * "Paygate · €1,99 (Figma recreation) copy 4"). From its release nobody meets the EUR 1.99 page
 * while the switch is on: both halves choose. The half that chose already keeps today's picker
 * (`choose_199`); the half that met the EUR 1.99 page gets Marcus's (`choose_399`: EUR 6.99
 * first and picked, EUR 3.99 where 1.99 was). Its stamps are again its own values under the
 * same key, for the same reasons.
 */

import { assignGateRevealArm, isGateRevealArm, type GateRevealArm } from "./gateRevealArm";

export type GatePriceArm = "fixed" | "choose";

/** The picker test's halves: today's picker, and Marcus's with EUR 3.99 in place of 1.99. */
export type GatePickerArm = "choose_199" | "choose_399";

/** Any test's half, as `utm_tracker.gate_reveal_arm` and `payment.metadata.gateRevealArm` hold it. */
export type GateArmStamp = GateRevealArm | GatePriceArm | GatePickerArm;

/** The `experiment` name on the gate's exposure events while the price test ran. */
export const GATE_PRICE_EXPERIMENT = "gate_price_2026_11";

/** The `experiment` name on the gate's exposure events while the picker test runs. */
export const GATE_PICKER_EXPERIMENT = "gate_price_2026_12";

/**
 * When the picker test began on production: the moment its release went live, set at the
 * deploy as GATE_REVEAL_START_AT was. The price test's readout stops counting here, since a
 * reader it stamped `fixed` meets a picker from now on, and the picker test's readout counts
 * from here.
 */
export const GATE_PICKER_START_AT = "2026-12-09T02:30:00Z";

/**
 * When the picker test's readout counts from: the release of Marcus's changes of 9 Dec 2026 (a
 * €0 card on the exit page, the own amount drawn as a price tile, the EUR 3.99 picker's own
 * headline), which changed both halves' pages, so a reader who finished before it met another
 * test (Fatih, 9 Dec 2026: restart the readout at the release). A placeholder (11 Dec 2026,
 * 00:00 Berlin) until the deploy, which sets it to the planned go-live as GATE_PICKER_START_AT
 * was set: a value before the go-live would count readers of the earlier pages, one after it
 * drops the first hours. GATE_PICKER_START_AT stays the price test's end and the moment every
 * reader began to pick a price.
 */
export const GATE_PICKER_COUNT_FROM_AT = "2026-12-10T23:00:00Z";

export function isGatePriceArm(value: unknown): value is GatePriceArm {
  return value === "fixed" || value === "choose";
}

export function isGatePickerArm(value: unknown): value is GatePickerArm {
  return value === "choose_199" || value === "choose_399";
}

export function isGateArmStamp(value: unknown): value is GateArmStamp {
  return isGateRevealArm(value) || isGatePriceArm(value) || isGatePickerArm(value);
}

/**
 * This session's half: the half of Mark's 50/50 that met his new page chooses its price.
 * Pure and total, as assignGateRevealArm: no session id means today's page.
 */
export function assignGatePriceArm(sessionId: string | null | undefined): GatePriceArm {
  return assignGateRevealArm(sessionId) === "reveal" ? "choose" : "fixed";
}

/**
 * This session's picker: the price test's own halves, so the half that chose keeps today's
 * picker and the half that met the EUR 1.99 page gets Marcus's. Pure and total: no session id
 * meant the EUR 1.99 page's half, so it means Marcus's picker.
 */
export function assignGatePickerArm(sessionId: string | null | undefined): GatePickerArm {
  return assignGatePriceArm(sessionId) === "choose" ? "choose_199" : "choose_399";
}
