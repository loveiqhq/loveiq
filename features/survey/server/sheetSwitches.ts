/**
 * The switches of the sheets between questions (features/survey/surveySheets.ts): one
 * system_flags row per sheet, read with the default OFF, so a missing row (none is seeded) or
 * an unreadable table shows no sheet. The flag's SYSTEM_FLAG_ environment variable set to
 * true turns one on without a row (shared/flags/system-flags.ts). In production each stays
 * off until it is cleared. Fatih, 14 Nov: 1, 2 and 5 now (both C13 orders meet them alike);
 * 3, the expert, after the C13 check-in (20 Nov 2026), because C13's control order asks its
 * question too early for it, so only one C13 half would see it (the test has ended since, and
 * every new run is asked the order where it opens); 4 and 6 with Mark's 50/50 of
 * his new EUR 1.99 page, when both halves meet them, each in its page's words (surveySheets.ts,
 * Mark 16 Nov). Since 8 Dec 2026, 6 is Mark's "How to read your report" and runs with Choose
 * your price instead. 7, the premium survey upsell (Mark's card, 9 Dec 2026), is the one sheet
 * whose row is seeded (off: 20261213010000), so the admin switch API can turn it on; the API
 * only updates rows that exist.
 */

import { areFeaturesEnabled, type SystemFlagKey } from "@shared/flags/system-flags";
import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import { isGatePriceEnabled } from "@features/report/server/gateRevealSwitch";
import {
  CHOOSE_PRICE_SHEETS,
  GATE_TEST_SHEETS,
  parseSheetsPreview,
  RETIRED_SHEETS,
  SURVEY_SHEET_IDS,
  type SurveySheetId,
} from "@features/survey/surveySheets";

export const SURVEY_SHEET_SWITCHES = {
  science: "survey_sheet_science",
  trustpilot: "survey_sheet_trustpilot",
  expert: "survey_sheet_expert",
  halfway: "survey_sheet_halfway",
  desire: "survey_sheet_desire",
  reportMap: "survey_sheet_report_map",
  upsell: "survey_sheet_upsell",
} as const satisfies Record<SurveySheetId, SystemFlagKey>;

/**
 * The sheets whose switch is on, in Mark's order, each with its price page:
 * - the one that tells what EUR 1.99 opens (GATE_TEST_SHEETS) is Mark's 50/50's, so it also
 *   needs that test's switch, `report_gate_archetype_reveal`, and never runs while
 *   `report_gate_choose_price` is on: Choose your price retired the test, and every reader then
 *   chooses their price, so nothing in it is true of their page (Fatih 24 Nov for the half that
 *   chose then; both halves in the picker test, Marcus 7 Dec);
 * - the one that tells the reader they choose their price (CHOOSE_PRICE_SHEETS, Mark's "How to
 *   read your report", 8 Dec) runs only while `report_gate_choose_price` is on.
 * SurveyEngine applies the same rule to the visit's own `gatePrice`, whatever a preview asks.
 */
export async function enabledSurveySheets(): Promise<SurveySheetId[]> {
  // One read for every sheet's switch and the two price switches (areFeaturesEnabled).
  const on = await areFeaturesEnabled(
    [
      ...SURVEY_SHEET_IDS.map((id) => SURVEY_SHEET_SWITCHES[id]),
      "report_gate_archetype_reveal",
      "report_gate_choose_price",
    ],
    false
  );
  const choosePrice = on[SURVEY_SHEET_IDS.length + 1] === true;
  const testOn = on[SURVEY_SHEET_IDS.length] === true && !choosePrice;
  return SURVEY_SHEET_IDS.filter(
    (id, i) =>
      on[i] === true &&
      (testOn || !GATE_TEST_SHEETS.has(id)) &&
      (choosePrice || !CHOOSE_PRICE_SHEETS.has(id))
  );
}

/**
 * Whether this visit's reader will choose their price (Choose your price, gatePriceArm.ts): its
 * switch, or a `?price=1` preview on dev, previews and staging, and on the production build the
 * end-to-end tests run against (SURVEY_SHEETS_PREVIEW=1, as for `?sheets=`), never production.
 * The engine then skips the sheet that tells what EUR 1.99 opens and shows the one that tells
 * the reader they choose (surveySheets.ts). Off on any failure.
 */
export async function gatePriceTestForVisit(
  preview: string | string[] | undefined
): Promise<boolean> {
  const param = Array.isArray(preview) ? preview[0] : preview;
  const previewable = isNonProdDeploy() || process.env.SURVEY_SHEETS_PREVIEW === "1";
  if (previewable && param === "1") return true;
  return isGatePriceEnabled().catch(() => false);
}

/**
 * The sheets a visit to /survey gets: those whose switch is on, plus a `?sheets=all` (or
 * `?sheets=science,halfway`) preview on dev, previews and staging, never production.
 * SURVEY_SHEETS_PREVIEW=1 allows the preview on the production build the end-to-end tests
 * run against; nothing else sets it. Any failure reading the switches shows none. A sheet taken
 * out of the survey (RETIRED_SHEETS: sheet 4 since 26 Nov 2026, Mark's ask of 25 Nov) never comes from its switch.
 */
export async function surveySheetsForVisit(
  preview: string | string[] | undefined
): Promise<SurveySheetId[]> {
  const previewed =
    isNonProdDeploy() || process.env.SURVEY_SHEETS_PREVIEW === "1"
      ? parseSheetsPreview(preview)
      : [];
  let switched: SurveySheetId[] = [];
  try {
    switched = await enabledSurveySheets();
  } catch {
    switched = [];
  }
  return SURVEY_SHEET_IDS.filter(
    (id) => previewed.includes(id) || (switched.includes(id) && !RETIRED_SHEETS.has(id))
  );
}
