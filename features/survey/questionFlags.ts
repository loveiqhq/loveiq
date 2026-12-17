/**
 * Per-question display flags, keyed by `frontend_qid`.
 *
 * These live in code rather than in `data/survey-source.csv` on purpose. The CSV is
 * itself exported from an upstream "Assessment Questions" xlsx (see 08b77d11), and the
 * V3 revision deliberately REMOVED columns in favour of deriving values from copy the
 * respondent already reads — `scripts/update-survey.js` parses the selection cap out of
 * the guidance sentence for exactly that reason. A new column here would sit outside the
 * maintained source, so the next export could drop it silently: randomisation would
 * switch off with no error, no failing test, and no signal until someone noticed months
 * of rankings were unusable again.
 *
 * These are also not survey CONTENT. Nothing here changes what is asked, only how it is
 * presented, which is a code concern rather than an authoring one.
 */

/**
 * Questions whose answer options are shown in a randomised order, with that order
 * recorded against the submission (`survey_submission.option_order`).
 *
 * Why these four: each is a multi-select whose ANSWER IS A RANKING — which changes
 * matter most, what is already part of your life, what is getting in the way, and which
 * topics beyond sex people want to understand. A fixed render order makes the share an
 * option receives inseparable from its position, so the ranking cannot be published.
 *
 * `16016` needs this more than the other three, not less: it offers 53 options against
 * their handful, and position bias grows with list length. It is shown under the thirteen
 * collapsible category headings the teardown specified (`optionGroups.ts`), and both levels
 * are randomised: the category order and the topics inside each category. Folding a list
 * into headings does not remove position bias, it moves it to the first heading. Scale and
 * open questions are excluded because they have no option order to bias, and single-choice
 * questions whose options are an ordered scale must keep their sequence.
 *
 * Deliberately NOT randomised: any question whose options carry a fixed reading order —
 * price ladders, for instance, where a "none of these" opt-out has to stay last for the
 * answer to mean anything.
 */
export const RANDOMISE_QIDS: ReadonlySet<string> = new Set([
  "16001",
  "16011",
  "16014",
  "16016",
  // Survey 2.0's areas screen (16016's 13 categories), shuffled as 16016's categories are.
  "16016a",
]);

/** Whether this question's options should be shown in a randomised order. */
export function isRandomised(qId: string): boolean {
  return RANDOMISE_QIDS.has(qId);
}

/**
 * Questions that stay defined but are no longer ASKED.
 *
 * Hiding rather than deleting, because the two are not the same act. Deleting a question
 * takes its row out of the CSV; the answers already given stay in the database but the
 * question itself has to be reconstructed from an archive to read them back. Hiding
 * leaves the definition exactly where it was, so historical answers keep resolving
 * against a question that still exists, and turning it back on is one line.
 *
 * `15011` (sexual orientation) is here because it is Article 9 special-category data that
 * fed one admin chart. It does not predict purchase, route an intervention or move the
 * archetype — `OVL_ORIENTATION` is a diagnostics-only overlay no weight rule reads — so
 * continuing to collect it buys nothing and carries real obligations. The ~1,250 answers
 * already given are untouched; what happens to them is a decision for legal, not a
 * side effect of a code change.
 *
 * `17004` (Survey 2.0's free talk with an expert) was retired with the feature at the sync of
 * 16 Dec 2026. A run that had answered it keeps its screen, because a draft resumes by its saved
 * position (`askedScreens`), and the server keeps that answer (`answersSchema.ts`), so a Yes
 * still reaches #expert-talks. AP counts it to its last whole day (`CALL_OPT_IN_TO`): move that
 * day if the question comes back.
 *
 * Anything added here MUST also drop out of `SURVEY_TOTAL_QUESTIONS`
 * (`features/survey/server/utils.ts`), or `isCompletionReady` waits for an answer that
 * can never arrive and the survey becomes impossible to finish.
 */
export const HIDDEN_QIDS: ReadonlySet<string> = new Set(["15011", "17004"]);

/** Whether this question is still defined but no longer asked. */
export function isHidden(qId: string): boolean {
  return HIDDEN_QIDS.has(qId);
}

/**
 * Open questions answered in a multi-line box instead of a single-line input.
 *
 * `16019` and `16020` are Mark's content asks (29.09, worded by Marcus 30.09): a learning or
 * insight that changed or improved someone's sexuality, and the books, articles, blogs or
 * YouTube channels that helped them. Both invite a list or a few sentences, which a single line would clip.
 *
 * A presentation flag, so it lives here with the others rather than in a CSV column the
 * next upstream export could drop.
 */
export const MULTILINE_QIDS: ReadonlySet<string> = new Set(["16019", "16020"]);

/** Whether this open question is answered in a multi-line box. */
export function isMultiline(qId: string): boolean {
  return MULTILINE_QIDS.has(qId);
}
