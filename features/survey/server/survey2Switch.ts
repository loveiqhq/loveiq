/**
 * Whether a visit to /survey starts Survey 2.0 (Mark's Survey Review, 19 Nov 2026: the new guide
 * before the first question and the 2.0 screens after it). One switch, `survey_2`, read with the
 * default OFF, so a missing row or an unreadable table gives the classic survey. While it is on,
 * every new survey is 2.0: it won its test against the classic one (28 Nov to 17 Dec 2026,
 * SURVEY_2_TEST_END). It decides only what a FRESH run gets: a draft keeps the order it began in
 * (resolveDraftQuestionOrderArm).
 *
 * `?order=survey2` previews 2.0, and `?order=control` / `?order=variant` the classic survey, where
 * previews are allowed: dev, previews and staging, and the e2e server, whose SURVEY_SHEETS_PREVIEW=1
 * (playwright.config.ts) opens the survey's previews. Never production. The e2e server is a
 * production build, so its browser can't read the preview itself: this answer carries it.
 */

import { isNonProdDeploy } from "@shared/env/is-non-prod-deploy";
import {
  isDetailsQuestionsArm,
  type DetailsQuestionsVisit,
} from "@shared/experiments/detailsQuestionsArm";
import { isMicroRewardsArm, type MicroRewardsVisit } from "@shared/experiments/microRewardsArm";
import { isFeatureEnabled } from "@shared/flags/system-flags";

const previewAllowed = () => isNonProdDeploy() || process.env.SURVEY_SHEETS_PREVIEW === "1";

export async function survey2ForVisit(order: string | string[] | undefined): Promise<boolean> {
  const param = Array.isArray(order) ? order[0] : order;
  if (previewAllowed() && param === "survey2") return true;
  if (previewAllowed() && (param === "control" || param === "variant")) return false;
  try {
    return (await isFeatureEnabled("survey_2", false)) === true;
  } catch {
    return false;
  }
}

/**
 * Which last questions a visit's Survey 2.0 asks (Mark's A/B test, card "New Survey 2.0
 * iteration", detailsQuestionsArm.ts). One switch, `survey_2_details`, read with the default OFF,
 * so a missing row or an unreadable table gives today's page (null). While it is on, "test": each
 * fresh Survey 2.0 run draws version A or B from its session id in the browser, which holds the
 * id. `?details=a` or `?details=b` previews that version where `?order=` previews, never in
 * production.
 */
export async function detailsQuestionsForVisit(
  details: string | string[] | undefined
): Promise<DetailsQuestionsVisit> {
  const param = Array.isArray(details) ? details[0] : details;
  if (previewAllowed() && isDetailsQuestionsArm(param)) return param;
  try {
    return (await isFeatureEnabled("survey_2_details", false)) === true ? "test" : null;
  } catch {
    return null;
  }
}

/**
 * Whether a visit's Survey 2.0 shows Mark's six micro-rewards (card "Six micro-rewards in
 * survey", microRewardsArm.ts). One switch, `survey_2_micro_rewards`, read with the default OFF,
 * so a missing row or an unreadable table gives none (null). While it is on, "test": each fresh
 * Survey 2.0 run draws its half from its session id in the browser. `?rewards=on` or
 * `?rewards=off` previews that half where `?order=` previews, never in production.
 */
export async function microRewardsForVisit(
  rewards: string | string[] | undefined
): Promise<MicroRewardsVisit> {
  const param = Array.isArray(rewards) ? rewards[0] : rewards;
  if (previewAllowed() && isMicroRewardsArm(param)) return param;
  try {
    return (await isFeatureEnabled("survey_2_micro_rewards", false)) === true ? "test" : null;
  } catch {
    return null;
  }
}
