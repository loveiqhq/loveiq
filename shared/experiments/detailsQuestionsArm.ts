/**
 * The test of Survey 2.0's last questions (Mark, card "New Survey 2.0 iteration", 17 Dec 2026).
 * Survey 2.0 ends on one page that asks for name, email, newsletter, country and postal code
 * (00010). Version A asks the email, the newsletter and the name on screens of their own; version
 * B the name and email on one page (00011), then the newsletter. Neither asks for country or
 * postal code. Behind the `survey_2_details` switch (features/survey/server/survey2Switch.ts).
 *
 * HOW THE VERSION IS DRAWN. Like the email question test (`emailQuestionArm.ts`), from the survey
 * session id salted with this experiment's name: stable across reloads and back-navigation, and
 * recomputable for every stored session, the drop-offs included. The salt keeps its halves
 * independent of every earlier test drawn from the same sessions.
 *
 * WHO GETS ONE. Only a fresh Survey 2.0 run while the switch is on. A run begun before keeps
 * today's page, and a run keeps its version when the switch goes off, as a draft keeps its order:
 * the survey resumes by position (resolveDetailsQuestionsArm).
 *
 * READING THE RESULT: FROM THE SWITCH-ON, ALWAYS. The draw is a pure function of the session id,
 * so it gives a version to every session ever recorded, including all the ones that saw today's
 * page. AP counts the test from the minute the switch went on.
 */

import {
  hasProgress,
  isSurvey2Run,
  type DraftProgress,
} from "@shared/experiments/questionOrderArm";
import { sessionArmHash } from "@shared/experiments/sessionHash";

export type DetailsQuestionsArm = "a" | "b";

/**
 * What a visit's page answers (features/survey/server/survey2Switch.ts): the version a preview
 * names, "test" while the switch is on (each fresh run draws its own), null for today's page.
 */
export type DetailsQuestionsVisit = DetailsQuestionsArm | "test" | null;

/** The experiment's name in analytics and its salt. */
export const DETAILS_QUESTIONS_EXPERIMENT = "survey-2-details";

export function isDetailsQuestionsArm(value: unknown): value is DetailsQuestionsArm {
  return value === "a" || value === "b";
}

/**
 * The version this session draws. Pure, deterministic and total: the same session id always draws
 * the same version, and an absent one none, so that run keeps today's page. In a browser there
 * always is one: where storage is blocked, `getSessionId` makes a new id on every page load.
 */
export function assignDetailsQuestionsArm(
  sessionId: string | null | undefined
): DetailsQuestionsArm | null {
  if (!sessionId?.trim()) return null;
  return sessionArmHash(`${DETAILS_QUESTIONS_EXPERIMENT}:${sessionId}`) % 2 === 0 ? "a" : "b";
}

/**
 * The last questions a run asks: null for today's page, else its version. Only a Survey 2.0 run
 * (`survey2`) has one. A preview's version wins; then the version the draft recorded, even after the
 * switch goes off; a draft with progress and none keeps today's page; a fresh run draws from its
 * session id while the test runs. `useSurveyState` records the result in the draft, so it is
 * decided once per run.
 */
export function resolveDetailsQuestionsArm(
  draft: DraftProgress & { detailsArm?: unknown },
  survey2: boolean,
  visit: DetailsQuestionsVisit,
  sessionId: string | null | undefined
): DetailsQuestionsArm | null {
  if (!survey2) return null;
  if (isDetailsQuestionsArm(visit)) return visit;
  if (isDetailsQuestionsArm(draft.detailsArm)) return draft.detailsArm;
  if (hasProgress(draft)) return null;
  return visit === "test" ? assignDetailsQuestionsArm(sessionId) : null;
}

/**
 * A submitted run's version: the one its browser recorded in the draft (resolveDetailsQuestionsArm),
 * which a run keeps through reload, resume and a switch-off. Its answers can't say: today's page and
 * both versions write the same ids, and since 19 Dec 2026 (#1057) none asks the country, which the
 * survey route fills from the network. Kept only for a Survey 2.0 run, and only a or b. A wrong
 * claim can mislabel only its own run: AP places runs by the screens they reached, never by this.
 */
export function detailsQuestionsArmOfSubmission(
  answeredQIds: readonly string[],
  claimed: unknown
): DetailsQuestionsArm | null {
  return isSurvey2Run(answeredQIds) && isDetailsQuestionsArm(claimed) ? claimed : null;
}
