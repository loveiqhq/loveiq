/**
 * Our customer emails' links back to the site, tagged one way, as the 72h email and E07 set
 * it: utm_source=email, utm_medium=<the email's family>, utm_campaign=<the email>. GA4 and
 * PostHog credit the visit to Email, and the report page records which email brought a reader
 * back (`email_return`), which the #incoming-surveys message names ("Came back by email").
 *
 * The 72h email and the chapter nudge build their own (`utm_campaign` = their stage); the
 * refer-a-friend and test-link emails keep their older `utm_source=loveiq_email` tags.
 */
export const EMAIL_LINKS = {
  reportReady: { medium: "report", campaign: "report_ready" },
  receipt: { medium: "purchase", campaign: "receipt" },
  payToStart: { medium: "purchase", campaign: "pay_to_start" },
  inviteReminder1: { medium: "nurture", campaign: "invite_reminder_1" },
  inviteReminder2: { medium: "nurture", campaign: "invite_reminder_2" },
  surveyPaused: { medium: "nurture", campaign: "survey_paused" },
  unlockFeedback: { medium: "nurture", campaign: "unlock_feedback" },
  initialGift: { medium: "nurture", campaign: "initial_gift" },
  reportShare: { medium: "share", campaign: "report_share" },
  // The email journeys' new emails (features/email-journeys, phase 1).
  whatPriceOpens: { medium: "nurture", campaign: "what_199_opens" },
  giftUnopened: { medium: "nurture", campaign: "gift_unopened" },
  surveyPaused2: { medium: "nurture", campaign: "survey_paused_2" },
  backIntoReport: { medium: "nurture", campaign: "back_into_report" },
  ptsSurveyWaiting: { medium: "nurture", campaign: "pts_survey_waiting" },
  ptsFifteenMinutes: { medium: "nurture", campaign: "pts_fifteen_minutes" },
  ptsLastReminder: { medium: "nurture", campaign: "pts_last_reminder" },
  ptsSurveyPaused: { medium: "nurture", campaign: "pts_survey_paused" },
  ptsSurveyPaused2: { medium: "nurture", campaign: "pts_survey_paused_2" },
  // Mark's Choose to Pay journey (16 Dec 2026).
  chooseYourPrice: { medium: "nurture", campaign: "choose_your_price" },
  priceReminder: { medium: "nurture", campaign: "price_reminder" },
  restOfYourReport: { medium: "nurture", campaign: "rest_of_your_report" },
  chapterTeaser: { medium: "nurture", campaign: "chapter_teaser" },
  creditReminder: { medium: "nurture", campaign: "credit_reminder" },
  // The Libido Blueprint's (features/libido-blueprint/emails/journey.ts).
  libidoReportReady: { medium: "report", campaign: "libido_report_ready" },
  libidoReportPaid: { medium: "purchase", campaign: "libido_report_paid" },
  libidoRetakeReminder: { medium: "nurture", campaign: "libido_retake_reminder" },
  libidoFullReport: { medium: "nurture", campaign: "libido_full_report" },
  libidoChoosePrice: { medium: "nurture", campaign: "libido_choose_price" },
  libidoPriceReminder: { medium: "nurture", campaign: "libido_price_reminder" },
  libidoRestOfReport: { medium: "nurture", campaign: "libido_rest_of_report" },
  libidoChapterTeaser: { medium: "nurture", campaign: "libido_chapter_teaser" },
  libidoFounderCall: { medium: "nurture", campaign: "libido_founder_call" },
  libidoStillYours: { medium: "nurture", campaign: "libido_still_yours" },
  libidoWhatHeldYouBack: { medium: "nurture", campaign: "libido_what_held_you_back" },
  libidoBackIntoReport: { medium: "nurture", campaign: "libido_back_into_report" },
  libidoInviteFriend: { medium: "nurture", campaign: "libido_invite_friend" },
  libidoInviteAgain: { medium: "nurture", campaign: "libido_invite_again" },
  libidoTrustpilotReview: { medium: "nurture", campaign: "libido_trustpilot_review" },
  libidoStateOfDesire: { medium: "nurture", campaign: "libido_state_of_desire" },
} as const;

export type EmailLink = (typeof EMAIL_LINKS)[keyof typeof EMAIL_LINKS];

/**
 * The day every customer email's links were first tagged (the release of #704), which
 * AP-Analytics names where its numbers shift with it. Correct it if that release moves.
 */
export const EMAIL_LINKS_TAGGED_FROM = "5 Nov 2026";

/** The link with its email's tags, after whatever it already carries (`from=email`, `invite=1`). */
export function tagEmailLink(url: string, link: EmailLink): string {
  const tagged = new URL(url);
  tagged.searchParams.set("utm_source", "email");
  tagged.searchParams.set("utm_medium", link.medium);
  tagged.searchParams.set("utm_campaign", link.campaign);
  return tagged.toString();
}
