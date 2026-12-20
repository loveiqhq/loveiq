import { INITIAL_UNLOCK_PRICE_CENTS } from "@features/report/logic/initialUnlockGate";

/**
 * What the site says is free, in one place: the home page's machine-readable data (its offer
 * and quiz), its FAQ and llms.txt all read this line (GEO/SEO phase 1, card 2, promised at the
 * 29 Oct sync).
 *
 * Marcus, 13 Nov: "we shouldn't make claims we can't deliver on". Until 9 Dec 2026 nothing
 * personal opened before EUR 1.99, so the line said "Reports start at €1.99". Since then (#967)
 * every free finisher chooses the price on the pre-unlock page: EUR 1.99 or 3.99 when money is
 * tight (by the picker test's half, shared/experiments/gatePriceArm.ts), 6.99, 19.99, an amount
 * of their own, or EUR 0 after "Are you sure?" (features/report/logic/choosePrice.ts). Each
 * opens the same first result, so the line names no amount: there is no floor to name, and it
 * holds on both halves (the follow-up card, 15 Dec sync).
 *
 * The line follows Choose your price's switch (`report_gate_choose_price`) by hand: off, the
 * EUR 1.99 page comes back and this line must name it again. AP's status line flags the switch
 * when it is off (features/admin/server/ap/state-check.ts).
 */

/**
 * The EUR 1.99 page's fixed entry price: "€1.99". The new landing page's How it works names it
 * until its test ends (18 Dec 2026), as changing one arm's step mid-test would skew the test.
 * Written out here rather than through the gate's `euros()`: the landing page renders in the
 * browser, and the gate's copy file has no business in its bundle.
 */
export const ENTRY_PRICE = `€${(INITIAL_UNLOCK_PRICE_CENTS / 100).toFixed(2)}`;

export const SURVEY_FREE_LINE =
  "The survey is free. You choose what you pay for your first result.";
