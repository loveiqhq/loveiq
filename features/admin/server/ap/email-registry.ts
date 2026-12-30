/**
 * The Emails pages' registry: every email, the days it is counted and how, its funnel and its
 * goal. Pure (no server import), so the page and its info cards read the same list as the
 * builder (features/admin/server/ap/emails.ts).
 */
import { SERIES, type SeriesStep } from "@features/newsletter/logic/catalog";

/**
 * The first whole Berlin day every email with a reader carries its stage and sub tags (the
 * release of the Emails page): Survey done, the receipts and the pay-to-start report emails are
 * counted per reader from it. Correct it if that release moves.
 */
export const EMAIL_TAGS_FROM = "2026-11-11";
/** Resend's open tracking went on on 16 Oct 2026: no open is known before. */
export const OPENS_FROM = "2026-10-16";
/** Pay to start's last day: its switch went off on 27 Nov 2026 at 05:59 Berlin. */
export const PAY_TO_START_LAST_DAY = "2026-11-27";
/** A goal counts within this many days of the send. */
export const GOAL_DAYS = 7;
/** A rate on fewer delivered emails is greyed and never ranked. */
export const MIN_DELIVERED = 20;
/** Days in the clicks line at the end of each row. */
export const CLICK_DAYS = 30;

export type Funnel = "after" | "full" | "pre" | "gate" | "shared";
export type GoalKind =
  "open_report" | "buy_full" | "buy_core" | "answer" | "invite" | "share" | "buy_guide";
export type Scope = "overall" | "assessment";
/** The test an email belongs to: LoveIQ's Assessment A, or the Libido Blueprint. */
export type AssessmentKey = "A" | "libido";
/** Systemic: sent by a reader's journey. Newsletter: an issue of one of our newsletters. */
export type EmailKind = "systemic" | "newsletter";
/** By newsletter's last card, for the topics still to come: an issue no newsletter names shows there. */
export const OTHER_NEWSLETTERS = { key: "other", name: "Other topics that will follow" } as const;

export const FUNNEL_NAMES: Record<Funnel, string> = {
  after: "Pay after the report",
  full: "Pay to start · €29.99 (retired 27 Nov 2026)",
  pre: "Pay to start · €1.99 (retired 27 Nov 2026)",
  // The page a reader meets after the survey: the €1.99 page from 27 Oct 2026, Choose your
  // price for half from 26 Nov and for everyone from 9 Dec 2026.
  gate: "Pre-unlock page",
  shared: "Sharing",
};

/**
 * The emails sent before there is a reader, survey paused (R1) and its second email (R2): each
 * send is read from its own log (email_journey_send), not per reader.
 */
export const NO_READER = ["survey_paused", "survey_paused_2"];

/** A funnel's last day: its tab shows only in a range that reaches it. */
export const FUNNEL_LAST_DAY: Partial<Record<Funnel, string>> = {
  full: PAY_TO_START_LAST_DAY,
  pre: PAY_TO_START_LAST_DAY,
};

export interface EmailDef {
  key: string;
  name: string;
  kind: EmailKind;
  /** The newsletter it is an issue of (NEWSLETTERS' key in features/newsletter/logic/catalog.ts). */
  newsletter?: string;
  /** A newsletter issue's subject line, shown under its name. */
  subject?: string;
  /** Its per-reader rows' stage tags (for an email with no reader yet, its send log's key). */
  stages: string[];
  /**
   * Counted per email from this Berlin day on: per reader, or, for survey paused (no reader yet)
   * and the Libido Blueprint (readers of its own), by our own send log (email_journey_send).
   */
  readerFrom?: string;
  /** Counted from Resend's daily tallies of this test, from (and to) these days. */
  tally?: { experiment: string; from: string; to?: string };
  /** The assessment whose survey, report or payment sends it; null: none. */
  assessment: AssessmentKey | null;
  /** Null: no funnel sends it (a newsletter, the Libido Blueprint). */
  funnel: Funnel | null;
  /** Other funnels that send it too. */
  also?: Funnel[];
  /** What the email is sent to make the reader do. */
  goal: string;
  /** How that is read; none: it can't be (and why). */
  goalKind?: GoalKind;
  goalNote?: string;
  /** Its unsubscribe links' campaigns (email_suppression.source_campaign). */
  unsub: string[];
  /** Sent today: listed even with no send in the range. */
  live: boolean;
  /** Not sent any more (live false): why, with its dates, for its row. */
  ended?: string;
  /** Its A/B test is over: the outcome, with its day, for its row. Its versions are never ranked. */
  testEnded?: string;
  /** Sent, but counted nowhere: why. */
  untracked?: string;
  /** Built and switched off (the newsletter's issues): listed from its first send. */
  switchedOff?: true;
}

const PER_READER = "2026-11-09";

/**
 * Mark's Choose to Pay journey's five new emails (features/email-journeys, built 16 Dec 2026),
 * each switched off until its trial is approved. Not live, so each is listed from its first send;
 * set `live: true` the day its switch goes on.
 */
const CHOOSE_TO_PAY_FROM = "2026-12-16";

/** The newsletter's issues are counted per reader from its release. */
const NEWSLETTER_FROM = "2026-12-04";

/**
 * The Libido Blueprint's emails (Mark's journey, built 29 Dec 2026, features/libido-blueprint), in the
 * order a reader meets them. Its readers have no LoveIQ survey, so ap_emails can't see them: their
 * sends come from our own log, and a purchase from the test's own payments. Not live, so each is
 * listed from its first send; set `live: true` the day its switch goes on.
 */
const LIBIDO_FROM = "2026-12-29";
const LIBIDO: Array<Pick<EmailDef, "key" | "name" | "goal" | "goalKind" | "goalNote">> = [
  {
    key: "libido_report_ready",
    name: "Libido Blueprint report-ready email",
    goal: "Open the report",
    goalNote: "We don’t keep which email opened a report. Go by its clicks.",
  },
  {
    key: "libido_state_of_desire",
    name: "Libido Blueprint SD: State of Desire code",
    goal: "Use the €5 code",
    goalNote: "We can’t read the State of Desire report’s sales yet. Go by its clicks.",
  },
  {
    key: "libido_full_report",
    name: "Libido Blueprint I2: What the full report opens",
    goal: "Buy the full report",
    goalKind: "buy_full",
  },
  {
    key: "libido_choose_price",
    name: "Libido Blueprint I3: You choose the price",
    goal: "Buy the full report",
    goalKind: "buy_full",
  },
  {
    key: "libido_price_reminder",
    name: "Libido Blueprint I4: The rest is still waiting",
    goal: "Buy the full report",
    goalKind: "buy_full",
  },
  {
    key: "libido_rest_of_report",
    name: "Libido Blueprint U2: The rest of your report",
    goal: "Buy the full report",
    goalKind: "buy_full",
  },
  {
    key: "libido_chapter_teaser",
    name: "Libido Blueprint U3: A chapter from a sample report",
    goal: "Buy the full report",
    goalKind: "buy_full",
  },
  {
    key: "libido_founder_call",
    name: "Libido Blueprint U4: A call with Mark and Marcus",
    goal: "Book a call",
    goalNote: "Calls are booked on Google’s page, which we can’t read. Go by its clicks.",
  },
  {
    key: "libido_still_yours",
    name: "Libido Blueprint U5: Still your price",
    goal: "Buy the full report",
    goalKind: "buy_full",
  },
  {
    key: "libido_what_held_you_back",
    name: "Libido Blueprint U6: What held you back?",
    goal: "Tap an answer",
    goalNote: "The answers are on Reports › Libido Blueprint, under What held readers back.",
  },
  {
    key: "libido_report_paid",
    name: "Libido Blueprint receipt email",
    goal: "Open the report",
    goalNote: "We don’t keep which email opened a report. Go by its clicks.",
  },
  {
    key: "libido_back_into_report",
    name: "Libido Blueprint C2: Back into your report",
    goal: "Open the report",
    goalNote: "We don’t keep which email opened a report. Go by its clicks.",
  },
  {
    key: "libido_invite_friend",
    name: "Libido Blueprint C3: Could this help a friend?",
    goal: "Invite somebody",
    goalNote: "We can’t see who was invited. Go by its clicks.",
  },
  {
    key: "libido_invite_again",
    name: "Libido Blueprint C4: Why keep this to yourself?",
    goal: "Invite somebody",
    goalNote: "We can’t see who was invited. Go by its clicks.",
  },
  {
    key: "libido_trustpilot_review",
    name: "Libido Blueprint C5: Write a review",
    goal: "Write a review",
    goalNote: "Trustpilot doesn’t tell us who wrote one. Go by its clicks.",
  },
  {
    key: "libido_retake_reminder",
    name: "Libido Blueprint retake reminder",
    goal: "Take the test again",
    goalNote: "Retakes are counted on Reports › Libido Blueprint, not per email.",
  },
];
export const LIBIDO_STAGES = LIBIDO.map((d) => d.key);
/** Those that can be read against the readers they are kept back from: they sell, and not to all. */
export const LIBIDO_HELD_OUT = LIBIDO.filter(
  (d) => d.goalKind && d.key !== "libido_choose_price"
).map((d) => d.key);

/** Each issue's subject, as features/newsletter/emails/series.ts sends it, and what it is for. */
const ISSUES: Record<SeriesStep, Pick<EmailDef, "subject" | "goal" | "goalNote">> = {
  1: {
    subject: "Welcome to LoveIQ. The science of better sex, in your inbox.",
    goal: "Reply to its question",
    goalNote: "A reply reaches our inbox, not a page, so it can’t be counted.",
  },
  2: {
    subject: "What over 2,000 people told us about what turns them on",
    goal: "Open the report",
  },
  3: {
    subject: "Why desire disappears, even when you love your partner",
    goal: "Buy the full report",
  },
  4: {
    subject: "You said you want more body confidence. So we built you a guide.",
    goal: "Buy the Body Confidence Guide",
    goalNote:
      "This guide bought within 7 days with the address they took the test with. One paid with another address shows on Payment, on the guide’s row (From: …).",
  },
  5: {
    subject: "The best books on desire",
    goal: "Open the report",
  },
  6: {
    subject: "Women and men want mostly the same in sex. Except 3 things.",
    goal: "Open the State of Desire report",
    goalNote:
      "That report’s page knows no reader: its main call to action’s clicks stand in (CTR · main CTA).",
  },
  7: {
    subject: "You said you want more excitement. So we made you a guide.",
    goal: "Buy the Novelty and Play guide",
    goalNote:
      "This guide bought within 7 days with the address they took the test with. One paid with another address shows on Payment, on the guide’s row (From: …).",
  },
};

/** Every email, in the order a reader meets them. */
export const EMAILS: EmailDef[] = [
  // Survey paused (R1, then R2 two days on) goes to an unfinished survey: no reader yet, so each
  // send is read from its send log (email_journey_send), and its delivery, opens and clicks by
  // its email id (resend_webhook_event, kept from 5 Dec 2026). Before, R1 was counted from its
  // A/B test's daily counts, whose last send was on 18 Oct 2026; none went out from 19 Oct to
  // 26 Nov.
  {
    key: "survey_paused",
    name: "Survey paused · come back",
    kind: "systemic",
    stages: ["survey_paused"],
    readerFrom: "2026-10-19",
    tally: { experiment: "survey-paused", from: "2026-09-19", to: "2026-10-18" },
    assessment: "A",
    funnel: "gate",
    also: ["after"],
    goal: "Finish the survey",
    goalNote: "It goes to an unfinished survey, before there is a reader to follow.",
    unsub: ["survey_paused"],
    live: true,
    // Its test's last sends: B on 28 Sep, A on 18 Oct 2026 (email_experiment_event); none went
    // out from 19 Oct, and the redesign took over with the email journeys on 18 Nov 2026.
    testEnded:
      "its A/B test's last emails went out on 28 Sep (B) and 18 Oct 2026 (A); the redesign (No version) replaced both on 18 Nov 2026",
  },
  {
    key: "survey_paused_2",
    name: "Survey paused · answers still saved",
    kind: "systemic",
    stages: ["survey_paused_2"],
    readerFrom: PER_READER,
    assessment: "A",
    funnel: "gate",
    goal: "Finish the survey",
    goalNote: "It goes to an unfinished survey, before there is a reader to follow.",
    unsub: ["survey_paused_2"],
    live: true,
  },
  {
    key: "report_ready",
    name: "Survey done · your report is ready",
    kind: "systemic",
    stages: ["report_ready"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "gate",
    goal: "Open the report",
    goalKind: "open_report",
    unsub: ["survey_complete"],
    live: true,
    testEnded: "its A/B test ended 18 Nov 2026: the new design (No version) replaced both",
  },
  {
    key: "initial_gift",
    name: "Your Core Archetype, unlocked as a gift",
    kind: "systemic",
    stages: ["initial_gift"],
    readerFrom: "2026-10-28",
    assessment: "A",
    funnel: "gate",
    goal: "Open the report",
    goalKind: "open_report",
    unsub: ["initial_gift"],
    live: true,
  },
  {
    key: "unlock_feedback",
    name: "Why didn’t you unlock?",
    kind: "systemic",
    stages: ["unlock_feedback"],
    readerFrom: "2026-10-22",
    assessment: "A",
    funnel: "after",
    goal: "Answer the unlock question",
    goalKind: "answer",
    unsub: ["unlock_feedback"],
    live: false,
    ended: "off since 22 Oct 2026, last sent 3 Nov 2026",
    testEnded: "its subject test (#8) ended 23 Nov 2026 without a winner",
  },
  {
    key: "h72",
    name: "Still locked after 72 hours",
    kind: "systemic",
    stages: ["72h_no_unlock"],
    readerFrom: "2026-10-16",
    assessment: "A",
    funnel: "after",
    goal: "Buy the full report",
    goalKind: "buy_full",
    unsub: ["72h_no_unlock"],
    live: false,
    ended: "last sent 30 Oct 2026: it skips every reader the pre-unlock page stops",
  },
  {
    key: "receipt_initial",
    name: "Purchase · Core Archetype (€1.99)",
    kind: "systemic",
    stages: ["receipt_initial"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "gate",
    also: ["pre"],
    goal: "Open the report",
    goalKind: "open_report",
    // Its unsubscribe campaign is Core Archetype unlocked's, and counted there.
    unsub: [],
    live: false,
    ended: "replaced by Core Archetype unlocked on 18 Nov 2026",
  },
  {
    key: "receipt_full",
    name: "Purchase · full report",
    kind: "systemic",
    stages: ["receipt_full_report"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "after",
    also: ["pre", "gate"],
    goal: "Open the full report",
    goalKind: "open_report",
    unsub: ["report_unlocked"],
    live: true,
  },
  {
    key: "receipt_all",
    name: "Purchase · all reports",
    kind: "systemic",
    stages: ["receipt_all_reports"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "after",
    goal: "Open a report",
    goalKind: "open_report",
    unsub: [],
    live: true,
  },
  {
    key: "receipt_core",
    name: "Purchase · Core",
    kind: "systemic",
    stages: ["receipt_core", "receipt_essentials"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "after",
    goal: "Open the report",
    goalKind: "open_report",
    unsub: [],
    live: false,
  },
  {
    key: "pts_confirm",
    name: "Payment confirmed · start your survey",
    kind: "systemic",
    stages: [],
    assessment: "A",
    funnel: "full",
    also: ["pre"],
    goal: "Finish the survey",
    goalNote: "It goes out before the survey, so there is no reader to follow yet.",
    unsub: [],
    live: false,
    ended: "pay to start, retired 27 Nov 2026",
    untracked:
      "It goes out before the survey: no reader to count it by, so only the email service has it.",
  },
  {
    key: "pts_report_ready",
    name: "Pay to start · your report is ready",
    kind: "systemic",
    stages: ["pts_report_ready"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "full",
    also: ["pre"],
    goal: "Open the report",
    goalKind: "open_report",
    unsub: [],
    live: false,
    ended: "pay to start, retired 27 Nov 2026",
  },
  {
    key: "pts_report_unlocked",
    name: "Pay to start · full report unlocked",
    kind: "systemic",
    stages: ["pts_report_unlocked"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "full",
    goal: "Open the report",
    goalKind: "open_report",
    unsub: [],
    live: false,
    ended: "pay to start, retired 27 Nov 2026",
  },
  {
    key: "pts_initial_unlocked",
    name: "Pay to start · Core Archetype unlocked",
    kind: "systemic",
    stages: ["pts_initial_unlocked"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "pre",
    goal: "Open the report",
    goalKind: "open_report",
    unsub: [],
    live: false,
    ended: "pay to start, retired 27 Nov 2026",
  },
  {
    key: "report_share",
    name: "Share your report",
    kind: "systemic",
    stages: [],
    tally: { experiment: "report-share", from: EMAIL_TAGS_FROM },
    assessment: "A",
    funnel: "shared",
    goal: "Recipient opens the report",
    goalNote: "It goes to someone else, who has no survey of their own to follow.",
    unsub: ["report_shared"],
    live: true,
  },
  {
    key: "invite",
    name: "Invite a friend",
    kind: "systemic",
    stages: [],
    tally: { experiment: "invite", from: EMAIL_TAGS_FROM },
    assessment: "A",
    funnel: "shared",
    goal: "Friend finishes the survey",
    goalNote: "It goes to a friend, who has no survey of their own yet.",
    unsub: ["invite"],
    live: true,
  },
  {
    key: "invite_reminder_1",
    name: "Invite reminder · day 3",
    kind: "systemic",
    stages: ["invite_reminder_1"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "shared",
    goal: "Invite a friend",
    goalKind: "invite",
    unsub: ["invite_reminder_1"],
    live: true,
  },
  {
    key: "invite_reminder_2",
    name: "Invite reminder · day 5",
    kind: "systemic",
    stages: ["invite_reminder_2"],
    readerFrom: EMAIL_TAGS_FROM,
    assessment: "A",
    funnel: "shared",
    goal: "Invite a friend",
    goalKind: "invite",
    unsub: ["invite_reminder_2"],
    live: true,
  },
  // Mark's rework, phase 1 (features/email-journeys): every switch on since 18 Nov 2026 08:57
  // Berlin.
  {
    key: "what_199_opens",
    name: "What your Core Archetype opens",
    kind: "systemic",
    stages: ["what_199_opens"],
    readerFrom: PER_READER,
    assessment: "A",
    funnel: "gate",
    // A paid unlock: a €0 choice on Choose your price is no purchase.
    goal: "Buy the Core Archetype",
    goalKind: "buy_core",
    unsub: ["what_199_opens"],
    live: true,
  },
  {
    key: "gift_unopened",
    name: "Your gift is still unopened",
    kind: "systemic",
    stages: ["gift_unopened"],
    readerFrom: PER_READER,
    assessment: "A",
    funnel: "gate",
    goal: "Open the report",
    goalKind: "open_report",
    unsub: ["gift_unopened"],
    live: true,
  },
  {
    key: "choose_your_price",
    name: "You choose the price",
    kind: "systemic",
    stages: ["choose_your_price"],
    readerFrom: CHOOSE_TO_PAY_FROM,
    assessment: "A",
    funnel: "gate",
    // In place of the gift while its switch is on. A paid unlock: a €0 choice is no purchase.
    goal: "Buy the Core Archetype",
    goalKind: "buy_core",
    unsub: ["choose_your_price"],
    live: false,
  },
  {
    key: "price_reminder",
    name: "Price reminder",
    kind: "systemic",
    stages: ["price_reminder"],
    readerFrom: CHOOSE_TO_PAY_FROM,
    assessment: "A",
    funnel: "gate",
    goal: "Buy the Core Archetype",
    goalKind: "buy_core",
    unsub: ["price_reminder"],
    live: false,
  },
  {
    key: "core_unlocked",
    name: "Core Archetype unlocked",
    kind: "systemic",
    stages: ["core_unlocked"],
    readerFrom: PER_READER,
    assessment: "A",
    funnel: "gate",
    also: ["pre"],
    goal: "Open the report",
    goalKind: "open_report",
    // Its unsubscribe link carries the €1.99 receipt's campaign, which it replaced: counted here.
    unsub: ["initial_unlocked"],
    live: true,
  },
  {
    key: "rest_of_your_report",
    name: "The rest of your report",
    kind: "systemic",
    stages: ["rest_of_your_report"],
    readerFrom: CHOOSE_TO_PAY_FROM,
    assessment: "A",
    funnel: "gate",
    // To a reader holding the Core Archetype at any price chosen, €0 included.
    goal: "Buy the full report",
    goalKind: "buy_full",
    unsub: ["rest_of_your_report"],
    live: false,
  },
  {
    key: "chapter_teaser",
    name: "A chapter from your full report",
    kind: "systemic",
    stages: ["chapter_teaser"],
    readerFrom: CHOOSE_TO_PAY_FROM,
    assessment: "A",
    funnel: "gate",
    goal: "Buy the full report",
    goalKind: "buy_full",
    unsub: ["chapter_teaser"],
    live: false,
  },
  {
    key: "credit_reminder",
    name: "Your €10 credit",
    kind: "systemic",
    stages: ["credit_reminder"],
    readerFrom: CHOOSE_TO_PAY_FROM,
    assessment: "A",
    funnel: "gate",
    goal: "Buy the full report",
    goalKind: "buy_full",
    unsub: ["credit_reminder"],
    live: false,
  },
  {
    key: "full_unlocked",
    name: "Full report unlocked",
    kind: "systemic",
    stages: ["full_unlocked"],
    readerFrom: PER_READER,
    assessment: "A",
    funnel: "after",
    also: ["full"],
    goal: "Share the report",
    goalKind: "share",
    // Its unsubscribe link carries the receipts' campaign: counted on Purchase · full report.
    unsub: [],
    live: true,
  },
  {
    key: "back_into_report",
    name: "Back into your report",
    kind: "systemic",
    stages: ["back_into_report"],
    readerFrom: PER_READER,
    assessment: "A",
    funnel: "after",
    goal: "Open the report",
    goalKind: "open_report",
    unsub: ["back_into_report"],
    live: true,
  },
  ...LIBIDO.map((d): EmailDef => ({
    ...d,
    kind: "systemic",
    stages: [d.key],
    readerFrom: LIBIDO_FROM,
    assessment: "libido",
    funnel: null,
    // The reader asked for the reminder themselves: it carries no unsubscribe link.
    unsub: d.key === "libido_retake_reminder" ? [] : [d.key],
    live: false,
  })),
  // The LoveIQ newsletter's first six issues (features/newsletter), sent to readers who asked for
  // hints and insights in the survey, whatever their funnel, so tied to no assessment. Each is
  // listed from its first send. On since 14 Dec 2026 but email 4, sent once, and two built and
  // switched off: email 6 until the State of Desire page exists, and the Novelty and Play guide's
  // until that guide is sold.
  ...SERIES.map((s): EmailDef => ({
    key: s.stage,
    name: s.name,
    kind: "newsletter",
    newsletter: "loveiq",
    ...ISSUES[s.step],
    stages: [s.stage],
    readerFrom: NEWSLETTER_FROM,
    assessment: null,
    funnel: null,
    goalKind: s.goal ?? undefined,
    unsub: [s.stage],
    live: false,
    ...(s.step === 4 ? { ended: "sent once, 14 to 16 Dec 2026" } : {}),
    ...(s.step >= 6 ? { switchedOff: true as const } : {}),
  })),
];

/** The first Berlin day an email is counted, per reader or from its tallies; null: never. */
export function countedFrom(d: EmailDef): string | null {
  return [d.readerFrom, d.tally?.from].filter((x): x is string => Boolean(x)).sort()[0] ?? null;
}

/** The first day any email is counted (survey paused's daily counts): none is before. */
export const COUNTED_FROM = EMAILS.map(countedFrom)
  .filter((x): x is string => x !== null)
  .sort()[0]!;

/** The goal per stage, as ap_emails reads it. */
export function goalsByStage(defs: EmailDef[] = EMAILS): Record<string, GoalKind> {
  const out: Record<string, GoalKind> = {};
  for (const d of defs) if (d.goalKind) for (const s of d.stages) out[s] = d.goalKind;
  return out;
}
