/**
 * Mark's holdout on the Choose to Pay emails (canvas FyCZBkAZcRG3QrPonPkDy3: "Every new email
 * gets a 10–20% holdout"). 2 in 10 of each email's readers are kept back: the job records them
 * in email_journey_send as `held` and sends them nothing, so each email's pull on sales can be
 * read against readers it never reached. You choose the price has none ("Everyone in this step
 * gets it: no gift, no holdout"), and neither has any email built before it.
 *
 * WHY A DRAW PER EMAIL. The email's stage is in the seed, so each email is drawn on its own: a
 * reader held out of one still gets the others, 8 in 10 each, and each email's own effect can be
 * read. The experiments' hash (shared/experiments/sessionHash.ts) salted with this test's name,
 * as E07's holdout drew its arm from the report id.
 *
 * The draw decides only the first time. The row it leaves is unique per email and reader, so a
 * reader held out stays held out even if the share changes later.
 */

import { sessionArmHash } from "@shared/experiments/sessionHash";
import { EMAIL_STAGES } from "./catalog";

/** The salt. A new one re-draws every reader, so it changes only with a new test. */
export const EMAIL_HOLDOUT_EXPERIMENT = "choose_to_pay_holdout_2026_12";

/** The top of Mark's 10 to 20%: with a few readers a day, a bigger held group reads sooner. */
export const HOLDOUT_IN_TEN = 2;

/** The emails with a holdout: the price reminder and the three after the Core Archetype. */
export const HELD_OUT_EMAILS = [
  EMAIL_STAGES.i4Price,
  EMAIL_STAGES.u2,
  EMAIL_STAGES.u3,
  EMAIL_STAGES.u5,
] as const;

/** Whether this email is kept from this reader (by their survey submission). Pure and total. */
export function isHeldOut(email: string, submissionId: number): boolean {
  if (!(HELD_OUT_EMAILS as readonly string[]).includes(email)) return false;
  return (
    sessionArmHash(`${EMAIL_HOLDOUT_EXPERIMENT}:${email}:${submissionId}`) % 10 < HOLDOUT_IN_TEN
  );
}
