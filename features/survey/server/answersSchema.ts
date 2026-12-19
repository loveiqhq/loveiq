import { z } from "zod";

import { surveyQuestions } from "@/data/survey-data";
import { isHidden } from "@features/survey/questionFlags";
import { EXPERT_QID, isExpertYes } from "@features/survey/survey2/expert";
import { SURVEY_SELECTION_CAPS } from "./utils";

const SCALE_QIDS = new Set(
  surveyQuestions.filter((q) => q.answerType === "scale").map((q) => q.qId)
);

/**
 * How many picks a multi-select WITHOUT a cap keeps: 20, or every option when its question
 * offers more. C9 (`16016`) has 53 topics and no cap since the 11 Nov 2026 sync, so a flat
 * 20 would silently drop a reader's 21st pick onward.
 */
const UNCAPPED_PICKS = 20;
const OPTION_COUNTS: ReadonlyMap<string, number> = new Map(
  surveyQuestions.filter((q) => q.answerType === "multiple").map((q) => [q.qId, q.options.length])
);

function pickLimit(qId: string): number {
  return SURVEY_SELECTION_CAPS.get(qId) ?? Math.max(UNCAPPED_PICKS, OPTION_COUNTS.get(qId) ?? 0);
}

/**
 * Validation for the `answers` map of a survey submission.
 *
 * Lives here rather than inline in `app/api/survey/route.ts` because Next.js rejects
 * arbitrary exports from a route module, and a validation rule that cannot be tested
 * directly is a rule nobody notices breaking.
 *
 * Keys are question ids (numeric, no more than ~12 chars). Key length AND key count are
 * bounded so an oversized junk-key body cannot bloat downstream JSONB. [Audit L1]
 *
 * Everything else a real browser can have stored is brought within bounds, never
 * refused. At the final submit a 400 is a dead end: Retry resends the same stored
 * payload and only Start Over, which discards every answer, gets the reader out. Four
 * readers lost their report that way in September 2026. So:
 * - text over 1000 characters is cut (the "Other" box had no limit);
 * - a pick list over its question's cap keeps its first picks (a draft saved before the
 *   cap went live, or a page left open across that deploy); an uncapped list keeps 20
 *   picks, or every option when its question offers more (`pickLimit`);
 * - answers to questions hidden since are dropped (an old draft still carries them), except the
 *   expert question's: a Yes given before it was retired still has to reach #expert-talks;
 * - a scale answer that is not a number is dropped (two questions were text once, and
 *   submit_survey casts scale answers to numeric, which failed every retry);
 * - the "Other" box's text is dropped once "Other" is no longer the answer (switching
 *   away kept it, so a reader who typed something and changed their mind had it stored).
 */
export const surveyAnswersSchema = z
  .record(
    z.string().min(1).max(16),
    z.union([
      // No upper bound before the cut: the body is already parsed, so a bound protects
      // nothing, and an Other box filled before its 500-character limit (still in an old
      // client's pending submit) was refused at 20,000, a dead end Retry cannot leave.
      z.string().transform((s) => s.slice(0, 1000)),
      z
        .array(
          z
            .string()
            .max(2_000)
            .transform((s) => s.slice(0, 500))
        )
        .max(100),
      z.number().int().min(1).max(7),
    ])
  )
  .refine((obj) => Object.keys(obj).length <= 200, { message: "Too many answers" })
  .transform((obj) => {
    // Rebuilt from entries, so a key like "__proto__" stays a plain own property.
    const given = new Map(Object.entries(obj));
    const capped = (key: string, value: string | string[] | number | undefined) =>
      Array.isArray(value) ? value.slice(0, pickLimit(key)) : value;
    const tidied = new Map<string, string | string[] | number>();
    for (const [key, value] of given) {
      const qId = key.endsWith("_other") ? key.slice(0, -"_other".length) : key;
      if (isHidden(qId) && qId !== EXPERT_QID) continue;
      if (SCALE_QIDS.has(key) && typeof value !== "number") continue;
      if (key !== qId && !keepsText(qId, capped(qId, given.get(qId)))) continue;
      tidied.set(key, capped(key, value)!);
    }
    return Object.fromEntries(tidied);
  });

/**
 * Whether a question's text box is kept with its answer: with its "Other" option, or, for Survey
 * 2.0's expert question, with a Yes (the box holds the number its expert calls; expert.ts).
 */
function keepsText(qId: string, answer: string | string[] | number | undefined): boolean {
  return qId === EXPERT_QID ? isExpertYes(answer) : picksOther(answer);
}

/** Whether an answer is (or includes) an "Other" option, the one with a text box. */
function picksOther(answer: string | string[] | number | undefined): boolean {
  const picks = Array.isArray(answer) ? answer : [answer];
  return picks.some((pick) => typeof pick === "string" && /^other\b/i.test(pick));
}
