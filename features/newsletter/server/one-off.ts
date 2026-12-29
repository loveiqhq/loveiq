/**
 * Email 4, a guide's email, sent once (Mark, 8 and 28 Dec 2026): to each person whose newest test
 * said yes to our emails (16015) and picked the change the guide is for (16001), as its board says
 * ("to everyone who said in the test they want more body confidence"). It is no step of the series
 * (run.ts): a newsletter reader gets it on the side and their series goes on as before. Someone who
 * never joined the newsletter gets it too, with the plain unsubscribe link in the footer: they have
 * no newsletter topics to choose.
 *
 * Left out: a later no to our emails, a suppressed or frozen address (GDPR Art. 18), a reader who
 * unsubscribed, paused, dropped the sexuality topic or chose one email a week, and anyone who
 * bought that guide (refunded too). A reader whose last newsletter email went in the last day waits
 * a day, so a new reader's welcome and email 4 never arrive together, and someone who picked both
 * guides' changes gets the second email a week after the first. An unreadable purchase list
 * sends nothing; one person's error leaves the rest to go. Each send is claimed
 * first (email_journey_send: its stage, sub:<survey>), and anyone with a claim on any of their
 * surveys is done, those the series sent email 4 to before 8 Dec too. At most ONE_OFF_PER_RUN a
 * run, so the few hundred go out over a few hours of the cron's 15-minute runs.
 */

import type { Mailer } from "@shared/emails/mailer";
import { claimAndSend } from "@features/email-journeys/server/send";
import {
  BODY_CONFIDENCE_GUIDE,
  GUIDES,
  NOVELTY_PLAY_GUIDE,
} from "@features/guide-purchase/logic/journey";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import logger from "@shared/observability/logger";
import { SENDER_NAME, seriesEmail } from "../logic/catalog";
import { MAIN_LINK, newsletterLink } from "../logic/links";
import { bodyConfidenceEmail, noveltyPlayEmail } from "../emails/series";
import { stillYes } from "./consent";
import { DEFAULT_TIME_ZONE } from "../logic/time-zone";
import { type SendHour, localTime } from "../logic/schedule";
import { LIST_ID, getJson, mayEmail, readerLinks, zonesOf } from "./reader";

export const ONE_OFF_PER_RUN = 50;
/** Its send window: this many hours from the reader's send hour, where they live. */
export const SEND_WINDOW_HOURS = 3;

/**
 * Each person's best hour (Eman, 14 Dec 2026: "the best time for each user and time zone …
 * especially for USA users"): one of the series' two send hours, 10:00 or 20:00 in their own
 * time zone. A newsletter reader keeps the one the series gave them; anyone else gets the one
 * nearer the time of day they took the test (when they said yes to our emails): 20:00 for
 * who took it from 15:00 to 02:59 there, 10:00 for the rest.
 */
export function sendHourOf(testedAt: string | null, timeZone: string): SendHour {
  const ms = testedAt ? Date.parse(testedAt) : NaN;
  if (Number.isNaN(ms)) return 10;
  const { hour } = localTime(ms, timeZone);
  return hour >= 15 || hour < 3 ? 20 : 10;
}

/** Whether it is now the person's send window: their send hour and the hours after it. */
export function inSendWindow(nowMs: number, timeZone: string, sendHour: number): boolean {
  const { hour } = localTime(nowMs, timeZone);
  return hour >= sendHour && hour < sendHour + SEND_WINDOW_HOURS;
}

/** Each guide's email and the answer at 16001 it is for (data/survey-data.ts; 20260614170000). */
export const GUIDE_EMAILS = [
  {
    def: seriesEmail(4)!,
    guide: BODY_CONFIDENCE_GUIDE,
    option: "Feeling more confident in my own body",
    build: bodyConfidenceEmail,
  },
  {
    def: seriesEmail(7)!,
    guide: NOVELTY_PLAY_GUIDE,
    option: "More excitement, freshness, or playfulness",
    build: noveltyPlayEmail,
  },
] as const;
type GuideEmail = (typeof GUIDE_EMAILS)[number];

/** PostgREST hands out at most this many rows a read. */
const PAGE = 1000;
const DAY = 86_400_000;
/** At least this long between two guides' emails to one person. */
const GUIDE_GAP = 7 * DAY;

export interface OneOffContext {
  resend: Mailer;
  nowMs: number;
  outOfTime: () => boolean;
}

export interface OneOffRun {
  sent: number;
  failed: number;
  /** Sends the mail service put off (a rate limit): their claims are freed for the next run. */
  retried: number;
  /** People it fits whose send window (sendHourOf) is not now: a later run sends theirs. */
  waiting?: number;
  stoppedEarly: boolean;
}

interface Survey {
  id: number;
  user_id: number | null;
  marketing_opt_in_at: string | null;
  app_user?: {
    email?: string | null;
    first_name?: string | null;
    processing_restricted_at?: string | null;
  } | null;
}

interface ReaderRow {
  user_id: number;
  topics: string[];
  frequency: string;
  paused_until: string | null;
  unsubscribed_at: string | null;
  series_sent_at: string | null;
  send_hour: number;
  time_zone: string;
}

const chunks = <T>(xs: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size));

/** Every row a filter matches, newest id first, a page at a time. */
async function readAll<T extends { id: number }>(path: string): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const last = rows.length ? `&id=lt.${rows[rows.length - 1]!.id}` : "";
    const page = await getJson<T[]>(`${path}${last}&order=id.desc&limit=${PAGE}`);
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

interface PicksRow {
  survey_submission_id: number;
  answer_text: string | null;
  answer_option?: { option_text?: string | null } | null;
  survey_submission_answer_options?: Array<{
    answer_option?: { option_text?: string | null } | null;
  }> | null;
}

/**
 * A 16001 answer's picks, wherever the survey kept them (as the admin's submission view reads
 * them): a multiple choice answer keeps each pick in survey_submission_answer_options and none
 * on its own row (submit_survey; every production answer, 8 Dec 2026), an older single answer
 * on its row, and a label the option list didn't match in answer_text, joined by " | ".
 */
function picksOf(r: PicksRow): string[] {
  return [
    ...(r.survey_submission_answer_options ?? []).map((o) => o.answer_option?.option_text),
    r.answer_option?.option_text,
    ...(r.answer_text ?? "").split(" | "),
  ].filter((t): t is string => Boolean(t));
}

/** The surveys among `ids` that picked `option` at 16001: one answer row each. */
async function pickedAt16001(ids: number[], option: string): Promise<Set<number>> {
  const picked = new Set<number>();
  for (const part of chunks(ids, 200)) {
    const rows = await getJson<PicksRow[]>(
      `/rest/v1/survey_submission_answer?survey_submission_id=in.(${part.join(",")})` +
        "&select=survey_submission_id,answer_text,survey_question!inner(frontend_qid)," +
        "answer_option!fk_ssa_answer_option(option_text)," +
        "survey_submission_answer_options(answer_option!fk_ssao_answer_option(option_text))" +
        "&survey_question.frontend_qid=eq.16001"
    );
    for (const r of rows) {
      if (picksOf(r).includes(option)) picked.add(r.survey_submission_id);
    }
  }
  return picked;
}

/** The newsletter rows of these people, by user id: none for who never joined. */
async function readersOf(userIds: number[]): Promise<Map<number, ReaderRow>> {
  const readers = new Map<number, ReaderRow>();
  for (const part of chunks(userIds, 200)) {
    const rows = await getJson<ReaderRow[]>(
      `/rest/v1/newsletter_subscriber?user_id=in.(${part.join(",")})` +
        "&select=user_id,topics,frequency,paused_until,unsubscribed_at,series_sent_at,send_hour,time_zone"
    );
    for (const r of rows) readers.set(r.user_id, r);
  }
  return readers;
}

/** Whether a newsletter reader's choices, and their last newsletter email, leave room for it. */
function readerTakesIt(r: ReaderRow, nowMs: number): boolean {
  if (r.unsubscribed_at || !r.topics.includes("sexuality")) return false;
  if (r.paused_until && Date.parse(r.paused_until) > nowMs) return false;
  // Never on the heels of another newsletter email: a new reader's welcome goes first.
  if (r.series_sent_at && nowMs - Date.parse(r.series_sent_at) < DAY) return false;
  // "One email a week": the series' Tuesday email is theirs.
  return r.frequency !== "weekly";
}

interface Facts {
  yes: Set<number>;
  readers: Map<number, ReaderRow>;
  buyers: Set<string | undefined>;
  /** Each survey's time zone. */
  zones: Map<number, string>;
}

/** One person's email: "stop" when no email can go this run (no unsubscribe secret). */
async function sendOne(
  ctx: OneOffContext,
  { def, guide, build }: GuideEmail,
  s: Survey,
  facts: Facts
): Promise<"sent" | "failed" | "retry" | "skipped" | "waiting" | "stop"> {
  const email = s.app_user?.email?.trim().toLowerCase();
  if (!email || s.app_user?.processing_restricted_at || facts.buyers.has(email)) return "skipped";
  if (!facts.yes.has(s.user_id!)) return "skipped";
  const reader = facts.readers.get(s.user_id!);
  if (reader && !readerTakesIt(reader, ctx.nowMs)) return "skipped";
  // A newsletter reader keeps the series' zone and hour; anyone else's come from their test.
  const timeZone = reader?.time_zone ?? facts.zones.get(s.id) ?? DEFAULT_TIME_ZONE;
  const sendHour = reader?.send_hour ?? sendHourOf(s.marketing_opt_in_at, timeZone);
  if (!inSendWindow(ctx.nowMs, timeZone, sendHour)) return "waiting";
  if (!(await mayEmail(email))) return "skipped";
  const links = readerLinks(email, def.stage);
  if (!links) return "stop";

  const site = getEmailSiteUrl();
  const built = build({
    siteUrl: site,
    firstName: s.app_user?.first_name ?? null,
    // The topics page is a newsletter reader's; anyone else gets the plain unsubscribe page.
    prefsUrl: reader ? links.prefsUrl : null,
    unsubscribeUrl: reader ? links.unsubscribeUrl : links.oneClick,
    guideUrl: newsletterLink(`${site}${GUIDES[guide].landingPath}`, def.stage, MAIN_LINK),
    testedAt: s.marketing_opt_in_at,
    timeZone,
    nowMs: ctx.nowMs,
  });
  const outcome = await claimAndSend(
    ctx.resend,
    { emailKey: def.stage, target: `sub:${s.id}`, submissionId: s.id },
    {
      to: email,
      email: built,
      stage: def.stage,
      submissionId: s.id,
      unsubscribeUrl: links.oneClick,
      fromName: `${SENDER_NAME} at LoveIQ`,
      listId: LIST_ID,
      tags: [],
    }
  );
  // "retry" (a rate limit) dropped its claim: the next run tries them again.
  return outcome === "already" ? "skipped" : outcome;
}

export async function sendGuideEmailOnce(
  ctx: OneOffContext,
  guideEmail: GuideEmail
): Promise<OneOffRun> {
  const { def, guide, option } = guideEmail;
  const run: OneOffRun = { sent: 0, failed: 0, retried: 0, waiting: 0, stoppedEarly: false };

  // Each person's newest survey that said yes to our emails.
  const surveys = await readAll<Survey>(
    "/rest/v1/survey_submission?marketing_opt_in=is.true&marketing_opt_in_at=not.is.null" +
      "&select=id,user_id,marketing_opt_in_at,app_user!fk_survey_submission_user(email,first_name,processing_restricted_at)"
  );
  const personOf = new Map(surveys.map((s) => [s.id, s.user_id]));
  const newest = new Map<number, Survey>();
  for (const s of surveys) if (s.user_id && !newest.has(s.user_id)) newest.set(s.user_id, s);

  // Done for anyone it went to, on any of their surveys: the series' email 4 before 8 Dec too.
  // Not yet for anyone another guide's email went to within GUIDE_GAP.
  const claims = await readAll<{
    id: number;
    email_key: string;
    survey_submission_id: number | null;
    claimed_at: string;
  }>(
    `/rest/v1/email_journey_send?email_key=in.(${GUIDE_EMAILS.map((g) => g.def.stage).join(",")})` +
      "&select=id,email_key,survey_submission_id,claimed_at"
  );
  for (const c of claims) {
    const user = c.survey_submission_id === null ? null : personOf.get(c.survey_submission_id);
    const done = c.email_key === def.stage || ctx.nowMs - Date.parse(c.claimed_at) < GUIDE_GAP;
    if (user && done) newest.delete(user);
  }

  const picked = await pickedAt16001(
    [...newest.values()].map((s) => s.id),
    option
  );
  const fits = [...newest.values()].filter((s) => picked.has(s.id));
  if (!fits.length) return run;

  const users = fits.map((s) => s.user_id!);
  const [yes, readers, zones, purchases] = await Promise.all([
    stillYes(users),
    readersOf(users),
    zonesOf(fits.map((s) => s.id)),
    readAll<{ id: number; customer_email: string | null }>(
      `/rest/v1/guide_purchase?guide=eq.${guide}&status=in.(paid,refunded)&select=id,customer_email`
    ),
  ]);
  const facts: Facts = {
    yes,
    readers,
    buyers: new Set(purchases.map((p) => p.customer_email?.trim().toLowerCase())),
    zones,
  };

  for (const s of fits) {
    // A put-off send counts too: a mail service that refuses every send isn't asked 380 times.
    if (run.sent + run.failed + run.retried >= ONE_OFF_PER_RUN) break;
    if (ctx.outOfTime()) {
      run.stoppedEarly = true;
      break;
    }
    let outcome: Awaited<ReturnType<typeof sendOne>>;
    try {
      outcome = await sendOne(ctx, guideEmail, s, facts);
    } catch (err) {
      // One person's error (a read, their claim) leaves the rest to go.
      run.failed++;
      logger.warn(
        { err, stage: def.stage, submissionId: s.id },
        "newsletter: a guide's email failed for one person"
      );
      continue;
    }
    // No unsubscribe link can be made, so no email may go: the run stops on an error, never a
    // quiet "sent 0, failed 0", which reads as done.
    if (outcome === "stop") throw new Error("newsletter: a guide's email has no unsubscribe links");
    if (outcome === "sent") run.sent++;
    else if (outcome === "failed") run.failed++;
    else if (outcome === "retry") run.retried++;
    else if (outcome === "waiting") run.waiting = (run.waiting ?? 0) + 1;
  }
  return run;
}
