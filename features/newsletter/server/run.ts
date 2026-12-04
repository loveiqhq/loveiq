/**
 * The newsletter's job (app/api/cron/newsletter, every 15 minutes): enrol, then send.
 *
 * 1. Enrol new opt-ins: a finished survey that said yes to 16015 in the last WELCOME_WINDOW,
 *    whose person is not enrolled yet, not frozen (GDPR Art. 18) and not on the suppression
 *    list. Only while email 1's switch is on: enrolling is what sends the welcome.
 * 2. Enrol earlier opt-ins (newsletter_backlog on, and email 1's): newest first, at most
 *    BACKLOG_PER_WEEK in any 7 days and BACKLOG_PER_RUN a run.
 * 3. Send each enrolled reader their next email when it is due (logic/schedule.ts), its switch
 *    is on and they still may be emailed. An email whose switch is off, or whose destination is
 *    missing (email 6 until the State of Desire report has one), holds the reader there: the
 *    series never skips ahead. A reader who unsubscribed, paused, or dropped the sexuality topic
 *    gets nothing.
 *
 * Each send is claimed in email_journey_send first (features/email-journeys/server/send.ts): a
 * lost email beats a double one. A claim refused for good (a bad address) moves the reader on.
 */

import type { Resend } from "resend";
import { supabaseFetch } from "@features/admin/server/supabase";
import { claimAndSend } from "@features/email-journeys/server/send";
import { CREDIT, GUARANTEE_DAYS } from "@features/email-journeys/emails/facts";
import type { KitEmail } from "@features/email-journeys/emails/kit";
import {
  getReportPlanByPersonalReportId,
  hasInitialUnlockByPersonalReportId,
} from "@features/report/server/planAccess";
import { pricingArmForReport } from "@features/pricing/logic/reportPricing";
import { normalizeArchetypeName } from "@features/report/server/chapterTease";
import { isFeatureEnabled } from "@shared/flags/system-flags";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { suppressionState } from "@shared/emails/suppression";
import { buildUnsubscribeUrl, generateUnsubscribeToken } from "@shared/emails/unsubscribe-token";
import logger from "@shared/observability/logger";
import {
  BACKLOG_FLAG,
  BACKLOG_PER_RUN,
  BACKLOG_PER_WEEK,
  GUIDE_PATH,
  SENDER_NAME,
  SERIES,
  STATE_OF_DESIRE_URL,
  seriesEmail,
  type SeriesEmail,
} from "../logic/catalog";
import { MAIN_LINK, newsletterLink } from "../logic/links";
import {
  SEND_HOURS,
  WELCOME_WINDOW_MS,
  isTimeZone,
  nextSend,
  type SendHour,
} from "../logic/schedule";
import { DEFAULT_TIME_ZONE, timeZoneFor } from "../logic/time-zone";
import {
  READING_LINKS,
  bodyConfidenceEmail,
  fantasyEmail,
  pedalsEmail,
  readingEmail,
  stateOfDesireEmail,
  welcomeEmail,
  type Common,
} from "../emails/series";

const DAY = 86_400_000;
const LIST_ID = "LoveIQ Newsletter <newsletter.send.loveiq.org>";
/** Readers read per page; every page is read each run, so none is ever left behind. */
const PAGE_SIZE = 500;

export const CHAPTERS = {
  fantasy: "typical_sexual_fantasy_amp_practice_tendencies",
  pedals: "typical_arousal_accelerators_turn_ons_of_the_core_archetype",
  beliefs: "typical_beliefs",
} as const;

export interface NewsletterContext {
  resend: Resend;
  nowMs: number;
  outOfTime: () => boolean;
}

export interface NewsletterRun {
  enrolled: { optin: number; backlog: number };
  sent: number;
  failed: number;
  /** Readers whose next email is due but held (its switch off, or no destination yet). */
  held: number;
  skipped: number;
  stoppedEarly: boolean;
}

const iso = (ms: number) => encodeURIComponent(new Date(ms).toISOString());

async function getJson<T>(path: string): Promise<T> {
  const r = await supabaseFetch(path);
  if (!r.ok) throw new Error(`newsletter_query_failed:${r.status}:${path.split("?")[0]}`);
  return (await r.json()) as T;
}

/** Only an address the suppression list clears (an unreadable list is no answer: skip). */
async function mayEmail(email: string): Promise<boolean> {
  return (await suppressionState(email)) === "clear";
}

// ── Enrolment ────────────────────────────────────────────────────────────────────────────

interface OptinRow {
  id: number;
  user_id: number | null;
  marketing_opt_in_at: string | null;
  app_user?: { email?: string | null; processing_restricted_at?: string | null } | null;
}

const OPTIN_SELECT =
  "id,user_id,marketing_opt_in_at,app_user!fk_survey_submission_user(email,processing_restricted_at)";

/** The reader's zone, from their country and postcode answers. */
async function zoneOf(submissionId: number): Promise<string> {
  const rows = await getJson<
    Array<{
      answer_text: string | null;
      survey_question?: { frontend_qid?: string } | null;
      answer_option?: { option_text?: string | null } | null;
    }>
  >(
    `/rest/v1/survey_submission_answer?survey_submission_id=eq.${submissionId}` +
      "&select=answer_text,survey_question!inner(frontend_qid),answer_option!fk_ssa_answer_option(option_text)" +
      "&survey_question.frontend_qid=in.(15001,15002)"
  );
  const answer = (qid: string) => {
    const r = rows.find((x) => x.survey_question?.frontend_qid === qid);
    return r?.answer_option?.option_text ?? r?.answer_text ?? null;
  };
  const zone = timeZoneFor(answer("15001"), answer("15002"));
  return isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE;
}

/** The timing test's arm: half at 10:00, half at 20:00 (Mark's timing board). */
function pickSendHour(): SendHour {
  return SEND_HOURS[Math.random() < 0.5 ? 0 : 1]!;
}

/** Enrols one person; false when they may not be emailed or are enrolled already. */
async function enrol(row: OptinRow, source: "optin" | "backlog", nowMs: number): Promise<boolean> {
  const email = row.app_user?.email?.trim().toLowerCase();
  if (
    !row.user_id ||
    !email ||
    row.app_user?.processing_restricted_at ||
    !row.marketing_opt_in_at
  ) {
    return false;
  }
  if (!(await mayEmail(email))) return false;
  const res = await supabaseFetch("/rest/v1/newsletter_subscriber?on_conflict=user_id", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({
      user_id: row.user_id,
      survey_submission_id: row.id,
      source,
      opted_in_at: row.marketing_opt_in_at,
      enrolled_at: new Date(nowMs).toISOString(),
      send_hour: pickSendHour(),
      time_zone: await zoneOf(row.id),
    }),
  });
  if (!res.ok) throw new Error(`newsletter_enrol_failed:${res.status}`);
  return ((await res.json()) as unknown[]).length > 0;
}

/** The people already enrolled, by user id. */
async function enrolledUsers(userIds: number[]): Promise<Set<number>> {
  if (!userIds.length) return new Set();
  const rows = await getJson<Array<{ user_id: number }>>(
    `/rest/v1/newsletter_subscriber?user_id=in.(${userIds.join(",")})&select=user_id`
  );
  return new Set(rows.map((r) => r.user_id));
}

/** Newest opt-in per person: people not yet enrolled whose latest answer is still yes. */
async function newPeople(rows: OptinRow[]): Promise<OptinRow[]> {
  const byUser = new Map<number, OptinRow>();
  for (const r of rows) if (r.user_id && !byUser.has(r.user_id)) byUser.set(r.user_id, r);
  const done = await enrolledUsers([...byUser.keys()]);
  const fresh = [...byUser.values()].filter((r) => !done.has(r.user_id!));
  const yes = await stillYes(fresh.map((r) => r.user_id!));
  return fresh.filter((r) => yes.has(r.user_id!));
}

/**
 * The people whose latest answer to 16015 is still yes: a retake that said no withdraws the
 * earlier yes (GDPR Art. 7(3)); a survey that left the question unanswered changes nothing.
 */
async function stillYes(userIds: number[]): Promise<Set<number>> {
  const yes = new Set<number>();
  // In chunks of 200 people: a short address, and far below a read's 1,000-row cap.
  for (let i = 0; i < userIds.length; i += 200) {
    const rows = await getJson<Array<{ user_id: number; marketing_opt_in: boolean }>>(
      `/rest/v1/survey_submission?user_id=in.(${userIds.slice(i, i + 200).join(",")})` +
        "&marketing_opt_in=not.is.null&select=user_id,marketing_opt_in&order=id.desc"
    );
    const seen = new Set<number>();
    for (const r of rows) {
      if (seen.has(r.user_id)) continue;
      seen.add(r.user_id);
      if (r.marketing_opt_in) yes.add(r.user_id);
    }
  }
  return yes;
}

async function enrolNewOptins(ctx: NewsletterContext): Promise<number> {
  const rows = await getJson<OptinRow[]>(
    `/rest/v1/survey_submission?marketing_opt_in=is.true&marketing_opt_in_at=gt.${iso(ctx.nowMs - WELCOME_WINDOW_MS)}` +
      `&select=${OPTIN_SELECT}&order=marketing_opt_in_at.desc&limit=200`
  );
  let n = 0;
  for (const row of await newPeople(rows)) {
    if (ctx.outOfTime()) break;
    if (await enrol(row, "optin", ctx.nowMs)) n++;
  }
  return n;
}

async function enrolBacklog(ctx: NewsletterContext): Promise<number> {
  const recent = await getJson<unknown[]>(
    `/rest/v1/newsletter_subscriber?source=eq.backlog&enrolled_at=gt.${iso(ctx.nowMs - 7 * DAY)}&select=id`
  );
  let quota = Math.min(BACKLOG_PER_RUN, BACKLOG_PER_WEEK - recent.length);
  if (quota <= 0) return 0;
  // ponytail: reads every earlier opt-in (about a thousand) each run until the backlog is done;
  // an "enrolled" join in SQL if it ever grows to tens of thousands.
  const rows = await getJson<OptinRow[]>(
    `/rest/v1/survey_submission?marketing_opt_in=is.true&marketing_opt_in_at=lte.${iso(ctx.nowMs - WELCOME_WINDOW_MS)}` +
      `&select=${OPTIN_SELECT}&order=marketing_opt_in_at.desc&limit=5000`
  );
  let n = 0;
  for (const row of await newPeople(rows)) {
    if (quota <= 0 || ctx.outOfTime()) break;
    if (await enrol(row, "backlog", ctx.nowMs)) {
      n++;
      quota--;
    }
  }
  return n;
}

// ── Sending ──────────────────────────────────────────────────────────────────────────────

interface SubscriberRow {
  id: number;
  user_id: number;
  survey_submission_id: number;
  enrolled_at: string;
  send_hour: SendHour;
  time_zone: string;
  series_step: number;
  series_sent_at: string | null;
  frequency: string;
  topics: string[];
  paused_until: string | null;
  app_user?: {
    email?: string | null;
    first_name?: string | null;
    processing_restricted_at?: string | null;
  } | null;
}

const SUBSCRIBER_SELECT =
  "id,user_id,survey_submission_id,enrolled_at,send_hour,time_zone,series_step,series_sent_at,frequency,topics,paused_until," +
  "app_user!newsletter_subscriber_user_id_fkey(email,first_name,processing_restricted_at)";

async function liveReportToken(submissionId: number): Promise<string | null> {
  const now = iso(Date.now());
  const rows = await getJson<Array<{ token: string | null }>>(
    `/rest/v1/report_access_token?survey_submission_id=eq.${submissionId}&revoked_at=is.null&token=not.is.null` +
      `&or=(expires_at.is.null,expires_at.gt.${now})&select=token&order=created_at.desc&limit=1`
  );
  return rows[0]?.token ?? null;
}

/** What the report emails need to know about the reader's report. */
interface ReportFacts {
  token: string;
  /** The archetype the email may name, or null ("your archetype"). */
  archetype: string | null;
  ownsChapters: boolean;
  priceNote: string;
}

async function reportFacts(submissionId: number): Promise<ReportFacts | null> {
  const token = await liveReportToken(submissionId);
  if (!token) return null;
  const [reports, scores] = await Promise.all([
    getJson<Array<{ id: number; initial_gate_cohort_at: string | null }>>(
      `/rest/v1/personal_report?survey_submission_id=eq.${submissionId}&select=id,initial_gate_cohort_at&order=id.desc&limit=1`
    ),
    getJson<Array<{ primary_archetype: string | null; v5_primary_archetype: string | null }>>(
      `/rest/v1/scoring_result?survey_submission_id=eq.${submissionId}&select=primary_archetype,v5_primary_archetype&limit=1`
    ),
  ]);
  const report = reports[0];
  if (!report) return null;
  const [plan, initial] = await Promise.all([
    getReportPlanByPersonalReportId(report.id),
    hasInitialUnlockByPersonalReportId(report.id),
  ]);
  // The €1.99 step sells the Core Archetype: name it only to a reader who sees it already.
  const mayName = !report.initial_gate_cohort_at || plan !== null || initial;
  const archetype = mayName
    ? normalizeArchetypeName(
        scores[0]?.v5_primary_archetype || scores[0]?.primary_archetype || null
      )
    : null;
  const ownsChapters = plan === "full_report" || plan === "all_reports";
  // No price: the full report's price follows the reader's arm and device, which an email
  // cannot know at the click. The credit is certain where it applies (the A3 arm's holders).
  const credit = initial && pricingArmForReport(report.id) === "A3";
  const priceNote = credit
    ? `With your ${CREDIT} credit · ${GUARANTEE_DAYS}-day money-back guarantee`
    : `${GUARANTEE_DAYS}-day money-back guarantee`;
  return { token, archetype: archetype || null, ownsChapters, priceNote };
}

function reportLink(token: string, stage: string, chapter: string | null): string {
  const url = new URL(`${getEmailSiteUrl()}/report/${encodeURIComponent(token)}`);
  url.searchParams.set("from", "email");
  if (chapter) url.searchParams.set("chapter", chapter);
  return newsletterLink(url.toString(), stage, MAIN_LINK);
}

/** The footer's two links and the one-click header's, each signed for this reader and email. */
function readerLinks(
  email: string,
  stage: string
): { prefsUrl: string; unsubscribeUrl: string; oneClick: string } | null {
  const secret = process.env.UNSUBSCRIBE_SECRET;
  if (!secret) return null;
  const site = getEmailSiteUrl();
  const token = encodeURIComponent(generateUnsubscribeToken(email, secret, stage));
  return {
    // Through /api/email-preferences/open, which keeps the token out of the page's address.
    prefsUrl: `${site}/api/email-preferences/open?t=${token}&from=topics`,
    unsubscribeUrl: `${site}/api/email-preferences/open?t=${token}`,
    oneClick: buildUnsubscribeUrl(email, site, secret, stage),
  };
}

/** The email for a step, or null when it cannot be built yet (no report, no destination). */
async function buildFor(
  def: SeriesEmail,
  sub: SubscriberRow,
  common: Common
): Promise<KitEmail | null> {
  const stage = def.stage;
  const link = (url: string, content: string) => newsletterLink(url, stage, content);
  switch (def.step) {
    case 1:
      return welcomeEmail(common);
    case 2: {
      const f = await reportFacts(sub.survey_submission_id);
      if (!f) return null;
      return fantasyEmail({
        ...common,
        archetype: f.archetype,
        chapterUrl: reportLink(f.token, stage, CHAPTERS.fantasy),
      });
    }
    case 3: {
      const f = await reportFacts(sub.survey_submission_id);
      if (!f) return null;
      return pedalsEmail({
        ...common,
        archetype: f.archetype,
        chapterUrl: reportLink(f.token, stage, CHAPTERS.pedals),
        priceNote: f.ownsChapters ? null : f.priceNote,
        bookUrl: link(READING_LINKS.comeAsYouAre, "book_come_as_you_are"),
      });
    }
    case 4:
      return bodyConfidenceEmail({
        ...common,
        guideUrl: link(`${getEmailSiteUrl()}${GUIDE_PATH}`, MAIN_LINK),
      });
    case 5: {
      const f = await reportFacts(sub.survey_submission_id);
      if (!f) return null;
      return readingEmail({
        ...common,
        archetype: f.archetype,
        chaptersUrl: reportLink(f.token, stage, CHAPTERS.beliefs),
        reportUrl: reportLink(f.token, stage, null),
        links: {
          matingInCaptivity: link(READING_LINKS.matingInCaptivity, "book_mating_in_captivity"),
          tellMeWhatYouWant: link(READING_LINKS.tellMeWhatYouWant, "book_tell_me_what_you_want"),
          podcastSpotify: link(READING_LINKS.podcastSpotify, "podcast_spotify"),
          podcastApple: link(READING_LINKS.podcastApple, "podcast_apple"),
        },
      });
    }
    case 6:
      if (!STATE_OF_DESIRE_URL) return null;
      return stateOfDesireEmail({ ...common, reportUrl: link(STATE_OF_DESIRE_URL, MAIN_LINK) });
  }
}

async function advance(subscriberId: number, step: number, atMs: number): Promise<void> {
  const res = await supabaseFetch(`/rest/v1/newsletter_subscriber?id=eq.${subscriberId}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      series_step: step,
      series_sent_at: new Date(atMs).toISOString(),
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) throw new Error(`newsletter_advance_failed:${res.status}`);
}

type Outcome = "sent" | "failed" | "held" | "skipped" | "waiting";

async function sendNext(
  ctx: NewsletterContext,
  sub: SubscriberRow,
  switches: Map<string, boolean>
): Promise<Outcome> {
  if (!sub.topics.includes("sexuality")) return "skipped";
  const next = nextSend(
    {
      enrolledAt: Date.parse(sub.enrolled_at),
      step: sub.series_step,
      lastSentAt: sub.series_sent_at ? Date.parse(sub.series_sent_at) : null,
      sendHour: sub.send_hour,
      timeZone: isTimeZone(sub.time_zone) ? sub.time_zone : DEFAULT_TIME_ZONE,
      pausedUntil: sub.paused_until ? Date.parse(sub.paused_until) : null,
    },
    ctx.nowMs
  );
  if (!next) return "skipped";
  if ("expired" in next) {
    // The welcome's window closed unsent: the series goes on from today.
    await advance(sub.id, next.step, ctx.nowMs);
    return "skipped";
  }
  if (next.at > ctx.nowMs) return "waiting";
  const def = seriesEmail(next.step);
  if (!def || !switches.get(def.flag)) return "held";

  const email = sub.app_user?.email?.trim().toLowerCase();
  if (!email || sub.app_user?.processing_restricted_at) return "skipped";
  if (!(await mayEmail(email))) return "skipped";
  // A retake that said no since they were enrolled ends the series.
  if (!(await stillYes([sub.user_id])).has(sub.user_id)) return "skipped";
  const links = readerLinks(email, def.stage);
  if (!links) return "held";
  const built = await buildFor(def, sub, {
    siteUrl: getEmailSiteUrl(),
    firstName: sub.app_user?.first_name ?? null,
    prefsUrl: links.prefsUrl,
    unsubscribeUrl: links.unsubscribeUrl,
  });
  if (!built) return "held";

  const target = `sub:${sub.survey_submission_id}`;
  const outcome = await claimAndSend(
    ctx.resend,
    { emailKey: def.stage, target, submissionId: sub.survey_submission_id },
    {
      to: email,
      email: built,
      stage: def.stage,
      submissionId: sub.survey_submission_id,
      unsubscribeUrl: links.oneClick,
      fromName: `${SENDER_NAME} at LoveIQ`,
      listId: LIST_ID,
      // The timing test's arm, kept as the email's version (email_message_event.variant).
      tags: def.step > 1 ? [{ name: "arm", value: sub.send_hour === 10 ? "am" : "pm" }] : [],
    }
  );
  if (outcome === "sent" || outcome === "failed") {
    await advance(sub.id, next.step, ctx.nowMs);
    return outcome;
  }
  if (outcome === "already") {
    // An earlier run claimed this email: it went, or its send or its step was lost on the way.
    // Move on either way: a lost email beats a double one.
    await advance(sub.id, next.step, ctx.nowMs);
    return "skipped";
  }
  return outcome === "retry" ? "waiting" : "skipped";
}

export async function runNewsletter(ctx: NewsletterContext): Promise<NewsletterRun> {
  const flags = [...SERIES.map((s) => s.flag), BACKLOG_FLAG];
  const values = await Promise.all(flags.map((f) => isFeatureEnabled(f, false)));
  const switches = new Map(flags.map((f, i) => [f, values[i]!] as const));
  const run: NewsletterRun = {
    enrolled: { optin: 0, backlog: 0 },
    sent: 0,
    failed: 0,
    held: 0,
    skipped: 0,
    stoppedEarly: false,
  };

  if (switches.get(SERIES[0]!.flag)) {
    run.enrolled.optin = await enrolNewOptins(ctx);
    if (switches.get(BACKLOG_FLAG)) run.enrolled.backlog = await enrolBacklog(ctx);
  }

  // Read only the readers whose next email is switched on and who are not paused, welcomes
  // first, then the rest page by page: readers waiting at a held email (email 4 until the paid
  // guide is live) never crowd a new reader's welcome out of the read.
  const open = SERIES.filter((s) => switches.get(s.flag)).map((s) => s.step - 1);
  const nowIso = iso(ctx.nowMs);
  const groups = [open.filter((step) => step === 0), open.filter((step) => step > 0)];
  for (const steps of groups) {
    if (!steps.length) continue;
    let lastId = 0;
    for (;;) {
      const page = await getJson<SubscriberRow[]>(
        `/rest/v1/newsletter_subscriber?series_step=in.(${steps.join(",")})&unsubscribed_at=is.null` +
          `&or=(paused_until.is.null,paused_until.lt.${nowIso})&id=gt.${lastId}` +
          `&select=${SUBSCRIBER_SELECT}&order=id.asc&limit=${PAGE_SIZE}`
      );
      for (const sub of page) {
        if (ctx.outOfTime()) {
          run.stoppedEarly = true;
          return run;
        }
        try {
          const outcome = await sendNext(ctx, sub, switches);
          if (outcome === "sent") run.sent++;
          else if (outcome === "failed") run.failed++;
          else if (outcome === "held") run.held++;
          else if (outcome === "skipped") run.skipped++;
        } catch (err) {
          run.failed++;
          logger.warn({ err, subscriberId: sub.id }, "newsletter: a reader failed");
        }
      }
      if (page.length < PAGE_SIZE) break;
      lastId = page[page.length - 1]!.id;
    }
  }
  return run;
}
