/**
 * When each of the Libido Blueprint's follow-ups goes (Mark's journey board, 29 Dec 2026), its switch in
 * system_flags (off until it is approved), and the readers it is kept back from. By the email's name,
 * which is also its template tag, its utm_campaign and its key in email_journey_send. Who may get one
 * at all: server/journey.ts.
 */
import { HOLDOUT_IN_TEN } from "@features/email-journeys/logic/holdout";
import { sessionArmHash } from "@shared/experiments/sessionHash";
import type { SystemFlagKey } from "@shared/flags/system-flags";

interface Rule {
  flag: SystemFlagKey;
  /** Hours after the survey was finished, or after the full report was paid. */
  hours: number;
  after: "survey" | "payment";
  /** Nobody is kept back: Mark's "Everyone in this step gets it", or a rule that says whom to ask. */
  everyone?: true;
}

export const FOLLOW_UPS = {
  libido_full_report: { flag: "email_libido_i2", hours: 3, after: "survey" },
  libido_choose_price: { flag: "email_libido_i3", hours: 24, after: "survey", everyone: true },
  libido_price_reminder: { flag: "email_libido_i4", hours: 48, after: "survey" },
  libido_rest_of_report: { flag: "email_libido_u2", hours: 72, after: "survey" },
  libido_chapter_teaser: { flag: "email_libido_u3", hours: 96, after: "survey" },
  libido_founder_call: { flag: "email_libido_u4", hours: 120, after: "survey" },
  libido_still_yours: { flag: "email_libido_u5", hours: 144, after: "survey" },
  libido_what_held_you_back: { flag: "email_libido_u6", hours: 168, after: "survey" },
  libido_back_into_report: { flag: "email_libido_c2", hours: 24, after: "payment" },
  libido_invite_friend: { flag: "email_libido_c3", hours: 72, after: "payment" },
  libido_invite_again: { flag: "email_libido_c4", hours: 120, after: "payment" },
  libido_trustpilot_review: {
    flag: "email_libido_c5",
    hours: 168,
    after: "payment",
    everyone: true,
  },
} satisfies Record<string, Rule>;

export type FollowUp = keyof typeof FOLLOW_UPS;
export const rule = (name: FollowUp): Rule => FOLLOW_UPS[name];

/** Mark: "Cap the weekly invites" (U4). The number is ours until he and Marcus name theirs. */
export const FOUNDER_CALLS_A_WEEK = 20;

/** How late one may still go: a missed run is made up, and nobody gets yesterday's email today. */
export const CATCH_UP_HOURS = 6;

/** The salt. A new one draws every reader again, so it changes only with a new test. */
const HOLDOUT = "libido_follow_ups_holdout_2026_12";

/** Mark: "Every new email gets a 10–20% holdout", so its pull on sales can be read. Drawn per email. */
export const isHeldOut = (name: FollowUp, responseId: string): boolean =>
  !rule(name).everyone && sessionArmHash(`${HOLDOUT}:${name}:${responseId}`) % 10 < HOLDOUT_IN_TEN;
