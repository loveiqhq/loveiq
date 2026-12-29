/**
 * The LoveIQ newsletter's first six emails (Mark's "6 emails sequence", ready for development
 * 4 Dec 2026, artifact "LoveIQ Weekly Newsletter – Concept & Issue #1", page "Newsletter
 * Issues"): one entry each, with its Resend stage tag, its switch in system_flags and what it is
 * sent for. A stage is also the email's email_journey_send key, its links' utm_campaign and its
 * unsubscribe campaign. Email 4 is no longer a step of the series: it goes once, apart, to the
 * readers it fits (Mark, 8 Dec 2026), and the series goes from email 3 to email 5. Step 7 is the
 * Novelty and Play guide's email 4 (Mark, 28 Dec 2026), sent the same way.
 */

import type { SystemFlagKey } from "@shared/flags/system-flags";

/** Who signs the series ("Marcus at LoveIQ"): Eman, 4 Dec 2026. */
export const SENDER_NAME = "Marcus";

/** The newsletters there are; AP-Analytics' "By newsletter" lists one card each. */
export const NEWSLETTERS = [{ key: "loveiq", name: "LoveIQ" }] as const;
export type NewsletterKey = (typeof NEWSLETTERS)[number]["key"];

export type SeriesStep = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** What an email is sent for, read the way AP-Analytics reads every email's goal. */
export type SeriesGoal = "open_report" | "buy_full" | "buy_guide" | null;

export interface SeriesEmail {
  step: SeriesStep;
  /** Resend's stage tag: AP-Analytics finds the email by it. */
  stage: string;
  flag: SystemFlagKey;
  /** The email's name in AP-Analytics ("Email 2 · What 2,000+ people told us"). */
  name: string;
  goal: SeriesGoal;
  /**
   * Sent once, apart from the series, to the readers it fits (a guide's email: server/one-off.ts,
   * Mark 8 Dec 2026). The series never waits at it.
   */
  oneOff?: true;
}

export const SERIES: readonly SeriesEmail[] = [
  { step: 1, stage: "nl_loveiq_1", flag: "email_nl_1", name: "Email 1 · Welcome", goal: null },
  {
    step: 2,
    stage: "nl_loveiq_2",
    flag: "email_nl_2",
    name: "Email 2 · What 2,000+ people told us",
    goal: "open_report",
  },
  {
    step: 3,
    stage: "nl_loveiq_3",
    flag: "email_nl_3",
    name: "Email 3 · Two pedals of desire",
    goal: "buy_full",
  },
  {
    step: 4,
    stage: "nl_loveiq_4",
    flag: "email_nl_4",
    name: "Email 4 · Body Confidence Guide",
    goal: "buy_guide",
    oneOff: true,
  },
  {
    step: 5,
    stage: "nl_loveiq_5",
    flag: "email_nl_5",
    name: "Email 5 · Reading and listening picks",
    goal: "open_report",
  },
  {
    step: 6,
    stage: "nl_loveiq_6",
    flag: "email_nl_6",
    name: "Email 6 · State of Desire",
    goal: null,
  },
  {
    step: 7,
    stage: "nl_loveiq_7",
    flag: "email_nl_7",
    name: "Email 4 · Novelty and Play guide",
    goal: "buy_guide",
    oneOff: true,
  },
];

/** Enrols the earlier opt-ins, a batch a week (Eman, 4 Dec 2026: "also the 983 existing"). */
export const BACKLOG_FLAG: SystemFlagKey = "newsletter_backlog";
/** At most this many earlier opt-ins enrolled in any 7 days, newest first. */
export const BACKLOG_PER_WEEK = 200;
/** And this many per run, so one run's welcomes stay well inside Resend's 10 a second. */
export const BACKLOG_PER_RUN = 40;

/**
 * Email 6's "Get the report" goes here. No page serves the State of Desire report yet, so email 6
 * waits (a reader stays at it) even with its switch on, until this names one.
 */
export const STATE_OF_DESIRE_URL: string | null = null;

export function seriesEmail(step: number): SeriesEmail | undefined {
  return SERIES.find((s) => s.step === step);
}

/** The series' emails in the order they go: 1, 2, 3, 5 and 6 (a guide's email goes once, apart). */
export const SERIES_ORDER: readonly SeriesStep[] = SERIES.filter((s) => !s.oneOff).map(
  (s) => s.step
);

/** The series email after the last a reader got (0 = none yet), or null after the last. */
export function nextStep(step: number): SeriesStep | null {
  return SERIES_ORDER.find((n) => n > step) ?? null;
}

/**
 * The series_step values of the readers whose next email is `step`: email 5's are 3 and 4, a
 * reader who got email 4 in the series before 8 Dec 2026. None for email 4 itself.
 */
export function waitingFor(step: number): number[] {
  return Array.from({ length: step }, (_, s) => s).filter((s) => nextStep(s) === step);
}

/** Whether a Resend stage tag is one of the newsletter's (nl_<newsletter>_<n>). */
export function isNewsletterStage(stage: string): boolean {
  return /^nl_[a-z]+_[0-9]{1,2}$/.test(stage);
}
