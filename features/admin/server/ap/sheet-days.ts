/**
 * The survey's sheets as AP reads them, and the days each opened and stopped opening. Moved out of
 * posthog.ts (round 4, 13 Dec 2026): the Survey page's browser code read them from there, so it
 * took in the server's logger and crypto, whose polyfill's eval the CSP blocked on every load.
 * Nothing here may import server code: the browser reads this file.
 */
import { MICRO_REWARD_AP_IDS, type MicroRewardApId } from "@features/survey/survey2/microRewards";
import { SURVEY_SHEET_IDS, type SurveySheetId } from "@features/survey/surveySheets";

/**
 * The first day a sheet between the survey's questions opened on the live site: the opt-in's
 * miss-out sheet on 16 Nov 2026 (Mark's six followed on 17 Nov, the expert's and State of
 * Desire's on 18 Nov).
 */
export const SHEETS_FROM = "2026-11-16";

/**
 * The opt-in's "Sure you want to miss out?" sheet (features/survey/optInSheet.ts): AP's last
 * sheet, after the survey's own. It has no switch (always on) and its own events,
 * survey_optin_sheet_shown and survey_optin_sheet_closed, whose `outcome` "yes" is its tap.
 */
export const MISS_OUT_SHEET = "missOut";

/**
 * The sheets AP reads: the survey's (features/survey/surveySheets.ts), the miss-out sheet, then
 * Mark's six micro-rewards (features/survey/survey2/microRewards.ts), whose statistics send the
 * sheets' events under ids of their own. AP-only, as the miss-out sheet is: they have one switch
 * between them (survey_2_micro_rewards) and no placement of the sheets' kind.
 */
export type ApSheetId = SurveySheetId | typeof MISS_OUT_SHEET | MicroRewardApId;
export const AP_SHEET_IDS: readonly ApSheetId[] = [
  ...SURVEY_SHEET_IDS,
  MISS_OUT_SHEET,
  ...MICRO_REWARD_AP_IDS,
];

/** One of the six micro-rewards, read with the sheets. */
export const isMicroRewardSheet = (id: string): id is MicroRewardApId =>
  (MICRO_REWARD_AP_IDS as readonly string[]).includes(id);

/**
 * Each sheet's first day on the live site (Berlin), from its switch's switch-on in system_flags
 * (the miss-out sheet has no switch: its release). A range that starts earlier counts it from then.
 * The micro-rewards have none here: their first day is their switch's first switch-on, read with
 * the page (switchSpell), so no follow-up has to write it in.
 */
export const SHEET_FIRST_DAYS: Readonly<Record<Exclude<ApSheetId, MicroRewardApId>, string>> = {
  science: "2026-11-17",
  trustpilot: "2026-11-17",
  expert: "2026-11-18",
  halfway: "2026-11-17",
  desire: "2026-11-18",
  reportMap: "2026-11-17",
  // The premium survey upsell: its switch went on 17 Dec 2026 at 19:10 Berlin.
  upsell: "2026-12-17",
  [MISS_OUT_SHEET]: SHEETS_FROM,
};

/**
 * The last day (Berlin) each sheet that opens for nobody now opened on the live site, from
 * PostHog's last survey_sheet_shown: the halfway sheet, taken out for everyone on 26 Nov 2026
 * (RETIRED_SHEETS). A range from the next day has nothing of it. The report map has none: it
 * opened for nobody from 9 Dec 2026, when every reader began to choose a price (#967) and it still
 * told what €1.99 opens, until "How to read your report" made it the sheet of those who choose (#973).
 */
export const SHEET_LAST_DAYS: Readonly<Partial<Record<ApSheetId, string>>> = {
  halfway: "2026-11-26",
};
