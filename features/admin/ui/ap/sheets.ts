/**
 * The sheets between the survey's questions as AP-Analytics shows them (Mark's Survey copy
 * board, 17–18 Nov 2026): their names, where each sits in an order's question funnel, and their
 * rates. Where a sheet opens comes from the survey's own placements
 * (features/survey/surveySheets.ts), so the page follows the live survey when they move.
 */
import { rangeLabel } from "@features/admin/server/ap/filters";
import type { SheetFigures } from "@features/admin/server/ap/posthog";
import {
  AP_SHEET_IDS,
  isMicroRewardSheet,
  MISS_OUT_SHEET,
  SHEET_FIRST_DAYS,
  SHEET_LAST_DAYS,
  type ApSheetId,
} from "@features/admin/server/ap/sheet-days";
import type { QuestionRow } from "@features/admin/server/ap/survey";
import type { SurveyPayload } from "@features/admin/server/ap/survey-page";
import { MICRO_REWARDS, MICRO_REWARDS_REPLACE } from "@features/survey/survey2/microRewards";
import { SURVEY_2_DETAILS_QID } from "@features/survey/survey2/order";
import { isRetiredSheet, placementFor, SURVEY_SHEETS } from "@features/survey/surveySheets";
import { OPT_IN_QID } from "@features/survey/ui/questionOrder";

import { isRewardsOrder, isSurvey2Order, type SurveyOrder } from "./surveyOrders";

/**
 * Mark's names for the sheets, numbered in his order (his boxes 1 to 6, the survey's own order;
 * the premium survey upsell, 7, from his card of 9 Dec 2026), then the opt-in's miss-out sheet as
 * 8 (Eman, 25 Nov 2026). Three have something to tap, so a conversion: the State of Desire sheet's
 * "Email me a 5€ off code" box, the upsell's premium survey picked when Next was pressed (its
 * click-through, Mark: "track the clicks as a click through on the Sheets") and the miss-out
 * sheet's "Yes, I want to keep learning".
 *
 * `ownRate`: its conversion is read on its own row and stays out of the Conversion tile. The
 * upsell's pick is a fake door's, not an ask like the other two, so pooling it with them would
 * blur the tile.
 *
 * Then Mark's six micro-rewards in Survey 2.0 (card "Six micro-rewards in survey", 17 Dec 2026),
 * numbered as on his plan board and named for their questions: the statistics a question shows
 * once it is answered. Nothing to tap, and no sheet number (sheetNumber).
 */
export const SHEET_NAMES: Record<
  ApSheetId,
  { name: string; kind: string; tap?: true; ownRate?: true }
> = {
  science: { name: "Science · responsive desire", kind: "Research note in a bottom sheet" },
  trustpilot: { name: "Trustpilot testimonial", kind: "One real review in a bottom sheet" },
  expert: { name: "Expert quote", kind: "A researcher’s view in a bottom sheet" },
  halfway: { name: "Halfway · profile filling in", kind: "Halfway reward" },
  desire: { name: "State of Desire report promo", kind: "Stats + promo", tap: true },
  reportMap: { name: "How to read your report", kind: "Report map" },
  upsell: { name: "Premium survey upsell", kind: "Upgrade offer", tap: true, ownRate: true },
  [MISS_OUT_SHEET]: {
    name: "Opt-in · Sure you want to miss out?",
    kind: "Asks again after a No to the hints emails",
    tap: true,
  },
  microReward1: { name: "Micro-Reward 1 · 11003", kind: "Statistic under the answers" },
  microReward2: { name: "Micro-Reward 2 · 11001", kind: "Each answer's share, on the answers" },
  microReward3: { name: "Micro-Reward 3 · 02004", kind: "Each answer's share, on the answers" },
  microReward4: { name: "Micro-Reward 4 · 01002", kind: "Statistic under the answers" },
  microReward5: { name: "Micro-Reward 5 · 03010", kind: "Each answer's share, on the answers" },
  microReward6: { name: "Micro-Reward 6 · 09013", kind: "Statistic under the answers" },
};

/**
 * The sheets' badge colour: Mark's orange → orchid → violet (Survey copy board), each stop
 * darkened until white numbers read at 5:1 or better (his #fe6839, #bf66d9, #958ef6 give 2.8–3.4).
 */
export const SHEET_BADGE_BG = "bg-[linear-gradient(135deg,#c2410c_0%,#8e3fa8_50%,#5b52d6_100%)]";

/** A sheet's number, 1 to 8, as the page writes it; null for a micro-reward, which has none. */
export const sheetNumber = (id: ApSheetId): number | null =>
  isMicroRewardSheet(id) ? null : AP_SHEET_IDS.indexOf(id) + 1;

export interface SheetSpot {
  id: ApSheetId;
  /** Its number (sheetNumber): null for a micro-reward. */
  n: number | null;
  /** The question it comes after, as its index among the order's questions asked now. */
  after: number;
  /** The question it opens over (the one after it, for a sheet that opens on arriving). */
  q: number;
  /**
   * "After #32", "Before #27" for a sheet that opens on arriving at its question, or "On #62"
   * (the miss-out sheet on Survey 2.0's last page, a micro-reward on its question).
   */
  where: string;
}

/**
 * Where each sheet sits in one order's funnel, between two of the questions asked now: after
 * its question, before its question (only from the survey's `minIndex` on, so the expert's
 * sheet has no place in the old order, which asks its question third), or after the question
 * that leaves three to go. A sheet whose question is not asked in the order has none. Survey
 * 2.0's funnels (today's last page and each version of the test of its last questions) place
 * them at its own spots (survey2Placement). The miss-out sheet opens on leaving the opt-in (16015)
 * with a No: after it, wherever it stands (the classic survey's last question; versions A and B
 * ask it on a screen of its own). Today's Survey 2.0 asks the opt-in on its details page (00010),
 * its last screen, and opens the sheet there, on leaving the email: on that screen. A micro-reward
 * sits on its question in the funnels of the runs with micro-rewards, where it shows once the
 * question is answered; those runs never see the Science sheet (MICRO_REWARDS_REPLACE).
 */
export function sheetSpots(
  rows: QuestionRow[],
  order: SurveyOrder = "survey",
  /** Only these sheets (sheetsShown: those the range reaches). */
  keep: (id: ApSheetId) => boolean = () => true
): SheetSpot[] {
  const asked = rows.filter((r) => r.n > 0);
  const at = new Map(asked.map((r, i) => [r.id, i]));
  const spots: SheetSpot[] = [];
  SURVEY_SHEETS.forEach((def, k) => {
    if (!keep(def.id) || (isRewardsOrder(order) && def.id === MICRO_REWARDS_REPLACE)) return;
    const p = placementFor(def, isSurvey2Order(order) ? "survey2" : undefined);
    if (p.kind === "after") {
      const i = at.get(p.qId);
      if (i !== undefined)
        spots.push({ id: def.id, n: k + 1, after: i, q: i, where: `After #${asked[i]!.n}` });
    } else if (p.kind === "before") {
      const i = at.get(p.qId);
      if (i !== undefined && i > 0 && i >= p.minIndex)
        spots.push({ id: def.id, n: k + 1, after: i - 1, q: i, where: `Before #${asked[i]!.n}` });
    } else {
      const i = asked.length - 1 - p.left;
      if (i >= 0)
        spots.push({ id: def.id, n: k + 1, after: i, q: i, where: `After #${asked[i]!.n}` });
    }
  });
  const last = asked.length - 1;
  const optIn = at.get(OPT_IN_QID);
  if (keep(MISS_OUT_SHEET) && optIn !== undefined)
    spots.push({
      id: MISS_OUT_SHEET,
      n: sheetNumber(MISS_OUT_SHEET),
      after: optIn,
      q: optIn,
      where: `After #${asked[optIn]!.n}`,
    });
  else if (keep(MISS_OUT_SHEET) && last >= 0 && asked[last]!.id === SURVEY_2_DETAILS_QID)
    spots.push({
      id: MISS_OUT_SHEET,
      n: sheetNumber(MISS_OUT_SHEET),
      after: last,
      q: last,
      where: `On #${asked[last]!.n}`,
    });
  if (isRewardsOrder(order))
    for (const r of MICRO_REWARDS) {
      const i = at.get(r.qId);
      if (keep(r.apId) && i !== undefined)
        spots.push({ id: r.apId, n: null, after: i, q: i, where: `On #${asked[i]!.n}` });
    }
  return spots;
}

/** Left the survey with it open, of those whose outcome is known (null: nobody yet). */
export const sheetBounce = (f: SheetFigures | undefined) =>
  f && f.settled > 0 ? f.leftOpen / f.settled : null;

/** Tapped what it offers, of everyone it opened for: only for a sheet with something to tap. */
export const sheetConversion = (f: SheetFigures | undefined) =>
  f && f.saw > 0 ? f.ticked / f.saw : null;

/**
 * The Conversion tile: every tap over everyone the sheets with something to tap opened for (the
 * State of Desire and miss-out sheets), with the taps. Not the upsell's (`ownRate`): its row has it.
 */
export function tapConversion(bySheet: Partial<Record<ApSheetId, SheetFigures>> | undefined): {
  rate: number | null;
  taps: number;
} {
  const tapped = AP_SHEET_IDS.filter((id) => SHEET_NAMES[id].tap && !SHEET_NAMES[id].ownRate).map(
    (id) => bySheet?.[id]
  );
  const saw = tapped.reduce((n, f) => n + (f?.saw ?? 0), 0);
  const taps = tapped.reduce((n, f) => n + (f?.ticked ?? 0), 0);
  return { rate: saw > 0 ? taps / saw : null, taps };
}

/**
 * The last day a sheet that opens for nobody now opened (SHEET_LAST_DAYS); null while its switches
 * show it (`on`: the sheets on now), or for one that still opens.
 */
function lastDay(id: ApSheetId, on: readonly ApSheetId[] | null): string | null {
  return on?.includes(id) ? null : (SHEET_LAST_DAYS[id] ?? null);
}

/**
 * The sheets the page draws for its range: those the range reaches, from each one's first day to
 * its last, when it opens for nobody now. A sheet taken out (the halfway sheet) or shown to nobody
 * while its own switch is on is drawn only in a range that reaches its days, never pinned in every
 * one. The micro-rewards: from their switch's first switch-on to its switch-off, never when it
 * never went on.
 */
export const sheetsShown =
  (data: Pick<SurveyPayload, "sheets" | "range">) =>
  (id: ApSheetId): boolean => {
    if (isMicroRewardSheet(id)) {
      const days = data.sheets.microRewards;
      return !!days && data.range.to >= days.from && !(days.to && data.range.from > days.to);
    }
    const last = lastDay(id, data.sheets.on);
    return data.range.to >= SHEET_FIRST_DAYS[id] && !(last !== null && data.range.from > last);
  };

/**
 * What the Sheets table says under a sheet that doesn't open now: taken out (the halfway sheet),
 * shown to nobody since its last day (its own switch on, as the report map's was from 9 Dec 2026
 * until #973), or switched off.
 */
export function sheetStatus(id: ApSheetId, on: readonly ApSheetId[] | null): string | null {
  const last = lastDay(id, on);
  if (isRetiredSheet(id)) return `Taken out${last ? ` on ${rangeLabel(last, last)}` : ""}`;
  if (last) return `Shown to nobody since ${rangeLabel(last, last)}`;
  return on !== null && !on.includes(id) ? "Switched off now" : null;
}

/**
 * "17 Nov 2026" when the range starts before the sheet's first day (a micro-reward's: its
 * switch's first switch-on): its figures are from then.
 */
export function sheetCountedFrom(
  id: ApSheetId,
  data: Pick<SurveyPayload, "sheets" | "range">
): string | null {
  const first = isMicroRewardSheet(id) ? data.sheets.microRewards?.from : SHEET_FIRST_DAYS[id];
  return first && data.range.from < first ? rangeLabel(first, first) : null;
}
