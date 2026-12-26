/**
 * Survey 2.0's order (Mark's Survey Review, 19 Nov 2026: the "Working copy · new question order"
 * board on canvas LcXv9Kc2vTQR1jGhacobak; on 24 Nov he placed the expert question, 17004, right
 * after the price question).
 *
 * Its own list, never derived from the classic one: a 2.0 draft resumes by its saved position in
 * THIS list, so it must not change while 2.0 is live: the expert question, retired since, is hidden
 * instead (HIDDEN_QIDS), and a run that had answered it keeps it. Two of its entries are screens, not
 * questions: the areas of 16016 (`16016a`, Mark's to-do 5 splits 16016 into two steps) and the
 * one-page details (`00010`), which writes the five answers the classic survey asks one by one.
 */

import type { DetailsQuestionsArm } from "@shared/experiments/detailsQuestionsArm";
import type { MicroRewardsArm } from "@shared/experiments/microRewardsArm";

/** The details page: name, email, opt-in, country and postal code on one screen. */
export const SURVEY_2_DETAILS_QID = "00010";

/**
 * Version B's page in the test of Survey 2.0's last questions: name and email on one screen. Its
 * own id, so its numbers never mix with today's page's.
 */
export const SURVEY_2_DETAILS_B_QID = "00011";

/**
 * The last screens each version of that test asks in the details page's place
 * (shared/experiments/detailsQuestionsArm.ts, Mark's boards of 17 Dec 2026): A the email, the
 * newsletter and the name, each on its own screen; B its page, then the newsletter. Neither asks
 * for country or postal code.
 */
export const SURVEY_2_ENDINGS: Readonly<Record<DetailsQuestionsArm, readonly string[]>> = {
  a: ["00000", "16015", "00001"],
  b: [SURVEY_2_DETAILS_B_QID, "16015"],
};

/**
 * How long Survey 2.0 takes, as Mark's short guide tells it ("It takes about 9 minutes from start
 * to finish"): its progress and the sheets' minutes left count from it, the classic survey's from
 * its own 15 (SurveyProgress). One figure, so the guide and the bar never disagree.
 */
export const SURVEY_2_MINUTES = 9;

/**
 * How long the classic survey takes: the 15 its progress bar counts from (SurveyProgress, since
 * the question screen of 4 Oct 2026) and its intro says ("For ~15 min"). The short guide tells a
 * classic run this figure when it shows the guide to every run (survey_guide_all, SurveyPage).
 */
export const CLASSIC_SURVEY_MINUTES = 15;

/** The first of 16016's two screens: up to two of its 13 areas. Never submitted. */
export const SURVEY_2_AREAS_QID = "16016a";

/**
 * The answers the details page writes, under the ids every reader of them already uses. The
 * country (15001) left it on 19 Dec 2026: the survey route fills it from the reader's network.
 */
export const DETAILS_ANSWER_QIDS = ["00001", "00000", "16015"] as const;

// prettier-ignore
export const SURVEY_2_ORDER: readonly string[] = [
  "10003", "11003", "11002", "11001", "03013", "10004", "02003", "10005", "10002", "11004",
  "01002", "02002", "02004", "03003", "03004", "03005", "03006", "03008", "03009", "03010",
  "03011", "03012", "08002", "08003", "08004", "08005", "08006", "08012", "09013", "14020",
  "14021", "01005", "02001", "01006", "15003", "15004", "15005", "15006", "15007", "15008",
  "15009", "15010", "16001", "16002", "16005", "16006", "16007", SURVEY_2_AREAS_QID, "16016",
  "16017", "16018", "16011", "16012", "16013", "16014", "16019", "16020", "17001", "17002",
  "17003", "17004", SURVEY_2_DETAILS_QID,
];

/**
 * Survey 2.0's order in the half that sees Mark's six micro-rewards (card "Six micro-rewards in
 * survey", plan board of 17 Dec 2026): three of their questions sit later, "to spread the echoes
 * out", 01002 after 08005, 03010 after 15006 and 09013 after the topics of 16016, so a fresh run
 * asks them as questions 25, 37 and 49 (from 11, 20 and 29). Moved, not swapped: the questions
 * between move up one or two. Its own list for the same reason as SURVEY_2_ORDER: a draft in this
 * half resumes by its position in it (resolveMicroRewardsArm keeps the half).
 */
// prettier-ignore
export const SURVEY_2_MICRO_REWARDS_ORDER: readonly string[] = [
  "10003", "11003", "11002", "11001", "03013", "10004", "02003", "10005", "10002", "11004",
  "02002", "02004", "03003", "03004", "03005", "03006", "03008", "03009", "03011", "03012",
  "08002", "08003", "08004", "08005", "01002", "08006", "08012", "14020", "14021", "01005",
  "02001", "01006", "15003", "15004", "15005", "15006", "03010", "15007", "15008", "15009",
  "15010", "16001", "16002", "16005", "16006", "16007", SURVEY_2_AREAS_QID, "16016", "09013",
  "16017", "16018", "16011", "16012", "16013", "16014", "16019", "16020", "17001", "17002",
  "17003", "17004", SURVEY_2_DETAILS_QID,
];

/**
 * Survey 2.0's order for a run: SURVEY_2_ORDER, or the micro-rewards half's order (`rewards`
 * "on"), with its version's last screens in the details page's place (null: today's page). Every
 * screen before them keeps its position, so a run resumes by it; a run keeps its version and its
 * half (resolveDetailsQuestionsArm, resolveMicroRewardsArm).
 */
export function survey2Order(
  details: DetailsQuestionsArm | null,
  rewards: MicroRewardsArm | null = null
): readonly string[] {
  const order = rewards === "on" ? SURVEY_2_MICRO_REWARDS_ORDER : SURVEY_2_ORDER;
  if (!details) return order;
  return order.flatMap((qId) => (qId === SURVEY_2_DETAILS_QID ? SURVEY_2_ENDINGS[details] : [qId]));
}
