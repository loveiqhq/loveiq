/**
 * Mark's six micro-rewards in Survey 2.0 (card "Six micro-rewards in survey", 17 Dec 2026): after
 * six questions, half the runs see how others answered them, and three of those questions sit
 * later in the survey (features/survey/survey2/microRewards.ts). Behind the
 * `survey_2_micro_rewards` switch (features/survey/server/survey2Switch.ts).
 *
 * HOW THE HALF IS DRAWN. From the survey session id salted with this experiment's name, as the
 * test of the last questions draws its version (detailsQuestionsArm.ts): stable across reloads
 * and back-navigation, and recomputable for every stored session, the drop-offs included. The
 * salt keeps the halves independent of that test's, so the two tests cross: four cells of about a
 * quarter each, and each test still reads half against half.
 *
 * WHO GETS ONE. Only a fresh Survey 2.0 run while the switch is on. A run begun before gets none,
 * and a run keeps its half when the switch goes off, as a draft keeps its order: the survey
 * resumes by position (resolveMicroRewardsArm).
 *
 * READING THE RESULT: FROM THE SWITCH-ON, ALWAYS. The draw is a pure function of the session id,
 * so it gives a half to every session ever recorded. AP counts the test from the minute the
 * switch went on, and places each run by its session's draw (no stamp on the submission).
 */

import { hasProgress, type DraftProgress } from "@shared/experiments/questionOrderArm";
import { sessionArmHash } from "@shared/experiments/sessionHash";

export type MicroRewardsArm = "on" | "off";

/**
 * What a visit's page answers (features/survey/server/survey2Switch.ts): the half a preview
 * names, "test" while the switch is on (each fresh run draws its own), null for none.
 */
export type MicroRewardsVisit = MicroRewardsArm | "test" | null;

/** The experiment's name and its salt. */
export const MICRO_REWARDS_EXPERIMENT = "survey-2-micro-rewards";

export function isMicroRewardsArm(value: unknown): value is MicroRewardsArm {
  return value === "on" || value === "off";
}

/**
 * The half this session draws. Pure, deterministic and total: the same session id always draws
 * the same half, and an absent one none, so that run gets no micro-rewards.
 */
export function assignMicroRewardsArm(
  sessionId: string | null | undefined
): MicroRewardsArm | null {
  if (!sessionId?.trim()) return null;
  return sessionArmHash(`${MICRO_REWARDS_EXPERIMENT}:${sessionId}`) % 2 === 0 ? "on" : "off";
}

/**
 * Whether a run shows the micro-rewards: null for none, else its half. Only a Survey 2.0 run
 * (`survey2`) has one. A preview's half wins; then the half the draft recorded, even after the
 * switch goes off; a draft with progress and none gets none; a fresh run draws from its session
 * id while the test runs. `useSurveyState` records the result in the draft, so it is decided once
 * per run.
 */
export function resolveMicroRewardsArm(
  draft: DraftProgress & { rewardsArm?: unknown },
  survey2: boolean,
  visit: MicroRewardsVisit,
  sessionId: string | null | undefined
): MicroRewardsArm | null {
  if (!survey2) return null;
  if (isMicroRewardsArm(visit)) return visit;
  if (isMicroRewardsArm(draft.rewardsArm)) return draft.rewardsArm;
  if (hasProgress(draft)) return null;
  return visit === "test" ? assignMicroRewardsArm(sessionId) : null;
}
