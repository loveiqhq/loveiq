/**
 * The email journeys' new emails, sent by the hourly job (app/api/cron/email-journeys). Each
 * email reads its own candidates in a window, leaves out whoever should not get it, and claims
 * before it sends (send.ts). Every email stops the moment a reader converts: a payment, a
 * started or finished survey, an opened report. Times count from the moment a reader entered
 * the step (the canvas's rule), and each window is wider than an hour so a missed run is
 * caught by the next, yet closed, so nobody gets an email days late.
 *
 *   I2  what €1.99 opens      3 h to 24 h after a gated reader's report, nothing paid
 *   I4  gift still unopened   24 h to 48 h after the E07 gift, report not opened since
 *   R2  answers still saved   48 h to 72 h after the last saved answer, R1 sent, not finished
 *   C2  back into your report 24 h to 48 h after a full-report purchase
 *   S3  survey waiting        24 h to 48 h after a pay-to-start payment, survey not started
 *   S4  fifteen minutes       48 h to 96 h, S3 sent, survey not started
 *   S5  last reminder         96 h to 168 h, S4 sent, survey not started
 *   R1 (pay to start)         1 h to 24 h after the buyer's last saved answer
 *   R2 (pay to start)         48 h to 72 h after it, R1 sent
 *
 * Mark's Choose to Pay journey (canvas FyCZBkAZcRG3QrPonPkDy3, 7 Dec 2026), while readers choose
 * their price:
 *   I3  you choose the price  24 h to 48 h after the survey, to a reader who has met the price
 *                             page and holds nothing
 *   I4  price reminder        24 h to 48 h after I3 went, still nothing held
 *   U2  rest of your report   3 h to 24 h after the Core Archetype opened, at any price chosen
 *   U3  chapter teaser        24 h to 48 h after it
 *   U5  your credit           120 h to 144 h after it
 * The U emails stop once the full report is bought, and are never for the E07 gift's readers or
 * pay to start's buyers (their payment is dated when they paid, before the survey).
 */

import type { Mailer } from "@shared/emails/mailer";
import { supabaseFetch } from "@features/admin/server/supabase";
import {
  INITIAL_UNLOCK_GIFT,
  surveyActiveMs,
  surveyMinutesFromDuration,
} from "@features/report/logic/initialUnlockGate";
import { INITIAL_UNLOCK_PLAN } from "@features/report/logic/initialUnlock";
import { PAY_TO_START_JOURNEY } from "@features/pay-to-start/logic/journey";
import { normalizeArchetypeName } from "@features/report/server/archetypeSlug";
import {
  readInitialUnlockGateSwitch,
  readSurveyQuestionTimes,
} from "@features/report/server/initialGateState";
import { isGatePriceEnabled } from "@features/report/server/gateRevealSwitch";
import {
  buildContinueUrl,
  resolveEmailOrigin,
} from "@features/pay-to-start/server/emails/confirmation";
import { countAnsweredQuestions, getSurveyContactInfo } from "@features/survey/server/utils";
import { isSurvey2Draft } from "@shared/experiments/questionOrderArm";
import type { SurveyAnswers } from "@features/survey/server/types";
import { EMAIL_LINKS, tagEmailLink, type EmailLink } from "@shared/emails/email-link";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { suppressionState } from "@shared/emails/suppression";
import { buildUnsubscribeUrl } from "@shared/emails/unsubscribe-token";
import { previousReportingDay, reportingDay } from "@shared/time/reporting-day";
import { giftUnopenedEmail, whatPriceOpensEmail } from "../emails/free-funnel";
import { backIntoReportEmail } from "../emails/purchase";
import { choosePriceEmail, priceReminderEmail } from "../emails/choose-price";
import {
  chapterTeaserEmail,
  chapterTeaserFor,
  creditReminderEmail,
  restOfReportEmail,
} from "../emails/core-archetype";
import {
  fifteenMinutesEmail,
  lastSurveyReminderEmail,
  surveyWaitingEmail,
} from "../emails/pay-to-start";
import {
  surveyPausedEmail,
  surveyStillSavedEmail,
  type PaidOffer,
} from "../emails/survey-reminders";
import type { KitEmail } from "../emails/kit";
import { EMAIL_STAGES, isEmailSwitchOn, type EmailSwitch } from "../logic/catalog";
import { isHeldOut } from "../logic/holdout";
import logger from "@shared/observability/logger";
import { claimAndSend, recordHoldout, wasSent, type ClaimAndSendOutcome } from "./send";

export const HOUR = 3_600_000;
const CANDIDATE_LIMIT = 100;

export interface StageCounts {
  candidates: number;
  sent: number;
  /** Kept back by Mark's holdout (logic/holdout.ts): recorded `held`, sent nothing. */
  held: number;
  skipped: number;
  failed: number;
}

export interface JourneyRun {
  /** Per email: off (switch), or what it did. */
  stages: Record<string, StageCounts | "off">;
  sent: number;
  failed: number;
  stoppedEarly: boolean;
}

export interface JourneyContext {
  resend: Mailer;
  nowMs: number;
  /** The route's walk budget; checked before each candidate. */
  outOfTime: () => boolean;
}

export const iso = (ms: number) => encodeURIComponent(new Date(ms).toISOString());

export async function getJson<T>(path: string): Promise<T> {
  const r = await supabaseFetch(path);
  if (!r.ok) throw new Error(`journeys_query_failed:${r.status}:${path.split("?")[0]}`);
  return (await r.json()) as T;
}

/** A report link that still opens (as E07 and the nurture email read theirs). */
async function liveReportToken(submissionId: number): Promise<string | null> {
  const now = iso(Date.now());
  const rows = await getJson<Array<{ token: string | null }>>(
    `/rest/v1/report_access_token?survey_submission_id=eq.${submissionId}&revoked_at=is.null&token=not.is.null` +
      `&or=(expires_at.is.null,expires_at.gt.${now})&select=token&order=created_at.desc&limit=1`
  );
  return rows[0]?.token ?? null;
}

function reportLink(token: string, link: EmailLink): string {
  return tagEmailLink(`${getEmailSiteUrl()}/report/${encodeURIComponent(token)}?from=email`, link);
}

function unsubscribe(email: string, campaign: string): string | undefined {
  const secret = process.env.UNSUBSCRIBE_SECRET;
  return secret ? buildUnsubscribeUrl(email, getEmailSiteUrl(), secret, campaign) : undefined;
}

/** Only an address the suppression list clears (an unreadable list is no answer: skip). */
export async function mayEmail(email: string): Promise<boolean> {
  return (await suppressionState(email)) === "clear";
}

/**
 * Each candidate on its own: a query or send that throws for one reader is counted as failed
 * and logged, and the run goes on to the next (a claim taken before the throw stays taken, so
 * that reader is never emailed twice). The budget is checked before each one.
 */
export async function eachCandidate<T>(
  ctx: JourneyContext,
  counts: StageCounts,
  rows: T[],
  handle: (row: T) => Promise<void>
): Promise<void> {
  for (const row of rows) {
    if (ctx.outOfTime()) return;
    try {
      await handle(row);
    } catch (err) {
      counts.failed++;
      logger.warn({ err }, "email-journeys: a candidate failed");
    }
  }
}

export function emptyCounts(): StageCounts {
  return { candidates: 0, sent: 0, held: 0, skipped: 0, failed: 0 };
}

export function tally(counts: StageCounts, outcome: ClaimAndSendOutcome): void {
  if (outcome === "sent") counts.sent++;
  else if (outcome === "already") counts.skipped++;
  else counts.failed++;
}

interface ReaderRow {
  id: number;
  survey_submission_id: number;
  survey_submission?: {
    user_id?: number | null;
    created_date_time?: string | null;
    /** Read only by I3, for the minutes the reader spent (GATED_READER_SELECT). */
    session_id?: string | null;
    app_user?: {
      email?: string | null;
      first_name?: string | null;
      processing_restricted_at?: string | null;
    } | null;
  } | null;
}

const READER_SELECT =
  "survey_submission!fk_personal_report_submission(user_id,created_date_time,app_user!fk_survey_submission_user(email,first_name,processing_restricted_at))";

function readerOf(row: ReaderRow): { email: string; firstName: string | null } | null {
  const user = row.survey_submission?.app_user;
  const email = user?.email?.trim().toLowerCase();
  if (!email || user?.processing_restricted_at) return null;
  return { email, firstName: user?.first_name ?? null };
}

/** Whether the report's reader holds anything paid or gifted (any plan, the EUR 1.99 too). */
async function holdsAnything(personalReportId: number): Promise<boolean> {
  const rows = await getJson<unknown[]>(
    `/rest/v1/payment?personal_report_id=eq.${personalReportId}&status=in.(succeeded,refunded,disputed)&select=id&limit=1`
  );
  return rows.length > 0;
}

/** Whether this person paid for anything on any of their reports (a retake is no new buyer). */
async function boughtBefore(userId: number | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const rows = await getJson<unknown[]>(
    `/rest/v1/payment?user_id=eq.${userId}&status=in.(succeeded,refunded,disputed)&select=id&limit=1`
  );
  return rows.length > 0;
}

/** An address whose person froze their data (GDPR Art. 18): no email that sells or reminds. */
export async function isRestricted(email: string): Promise<boolean> {
  const rows = await getJson<unknown[]>(
    `/rest/v1/app_user?email=eq.${encodeURIComponent(email)}&processing_restricted_at=not.is.null&select=id&limit=1`
  );
  return rows.length > 0;
}

/**
 * Whether this address finished a survey from a day before a draft's last answer on: in another
 * browser, say, where no submission carries the draft's session. A day before, as a tab left open
 * can save again after that finish; not ever, as a retake months later still gets its reminders.
 * R1 (app/api/cron/survey-paused) and R2 both ask it. Throws when unreadable: callers skip.
 */
export async function finishedElsewhere(email: string, savedAt: string): Promise<boolean> {
  const rows = await getJson<unknown[]>(
    `/rest/v1/survey_submission?created_date_time=gte.${iso(Date.parse(savedAt) - 24 * HOUR)}` +
      `&select=id,app_user!fk_survey_submission_user!inner(email)` +
      `&app_user.email=eq.${encodeURIComponent(email.trim().toLowerCase())}&limit=1`
  );
  return rows.length > 0;
}

async function sendToReader(
  ctx: JourneyContext,
  counts: StageCounts,
  opts: {
    stage: string;
    row: ReaderRow;
    reader: { email: string; firstName: string | null };
    link: EmailLink;
    build: (p: {
      firstName: string | null;
      reportUrl: string;
      siteUrl: string;
      unsubscribeUrl?: string;
    }) => KitEmail;
  }
): Promise<void> {
  const token = await liveReportToken(opts.row.survey_submission_id);
  if (!token || !(await mayEmail(opts.reader.email))) {
    counts.skipped++;
    return;
  }
  const claim = {
    emailKey: opts.stage,
    target: `sub:${opts.row.survey_submission_id}`,
    submissionId: opts.row.survey_submission_id,
  };
  // Mark's holdout, drawn only among readers it would go to: a held row in place of the email.
  if (isHeldOut(opts.stage, opts.row.survey_submission_id)) {
    if (await recordHoldout(claim)) counts.held++;
    else counts.skipped++;
    return;
  }
  const unsubscribeUrl = unsubscribe(opts.reader.email, opts.stage);
  const email = opts.build({
    firstName: opts.reader.firstName,
    reportUrl: reportLink(token, opts.link),
    siteUrl: getEmailSiteUrl(),
    unsubscribeUrl,
  });
  tally(
    counts,
    await claimAndSend(ctx.resend, claim, {
      to: opts.reader.email,
      email,
      stage: opts.stage,
      submissionId: opts.row.survey_submission_id,
      unsubscribeUrl,
      nurture: true,
    })
  );
}

// ── I2 ───────────────────────────────────────────────────────────────────────────────────

/** I2's survey must be this fresh: an old reader stamped into the cohort later is no new reader. */
const I2_SURVEY_MAX_AGE_MS = 30 * HOUR;

export async function runWhatPriceOpens(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  // The gate off, nobody meets the €1.99 step, so I2's offer would be untrue (an unreadable
  // switch is no answer either).
  if ((await readInitialUnlockGateSwitch()) !== true) return counts;
  // Choose your price on: the gate sells no €1.99, so I2 names none. Read once a run, as the
  // gate reads it.
  const choosePrice = await isGatePriceEnabled();
  const rows = await getJson<Array<ReaderRow & { initial_gift_arm: string | null }>>(
    `/rest/v1/personal_report?initial_gate_cohort_at=lte.${iso(ctx.nowMs - 3 * HOUR)}` +
      `&initial_gate_cohort_at=gt.${iso(ctx.nowMs - 24 * HOUR)}&initial_gift_arm=is.null` +
      `&select=id,survey_submission_id,initial_gift_arm,${READER_SELECT}&order=initial_gate_cohort_at.asc&limit=${CANDIDATE_LIMIT}`
  );
  counts.candidates = rows.length;
  await eachCandidate(ctx, counts, rows, async (row) => {
    const reader = readerOf(row);
    const surveyAt = Date.parse(row.survey_submission?.created_date_time ?? "");
    if (
      !reader ||
      !(ctx.nowMs - surveyAt <= I2_SURVEY_MAX_AGE_MS) ||
      (await holdsAnything(row.id)) ||
      (await boughtBefore(row.survey_submission?.user_id))
    ) {
      counts.skipped++;
      return;
    }
    await sendToReader(ctx, counts, {
      stage: EMAIL_STAGES.i2,
      row,
      reader,
      link: EMAIL_LINKS.whatPriceOpens,
      build: (p) => whatPriceOpensEmail({ ...p, choosePrice }),
    });
  });
  return counts;
}

// ── I4 ───────────────────────────────────────────────────────────────────────────────────

/** Whether the reader opened their report after a moment (a report session started since). */
async function openedSince(personalReportId: number, sinceIso: string): Promise<boolean> {
  const rows = await getJson<unknown[]>(
    `/rest/v1/report_session?personal_report_id=eq.${personalReportId}&started_at=gte.${encodeURIComponent(sinceIso)}&select=id&limit=1`
  );
  return rows.length > 0;
}

/** Any payment but the E07 gift itself: the reader bought something since. */
async function paidBesidesGift(personalReportId: number): Promise<boolean> {
  const rows = await getJson<Array<{ metadata: Record<string, unknown> | null }>>(
    `/rest/v1/payment?personal_report_id=eq.${personalReportId}&status=in.(succeeded,refunded,disputed)&select=metadata&limit=50`
  );
  return rows.some((r) => r.metadata?.gifted !== INITIAL_UNLOCK_GIFT);
}

export async function runGiftUnopened(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  const rows = await getJson<Array<ReaderRow & { initial_gift_sent_at: string }>>(
    `/rest/v1/personal_report?initial_gift_arm=eq.gift&initial_gift_sent_at=lte.${iso(ctx.nowMs - 24 * HOUR)}` +
      `&initial_gift_sent_at=gt.${iso(ctx.nowMs - 48 * HOUR)}` +
      `&select=id,survey_submission_id,initial_gift_sent_at,${READER_SELECT}&order=initial_gift_sent_at.asc&limit=${CANDIDATE_LIMIT}`
  );
  counts.candidates = rows.length;
  // Yesterday in Berlin, as the price reminder reads it: a gift of that day went yesterday.
  const yesterday = previousReportingDay(new Date(ctx.nowMs));
  await eachCandidate(ctx, counts, rows, async (row) => {
    const reader = readerOf(row);
    if (
      !reader ||
      (await openedSince(row.id, row.initial_gift_sent_at)) ||
      (await paidBesidesGift(row.id))
    ) {
      counts.skipped++;
      return;
    }
    await sendToReader(ctx, counts, {
      stage: EMAIL_STAGES.i4,
      row,
      reader,
      link: EMAIL_LINKS.giftUnopened,
      build: (p) =>
        giftUnopenedEmail({
          ...p,
          openedYesterday: reportingDay(new Date(row.initial_gift_sent_at)) === yesterday,
        }),
    });
  });
  return counts;
}

// ── R2 (the free survey) ─────────────────────────────────────────────────────────────────

interface DraftRow {
  session_id: string;
  answers: Record<string, unknown> | null;
  saved_at: string;
  started_at?: string | null;
}

async function isSubmitted(sessionId: string): Promise<boolean> {
  const rows = await getJson<unknown[]>(
    `/rest/v1/survey_submission?session_id=eq.${encodeURIComponent(sessionId)}&select=id&limit=1`
  );
  return rows.length > 0;
}

/**
 * A draft a live pay-to-start purchase claims (its survey_session_id, paid and not yet used):
 * pay to start's own reminders cover it. A refunded or used purchase claims nothing.
 */
export async function isPurchaseDraft(sessionId: string): Promise<boolean> {
  const rows = await getJson<unknown[]>(
    `/rest/v1/prepaid_report_access?survey_session_id=eq.${encodeURIComponent(sessionId)}` +
      `&status=eq.succeeded&consumed_submission_id=is.null&select=id&limit=1`
  );
  return rows.length > 0;
}

/** A paid purchase this address hasn't used: its survey belongs to pay to start's reminders. */
async function hasUnusedPurchase(email: string): Promise<boolean> {
  const rows = await getJson<unknown[]>(
    `/rest/v1/prepaid_report_access?customer_email=eq.${encodeURIComponent(email)}&status=eq.succeeded&consumed_submission_id=is.null&select=id&limit=1`
  );
  return rows.length > 0;
}

export async function runSurveyStillSaved(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  const rows = await getJson<DraftRow[]>(
    `/rest/v1/survey_partial_save?saved_at=lte.${iso(ctx.nowMs - 48 * HOUR)}&saved_at=gt.${iso(ctx.nowMs - 72 * HOUR)}` +
      `&select=session_id,answers,saved_at,started_at&order=saved_at.asc&limit=${3 * CANDIDATE_LIMIT}`
  );
  counts.candidates = rows.length;
  const resumeUrl = tagEmailLink(`${getEmailSiteUrl()}/survey`, EMAIL_LINKS.surveyPaused2);
  await eachCandidate(ctx, counts, rows, async (row) => {
    const target = `session:${row.session_id}`;
    const { email, firstName } = getSurveyContactInfo((row.answers ?? {}) as SurveyAnswers);
    if (
      !email ||
      !(await wasSent(EMAIL_STAGES.r1, target)) ||
      (await isSubmitted(row.session_id)) ||
      (await finishedElsewhere(email, row.saved_at)) ||
      (await isPurchaseDraft(row.session_id)) ||
      (await hasUnusedPurchase(email)) ||
      (await isRestricted(email)) ||
      !(await mayEmail(email))
    ) {
      counts.skipped++;
      return;
    }
    const unsubscribeUrl = unsubscribe(email, EMAIL_STAGES.r2);
    const tpl = surveyStillSavedEmail({
      firstName: firstName ?? null,
      answered: countAnsweredQuestions(row.answers),
      survey2: isSurvey2Draft(Object.keys(row.answers ?? {}), row.started_at),
      resumeUrl,
      siteUrl: getEmailSiteUrl(),
      unsubscribeUrl,
    });
    tally(
      counts,
      await claimAndSend(
        ctx.resend,
        { emailKey: EMAIL_STAGES.r2, target },
        { to: email, email: tpl, stage: EMAIL_STAGES.r2, unsubscribeUrl, nurture: true }
      )
    );
  });
  return counts;
}

// ── C2 ───────────────────────────────────────────────────────────────────────────────────

interface PaymentRow {
  id: number;
  personal_report_id: number | null;
  metadata?: { plan?: string | null; archetype?: string | null } | null;
  app_user?: {
    email?: string | null;
    first_name?: string | null;
    processing_restricted_at?: string | null;
  } | null;
}

/**
 * A full report bought from another archetype's tile: C2's picks are the reader's own report's
 * chapters, so it is not for them (as C1 keeps today's email for them).
 */
async function boughtForAnotherArchetype(row: PaymentRow, submissionId: number): Promise<boolean> {
  const bought = row.metadata?.archetype?.trim();
  if (row.metadata?.plan !== "full_report" || !bought) return false;
  const [score] = await getJson<
    Array<{ primary_archetype: string | null; v5_primary_archetype: string | null }>
  >(
    `/rest/v1/scoring_result?survey_submission_id=eq.${submissionId}&select=primary_archetype,v5_primary_archetype&limit=1`
  );
  const primary = score?.v5_primary_archetype ?? score?.primary_archetype ?? null;
  return primary !== null && primary !== bought;
}

export async function runBackIntoReport(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  const rows = await getJson<PaymentRow[]>(
    `/rest/v1/payment?status=eq.succeeded&metadata->>plan=in.(full_report,all_reports)` +
      `&payment_date_time=lte.${iso(ctx.nowMs - 24 * HOUR)}&payment_date_time=gt.${iso(ctx.nowMs - 48 * HOUR)}` +
      `&select=id,personal_report_id,metadata,app_user!fk_payment_user(email,first_name,processing_restricted_at)` +
      `&order=payment_date_time.asc&limit=${CANDIDATE_LIMIT}`
  );
  counts.candidates = rows.length;
  await eachCandidate(ctx, counts, rows, async (row) => {
    const email = row.app_user?.email?.trim().toLowerCase();
    if (!email || row.app_user?.processing_restricted_at || !row.personal_report_id) {
      counts.skipped++;
      return;
    }
    const [report] = await getJson<Array<{ survey_submission_id: number }>>(
      `/rest/v1/personal_report?id=eq.${row.personal_report_id}&select=survey_submission_id&limit=1`
    );
    if (!report || (await boughtForAnotherArchetype(row, report.survey_submission_id))) {
      counts.skipped++;
      return;
    }
    await sendToReader(ctx, counts, {
      stage: EMAIL_STAGES.c2,
      row: { id: row.personal_report_id, survey_submission_id: report.survey_submission_id },
      reader: { email, firstName: row.app_user?.first_name ?? null },
      link: EMAIL_LINKS.backIntoReport,
      build: backIntoReportEmail,
    });
  });
  return counts;
}

// ── Pay to start: S3 to S5, R1 and R2 ────────────────────────────────────────────────────

interface PurchaseRow {
  id: number;
  prepaid_token: string;
  offer: string | null;
  customer_email: string | null;
  paid_at: string;
  survey_session_id?: string | null;
  /** What was paid (0 with a 100% code); R1 names it. */
  amount_cents?: number | null;
}

const PURCHASE_SELECT =
  "id,prepaid_token,offer,customer_email,paid_at,survey_session_id,amount_cents";

function paidOffer(row: PurchaseRow): PaidOffer | null {
  return row.offer === "pre" || row.offer === "full" ? row.offer : null;
}

async function sendToBuyer(
  ctx: JourneyContext,
  counts: StageCounts,
  row: PurchaseRow,
  stage: string,
  link: EmailLink,
  build: (continueUrl: string, offer: PaidOffer, unsubscribeUrl?: string) => KitEmail
): Promise<void> {
  const email = row.customer_email?.trim().toLowerCase();
  const offer = paidOffer(row);
  if (!email || !offer || (await isRestricted(email)) || !(await mayEmail(email))) {
    counts.skipped++;
    return;
  }
  const continueUrl = tagEmailLink(
    buildContinueUrl(resolveEmailOrigin(null), row.prepaid_token),
    link
  );
  const unsubscribeUrl = unsubscribe(email, stage);
  tally(
    counts,
    await claimAndSend(
      ctx.resend,
      { emailKey: stage, target: `prepaid:${row.id}`, prepaidAccessId: row.id },
      {
        to: email,
        email: build(continueUrl, offer, unsubscribeUrl),
        stage,
        unsubscribeUrl,
        nurture: true,
        tags: [{ name: "offer", value: offer }],
      }
    )
  );
}

/** Paid, not used, not a staff test. */
const PAID_UNUSED =
  "offer=not.is.null&status=eq.succeeded&paid_at=not.is.null&consumed_submission_id=is.null&is_test=eq.false";

export async function runSurveyNotStarted(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  const steps = [
    { stage: EMAIL_STAGES.s3, after: null, from: 24, to: 48, link: EMAIL_LINKS.ptsSurveyWaiting },
    {
      stage: EMAIL_STAGES.s4,
      after: EMAIL_STAGES.s3,
      from: 48,
      to: 96,
      link: EMAIL_LINKS.ptsFifteenMinutes,
    },
    {
      stage: EMAIL_STAGES.s5,
      after: EMAIL_STAGES.s4,
      from: 96,
      to: 168,
      link: EMAIL_LINKS.ptsLastReminder,
    },
  ] as const;
  for (const step of steps) {
    if (ctx.outOfTime()) break;
    const rows = await getJson<PurchaseRow[]>(
      `/rest/v1/prepaid_report_access?${PAID_UNUSED}&survey_started_at=is.null` +
        `&paid_at=lte.${iso(ctx.nowMs - step.from * HOUR)}&paid_at=gt.${iso(ctx.nowMs - step.to * HOUR)}` +
        `&select=${PURCHASE_SELECT}&order=paid_at.asc&limit=${CANDIDATE_LIMIT}`
    );
    counts.candidates += rows.length;
    await eachCandidate(ctx, counts, rows, async (row) => {
      if (step.after && !(await wasSent(step.after, `prepaid:${row.id}`))) {
        counts.skipped++;
        return;
      }
      const siteUrl = getEmailSiteUrl();
      const days = (ctx.nowMs - Date.parse(row.paid_at)) / (24 * HOUR);
      await sendToBuyer(
        ctx,
        counts,
        row,
        step.stage,
        step.link,
        (continueUrl, offer, unsubscribeUrl) =>
          step.stage === EMAIL_STAGES.s3
            ? surveyWaitingEmail({ offer, continueUrl, siteUrl, unsubscribeUrl })
            : step.stage === EMAIL_STAGES.s4
              ? fifteenMinutesEmail({ offer, continueUrl, siteUrl, unsubscribeUrl })
              : lastSurveyReminderEmail({
                  offer,
                  continueUrl,
                  siteUrl,
                  unsubscribeUrl,
                  daysSincePayment: days,
                })
      );
    });
  }
  return counts;
}

export async function runPaidSurveyReminders(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  const rows = await getJson<PurchaseRow[]>(
    `/rest/v1/prepaid_report_access?${PAID_UNUSED}&survey_started_at=not.is.null&survey_session_id=not.is.null` +
      `&survey_started_at=gt.${iso(ctx.nowMs - 30 * 24 * HOUR)}` +
      // Newest first: a buyer stuck for weeks never crowds out one who paused an hour ago.
      `&select=${PURCHASE_SELECT}&order=survey_started_at.desc&limit=${CANDIDATE_LIMIT}`
  );
  counts.candidates = rows.length;
  await eachCandidate(ctx, counts, rows, async (row) => {
    const [draft] = await getJson<DraftRow[]>(
      `/rest/v1/survey_partial_save?session_id=eq.${encodeURIComponent(row.survey_session_id!)}&select=session_id,answers,saved_at&limit=1`
    );
    if (!draft || (await isSubmitted(draft.session_id))) {
      counts.skipped++;
      return;
    }
    const age = ctx.nowMs - Date.parse(draft.saved_at);
    const step =
      age >= HOUR && age < 24 * HOUR
        ? { stage: EMAIL_STAGES.r1Pts, after: null, link: EMAIL_LINKS.ptsSurveyPaused }
        : age >= 48 * HOUR && age < 72 * HOUR
          ? {
              stage: EMAIL_STAGES.r2Pts,
              after: EMAIL_STAGES.r1Pts,
              link: EMAIL_LINKS.ptsSurveyPaused2,
            }
          : null;
    if (!step || (step.after && !(await wasSent(step.after, `prepaid:${row.id}`)))) {
      counts.skipped++;
      return;
    }
    const { firstName } = getSurveyContactInfo((draft.answers ?? {}) as SurveyAnswers);
    const answered = countAnsweredQuestions(draft.answers);
    const siteUrl = getEmailSiteUrl();
    await sendToBuyer(ctx, counts, row, step.stage, step.link, (resumeUrl, offer, unsubscribeUrl) =>
      (step.stage === EMAIL_STAGES.r1Pts ? surveyPausedEmail : surveyStillSavedEmail)({
        firstName: firstName ?? null,
        answered,
        resumeUrl,
        siteUrl,
        unsubscribeUrl,
        paidOffer: offer,
        paidCents: row.amount_cents ?? null,
      })
    );
  });
  return counts;
}

// ── I3 · You choose the price, I4 · Price reminder ───────────────────────────────────────

/** I3 says "Yesterday" only when the survey was that recent, as E07 did. */
const ANSWERED_YESTERDAY_MS = 36 * HOUR;

/** Inner, so the survey's own end time can pick the candidates (I3's window). */
const GATED_READER_SELECT =
  "survey_submission!fk_personal_report_submission!inner(user_id,created_date_time,session_id,app_user!fk_survey_submission_user(email,first_name,processing_restricted_at))";

/**
 * Whether the reader chooses the price: the price page on, and Choose your price on, each read
 * as the gate reads it. Off, or unreadable, "you decide what it's worth, even EUR 0" is untrue.
 */
export async function readersChooseThePrice(): Promise<boolean> {
  return (await readInitialUnlockGateSwitch()) === true && (await isGatePriceEnabled());
}

/** Whether the reader has opened anything since: any unlock at any price, or a purchase before. */
async function heldOrBought(row: ReaderRow): Promise<boolean> {
  return (await holdsAnything(row.id)) || (await boughtBefore(row.survey_submission?.user_id));
}

/**
 * I3, a day after the survey (Mark: "1 day (24 hours) after completing the survey"), to a reader
 * the price page stopped: they have met it and hold nothing. A reader who first opens the report
 * late gets it that hour, while the window is open; after two days, none. It replaces E07's
 * gift: while its switch is on, the gift job stands down (app/api/cron/initial-unlock-gift).
 */
export async function runChooseYourPrice(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  if (!(await readersChooseThePrice())) return counts;
  const rows = await getJson<ReaderRow[]>(
    `/rest/v1/personal_report?initial_gate_seen_at=not.is.null` +
      `&survey_submission.created_date_time=lte.${iso(ctx.nowMs - 24 * HOUR)}` +
      `&survey_submission.created_date_time=gt.${iso(ctx.nowMs - 48 * HOUR)}` +
      `&select=id,survey_submission_id,${GATED_READER_SELECT}&order=id.asc&limit=${CANDIDATE_LIMIT}`
  );
  counts.candidates = rows.length;
  await eachCandidate(ctx, counts, rows, async (row) => {
    const reader = readerOf(row);
    if (!reader || (await heldOrBought(row))) {
      counts.skipped++;
      return;
    }
    const surveyAt = Date.parse(row.survey_submission?.created_date_time ?? "");
    const sessionId = row.survey_submission?.session_id;
    // The minutes the reader spent on the questions, as the price page names them.
    const surveyMinutes = sessionId
      ? surveyMinutesFromDuration(surveyActiveMs(await readSurveyQuestionTimes(sessionId)))
      : null;
    await sendToReader(ctx, counts, {
      stage: EMAIL_STAGES.i3Price,
      row,
      reader,
      link: EMAIL_LINKS.chooseYourPrice,
      build: (p) =>
        choosePriceEmail({
          ...p,
          answeredYesterday: ctx.nowMs - surveyAt < ANSWERED_YESTERDAY_MS,
          surveyMinutes,
        }),
    });
  });
  return counts;
}

/**
 * I4, a day after I3 went (its own claim's time, so an I3 sent late never brings its reminder
 * within the hour), to a reader who still holds nothing.
 */
export async function runPriceReminder(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  if (!(await readersChooseThePrice())) return counts;
  const sent = await getJson<Array<{ survey_submission_id: number | null; claimed_at: string }>>(
    `/rest/v1/email_journey_send?email_key=eq.${EMAIL_STAGES.i3Price}&status=eq.sent` +
      `&claimed_at=lte.${iso(ctx.nowMs - 24 * HOUR)}&claimed_at=gt.${iso(ctx.nowMs - 48 * HOUR)}` +
      `&select=survey_submission_id,claimed_at&order=claimed_at.asc&limit=${CANDIDATE_LIMIT}`
  );
  counts.candidates = sent.length;
  // Yesterday in Berlin: an I3 of that day went yesterday, an earlier one didn't.
  const yesterday = previousReportingDay(new Date(ctx.nowMs));
  await eachCandidate(ctx, counts, sent, async (i3) => {
    const submissionId = i3.survey_submission_id;
    const [row] = submissionId
      ? await getJson<ReaderRow[]>(
          `/rest/v1/personal_report?survey_submission_id=eq.${submissionId}&select=id,survey_submission_id,${READER_SELECT}&limit=1`
        )
      : [];
    const reader = row ? readerOf(row) : null;
    if (!row || !reader || (await heldOrBought(row))) {
      counts.skipped++;
      return;
    }
    await sendToReader(ctx, counts, {
      stage: EMAIL_STAGES.i4Price,
      row,
      reader,
      link: EMAIL_LINKS.priceReminder,
      build: (p) =>
        priceReminderEmail({
          ...p,
          wroteYesterday: reportingDay(new Date(i3.claimed_at)) === yesterday,
        }),
    });
  });
  return counts;
}

// ── U2, U3, U5 · after the Core Archetype ────────────────────────────────────────────────

/** The full report held: bought on its own or with All 14, refunded or disputed included. */
async function holdsFullReport(personalReportId: number): Promise<boolean> {
  const rows = await getJson<unknown[]>(
    `/rest/v1/payment?personal_report_id=eq.${personalReportId}&status=in.(succeeded,refunded,disputed)` +
      `&metadata->>plan=in.(full_report,all_reports)&select=id&limit=1`
  );
  return rows.length > 0;
}

/**
 * Each reader whose Core Archetype opened in the window, at any price they chose (EUR 0
 * included), with their report: never the E07 gift's readers (theirs are E07 and I4), pay to
 * start's buyers (dated when they paid, before the survey; theirs is U1), a staff test, or a
 * reader who holds the full report.
 */
async function eachCoreArchetypeHolder(
  ctx: JourneyContext,
  counts: StageCounts,
  window: { fromHours: number; toHours: number },
  handle: (row: ReaderRow, reader: { email: string; firstName: string | null }) => Promise<void>
): Promise<void> {
  const payments = await getJson<
    Array<{ personal_report_id: number | null; metadata?: Record<string, unknown> | null }>
  >(
    `/rest/v1/payment?status=eq.succeeded&is_test=eq.false&metadata->>plan=eq.${INITIAL_UNLOCK_PLAN}` +
      `&payment_date_time=lte.${iso(ctx.nowMs - window.fromHours * HOUR)}` +
      `&payment_date_time=gt.${iso(ctx.nowMs - window.toHours * HOUR)}` +
      `&select=personal_report_id,metadata&order=payment_date_time.asc&limit=${CANDIDATE_LIMIT}`
  );
  counts.candidates = payments.length;
  await eachCandidate(ctx, counts, payments, async (payment) => {
    if (
      !payment.personal_report_id ||
      payment.metadata?.gifted === INITIAL_UNLOCK_GIFT ||
      payment.metadata?.journey === PAY_TO_START_JOURNEY
    ) {
      counts.skipped++;
      return;
    }
    const [row] = await getJson<ReaderRow[]>(
      `/rest/v1/personal_report?id=eq.${payment.personal_report_id}&select=id,survey_submission_id,${READER_SELECT}&limit=1`
    );
    const reader = row ? readerOf(row) : null;
    if (!row || !reader || (await holdsFullReport(row.id))) {
      counts.skipped++;
      return;
    }
    await handle(row, reader);
  });
}

/** The reader's Core Archetype by name, as their report shows it; null when unreadable. */
async function readerArchetype(submissionId: number): Promise<string | null> {
  const [score] = await getJson<
    Array<{ primary_archetype: string | null; v5_primary_archetype: string | null }>
  >(
    `/rest/v1/scoring_result?survey_submission_id=eq.${submissionId}&select=primary_archetype,v5_primary_archetype&limit=1`
  );
  return normalizeArchetypeName(score?.v5_primary_archetype ?? score?.primary_archetype ?? null);
}

/** U2, 3 h after the Core Archetype opened. */
export async function runRestOfYourReport(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  await eachCoreArchetypeHolder(ctx, counts, { fromHours: 3, toHours: 24 }, (row, reader) =>
    sendToReader(ctx, counts, {
      stage: EMAIL_STAGES.u2,
      row,
      reader,
      link: EMAIL_LINKS.restOfYourReport,
      build: restOfReportEmail,
    })
  );
  return counts;
}

/**
 * U3, a day after: the start of the reader's own Accelerators & Brakes. A reader whose
 * archetype can't be read, or has no such chapter, gets none rather than someone else's.
 */
export async function runChapterTeaser(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  await eachCoreArchetypeHolder(
    ctx,
    counts,
    { fromHours: 24, toHours: 48 },
    async (row, reader) => {
      const archetype = await readerArchetype(row.survey_submission_id);
      const teaser = archetype ? chapterTeaserFor(archetype) : null;
      if (!teaser) {
        counts.skipped++;
        return;
      }
      await sendToReader(ctx, counts, {
        stage: EMAIL_STAGES.u3,
        row,
        reader,
        link: EMAIL_LINKS.chapterTeaser,
        build: (p) => chapterTeaserEmail({ ...p, teaser }),
      });
    }
  );
  return counts;
}

/** U5, five days after: the credit is still there. */
export async function runCreditReminder(ctx: JourneyContext): Promise<StageCounts> {
  const counts = emptyCounts();
  await eachCoreArchetypeHolder(ctx, counts, { fromHours: 120, toHours: 144 }, (row, reader) =>
    sendToReader(ctx, counts, {
      stage: EMAIL_STAGES.u5,
      row,
      reader,
      link: EMAIL_LINKS.creditReminder,
      build: creditReminderEmail,
    })
  );
  return counts;
}

// ── The run ──────────────────────────────────────────────────────────────────────────────

const STAGES: Array<{
  name: string;
  flag: EmailSwitch;
  run: (ctx: JourneyContext) => Promise<StageCounts>;
}> = [
  { name: EMAIL_STAGES.i2, flag: "i2", run: runWhatPriceOpens },
  { name: EMAIL_STAGES.i4, flag: "i4", run: runGiftUnopened },
  { name: EMAIL_STAGES.r2, flag: "r2", run: runSurveyStillSaved },
  { name: EMAIL_STAGES.c2, flag: "c2", run: runBackIntoReport },
  { name: EMAIL_STAGES.i3Price, flag: "i3Price", run: runChooseYourPrice },
  { name: EMAIL_STAGES.i4Price, flag: "i4Price", run: runPriceReminder },
  { name: EMAIL_STAGES.u2, flag: "u2", run: runRestOfYourReport },
  { name: EMAIL_STAGES.u3, flag: "u3", run: runChapterTeaser },
  { name: EMAIL_STAGES.u5, flag: "u5", run: runCreditReminder },
  { name: "pts_survey_not_started", flag: "s3s5", run: runSurveyNotStarted },
  { name: "pts_survey_reminders", flag: "ptsReminders", run: runPaidSurveyReminders },
];

export const runJourneys = (ctx: JourneyContext): Promise<JourneyRun> =>
  runStages(
    ctx,
    STAGES.map((stage) => ({ ...stage, isOn: () => isEmailSwitchOn(stage.flag) }))
  );

/** Every email whose switch is on, in turn, until the budget runs out. */
export async function runStages(
  ctx: JourneyContext,
  stages: Array<{
    name: string;
    isOn: () => Promise<boolean>;
    run: (ctx: JourneyContext) => Promise<StageCounts>;
  }>
): Promise<JourneyRun> {
  const run: JourneyRun = { stages: {}, sent: 0, failed: 0, stoppedEarly: false };
  for (const stage of stages) {
    if (ctx.outOfTime()) {
      run.stoppedEarly = true;
      break;
    }
    if (!(await stage.isOn())) {
      run.stages[stage.name] = "off";
      continue;
    }
    // One email's failure (its candidate query, say) never stops the others.
    const counts = await stage.run(ctx).catch((err: unknown) => {
      logger.error({ err, stage: stage.name }, `email-journeys: ${stage.name} failed`);
      return { ...emptyCounts(), failed: 1 };
    });
    run.stages[stage.name] = counts;
    run.sent += counts.sent;
    run.failed += counts.failed;
  }
  if (ctx.outOfTime()) run.stoppedEarly = true;
  return run;
}

/** What a run did, for cron_run: "sent 3, failed 0 · what_199_opens:3/7 gift_unopened:off". */
export function describeRun(run: JourneyRun): string {
  const stages = Object.entries(run.stages)
    .map(([name, c]) => (c === "off" ? `${name}:off` : `${name}:${c.sent}/${c.candidates}`))
    .join(" ");
  return `sent ${run.sent}, failed ${run.failed}${run.stoppedEarly ? ", stopped at the budget" : ""} · ${stages}`;
}
