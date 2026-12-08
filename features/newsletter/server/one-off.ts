/**
 * Email 4, the Body Confidence Guide's email, sent once (Mark, 8 Dec 2026): to each person whose
 * newest test said yes to our emails (16015) and picked "Feeling more confident in my own body"
 * (16001), as its board says ("to everyone who said in the test they want more body
 * confidence"). It is no step of the series (run.ts): a newsletter reader gets it on the side and
 * their series goes on as before. Someone who never joined the newsletter gets it too, with the
 * plain unsubscribe link in the footer: they have no newsletter topics to choose.
 *
 * Left out: a later no to our emails, a suppressed or frozen address (GDPR Art. 18), a reader who
 * unsubscribed, paused, dropped the sexuality topic or chose one email a week, and anyone who
 * bought the guide (refunded too). An unreadable purchase list sends nothing. Each send is claimed
 * first (email_journey_send: nl_loveiq_4, sub:<survey>), and anyone with a claim on any of their
 * surveys is done, those the series sent email 4 to before 8 Dec too. At most ONE_OFF_PER_RUN a
 * run, so the few hundred go out over a few hours of the cron's 15-minute runs.
 */

import type { Mailer } from "@shared/emails/mailer";
import { claimAndSend } from "@features/email-journeys/server/send";
import { GUIDE_LANDING_PATH } from "@features/guide-purchase/logic/journey";
import { getEmailSiteUrl } from "@shared/emails/site-url";
import { SENDER_NAME, seriesEmail } from "../logic/catalog";
import { MAIN_LINK, newsletterLink } from "../logic/links";
import { bodyConfidenceEmail } from "../emails/series";
import { stillYes } from "./consent";
import { LIST_ID, getJson, mayEmail, readerLinks, zoneOf } from "./reader";

export const ONE_OFF_PER_RUN = 50;
/** The answer at 16001 that email 4 is for (data/survey-data.ts; migration 20260614170000). */
export const BODY_CONFIDENCE_OPTION = "Feeling more confident in my own body";
/** PostgREST hands out at most this many rows a read. */
const PAGE = 1000;

export interface OneOffContext {
  resend: Mailer;
  nowMs: number;
  outOfTime: () => boolean;
}

export interface OneOffRun {
  sent: number;
  failed: number;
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

/** The surveys among `ids` that picked body confidence at 16001 (two picks at most each). */
async function pickedBodyConfidence(ids: number[]): Promise<Set<number>> {
  const picked = new Set<number>();
  for (const part of chunks(ids, 200)) {
    const rows = await getJson<
      Array<{
        survey_submission_id: number;
        answer_option?: { option_text?: string | null } | null;
      }>
    >(
      `/rest/v1/survey_submission_answer?survey_submission_id=in.(${part.join(",")})` +
        "&select=survey_submission_id,survey_question!inner(frontend_qid),answer_option!fk_ssa_answer_option(option_text)" +
        "&survey_question.frontend_qid=eq.16001"
    );
    for (const r of rows) {
      if (r.answer_option?.option_text === BODY_CONFIDENCE_OPTION)
        picked.add(r.survey_submission_id);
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
        "&select=user_id,topics,frequency,paused_until,unsubscribed_at"
    );
    for (const r of rows) readers.set(r.user_id, r);
  }
  return readers;
}

/** Whether a newsletter reader's choices leave room for email 4. */
function readerTakesIt(r: ReaderRow, nowMs: number): boolean {
  if (r.unsubscribed_at || !r.topics.includes("sexuality")) return false;
  if (r.paused_until && Date.parse(r.paused_until) > nowMs) return false;
  // "One email a week": the series' Tuesday email is theirs.
  return r.frequency !== "weekly";
}

export async function sendBodyConfidenceOnce(ctx: OneOffContext): Promise<OneOffRun> {
  const def = seriesEmail(4)!;
  const run: OneOffRun = { sent: 0, failed: 0, stoppedEarly: false };

  // Each person's newest survey that said yes to our emails.
  const surveys = await readAll<Survey>(
    "/rest/v1/survey_submission?marketing_opt_in=is.true&marketing_opt_in_at=not.is.null" +
      "&select=id,user_id,marketing_opt_in_at,app_user!fk_survey_submission_user(email,first_name,processing_restricted_at)"
  );
  const personOf = new Map(surveys.map((s) => [s.id, s.user_id]));
  const newest = new Map<number, Survey>();
  for (const s of surveys) if (s.user_id && !newest.has(s.user_id)) newest.set(s.user_id, s);

  // Done for anyone it went to, on any of their surveys: the series' email 4 before 8 Dec too.
  const claims = await readAll<{ id: number; survey_submission_id: number | null }>(
    `/rest/v1/email_journey_send?email_key=eq.${def.stage}&select=id,survey_submission_id`
  );
  for (const c of claims) {
    const user = c.survey_submission_id === null ? null : personOf.get(c.survey_submission_id);
    if (user) newest.delete(user);
  }

  const picked = await pickedBodyConfidence([...newest.values()].map((s) => s.id));
  const fits = [...newest.values()].filter((s) => picked.has(s.id));
  if (!fits.length) return run;

  const users = fits.map((s) => s.user_id!);
  const [yes, readers, purchases] = await Promise.all([
    stillYes(users),
    readersOf(users),
    readAll<{ id: number; customer_email: string | null }>(
      "/rest/v1/guide_purchase?guide=eq.body_confidence&status=in.(paid,refunded)&select=id,customer_email"
    ),
  ]);
  const buyers = new Set(purchases.map((p) => p.customer_email?.trim().toLowerCase()));
  const site = getEmailSiteUrl();

  for (const s of fits) {
    if (run.sent + run.failed >= ONE_OFF_PER_RUN) break;
    if (ctx.outOfTime()) {
      run.stoppedEarly = true;
      break;
    }
    const email = s.app_user?.email?.trim().toLowerCase();
    if (!email || s.app_user?.processing_restricted_at || buyers.has(email)) continue;
    if (!yes.has(s.user_id!)) continue;
    const reader = readers.get(s.user_id!);
    if (reader && !readerTakesIt(reader, ctx.nowMs)) continue;
    if (!(await mayEmail(email))) continue;
    const links = readerLinks(email, def.stage);
    if (!links) return run;

    const built = bodyConfidenceEmail({
      siteUrl: site,
      firstName: s.app_user?.first_name ?? null,
      // The topics page is a newsletter reader's; anyone else gets the plain unsubscribe page.
      prefsUrl: reader ? links.prefsUrl : null,
      unsubscribeUrl: reader ? links.unsubscribeUrl : links.oneClick,
      guideUrl: newsletterLink(`${site}${GUIDE_LANDING_PATH}`, def.stage, MAIN_LINK),
      testedAt: s.marketing_opt_in_at,
      timeZone: await zoneOf(s.id),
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
    if (outcome === "sent") run.sent++;
    else if (outcome === "failed") run.failed++;
  }
  return run;
}
