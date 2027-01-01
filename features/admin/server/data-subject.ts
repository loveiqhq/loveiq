/**
 * F-01: GDPR DSAR (Data Subject Access Request) implementation.
 *
 * Handles `export` and `delete` for a normalized email across the high-PII
 * tables. Payment rows are intentionally NOT deleted — they're retained for
 * accounting/tax obligations and the audit-log entry records this fact under
 * `notes`. A separate "wipe payments" workflow can be added later if/when
 * the company adopts a payment-data retention policy.
 *
 * Tables walked:
 *   - waitlist_user            (by email)
 *   - invite_event             (by referrer or recipient email)
 *   - email_suppression        (by email)
 *   - booking_event            (by invitee email + by submission id) [Audit H2]
 *   - guide_purchase           (by the buyer's email: exported; the row stays with its payment,
 *     its address and attribution erased, as pay to start's)
 *   - app_user                 (by email; the identity root)
 *     - survey_submission      (via user_id)
 *       - survey_submission_answer + history + options
 *       - survey_behavior_event (by submission session_id) [Audit M3]
 *       - survey_sheet_event (by submission session_id; from 17 Dec 2026)
 *       - scoring_result
 *       - analytics_event (with the paygate exit pages' "Something else" sentences, in
 *         metadata.answer_text, since 28.10; kept until erased here: purge-old-data would
 *         trim it at 180 days, but that purge is postponed and off)
 *       - report_section_feedback
 *       - email_message_event (exported; erased by its ON DELETE CASCADE from survey_submission)
 *       - reader_return (the days they came back; exported, erased by its ON DELETE CASCADE)
 *       - unlock_feedback (the answer to "why didn't you unlock?" and the reader's own words)
 *       - newsletter_subscriber (the newsletter: progress, choices, why they left in their own
 *         words) + newsletter_preference_event (each change on the email preferences page)
 *       - personal_report
 *         - personal_report_section
 *         - report_access_token
 *         - report_access_email
 *         - report_share (+ report_share_view via cascade)
 *         - report_price_quote
 *           - report_price_quote_arm_history (erased by its ON DELETE CASCADE from the quote)
 *   - Mira, the AI coach (features/mira): mira_user (by email; the account, every column: its
 *     settings too, such as the reply language and the appearance of 21 Nov 2026), its mira_chat +
 *     mira_message, mira_body_check, mira_check (the self-checks), mira_nudge and mira_event rows (by user_id;
 *     never a browser's rows from before it signed in, which on a shared browser can be someone
 *     else's, GDPR Art. 15(4): the export's note says so, nor a chat kept without an account
 *     (mira_chat with an anon_id, from 24 Nov 2026); the chat carried in at sign-in is the
 *     account's own mira_chat and mira_message), and a pending
 *     mira_sign_in_code (by email). Challenges & goals (22 Nov 2026): its mira_goal and
 *     mira_goal_log rows (by user_id), which go with the account (ON DELETE CASCADE). Voice
 *     sessions (mira_voice_session, by user_id; their words are mira_message rows) from 22 Nov
 *     2026. Also its daily journal, mira_journal_entry (by user_id). Erased with Mira's own account
 *     deletion (store.ts
 *     deleteAccount): the person's words go from the KPI log, whose counts stay unlinked, and
 *     the login goes too unless it is also an admin or Jarvis login.
 *     - mira_review (by user_id, from 2026-11-22): their rating and any words with the consent
 *       to show them; erased with the account (ON DELETE CASCADE), off Mira's pages at once.
 *     Sign-in & security (22 Nov 2026): the account's mira_passkey (ids, labels, public keys,
 *     never anything secret), mira_session (its devices: label, approximate city, times) and a
 *     pending mira_email_change (the new address and when; never the code's hash), by user_id,
 *     all erased by the account's deletion (ON DELETE CASCADE); and a change another account
 *     started to this address (by new_email), exported without that account and erased here.
 *     Weekly sessions (21 Nov 2026): mira_session_slot (by user_id) and its
 *     mira_session_reminder rows (through the slot); erased by the same deletion (ON DELETE
 *     CASCADE from mira_user, then from the slot).
 *
 *   - The Libido Blueprint (features/libido-blueprint, DPIA §8): libido_blueprint_contact (by
 *     email, one details row per survey), and through its response_id each survey's
 *     libido_blueprint_response (answers, scores, AI paragraphs), libido_blueprint_request and
 *     libido_blueprint_payment rows, its report's libido_blueprint_step rows (by an id made
 *     from the report's own, reportStepsId) and its emails' email_journey_send rows (by sendTarget).
 *     Erasure empties the survey row (answers, scores, AI paragraphs, the link's hash, the retake
 *     link) and deletes the requests, steps, emails' rows and details, the details last, as they are
 *     how a run finds the rest. The payments stay for accounting, like `payment`, pointing at a row
 *     with nothing personal left in it.
 *
 * Skipped (intentional, see above):
 *   - payment, payment_item, payment_webhook_event
 *   - survey_partial_save (no direct email link; auto-purged by F-02)
 *   - cron_run, data_subject_request_log (audit trails)
 */

import { createHash } from "crypto";
import { fetchAllRows, supabaseFetch } from "@features/admin/server/supabase";
import {
  reportPathAgain,
  reportStepsId,
  sendTarget,
} from "@features/libido-blueprint/server/store";
import { deleteAccount } from "@features/mira/server/store";
import logger from "@shared/observability/logger";

export type DsrAction = "export" | "delete";

export interface DsrResult {
  ok: boolean;
  rowsAffected: Record<string, number>;
  exportData?: Record<string, unknown[]>;
  warnings: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!EMAIL_RE.test(trimmed) || trimmed.length > 320) return null;
  return trimmed;
}

export function emailHash(normalized: string): string {
  return createHash("sha256").update(normalized).digest("hex");
}

/** Fetch JSON from a Supabase REST URL; return [] on failure (logged). */
async function fetchRows<T>(path: string, ctx: string): Promise<T[]> {
  try {
    const res = await supabaseFetch(path);
    if (!res.ok) {
      logger.warn({ status: res.status, ctx }, "DSR fetch non-ok");
      return [];
    }
    return (await res.json()) as T[];
  } catch (err) {
    logger.warn({ err, ctx }, "DSR fetch threw");
    return [];
  }
}

/**
 * DELETE by filter; return number of rows deleted. Uses count=exact in the
 * Content-Range header instead of streaming the deleted rows back, so a
 * user with many years of analytics_event rows doesn't OOM the function.
 *
 * P-08: on failure (non-ok status or thrown error) we flip `result.ok = false`
 * and append a warning so the audit log records "partial" instead of "success".
 * Previously a 500 mid-cascade returned 0 rows and lied about success.
 */
async function deleteWhere(path: string, ctx: string, result?: DsrResult): Promise<number> {
  try {
    const res = await supabaseFetch(path, {
      method: "DELETE",
      headers: { Prefer: "return=minimal,count=exact" },
    });
    if (!res.ok) {
      logger.warn({ status: res.status, ctx }, "DSR delete non-ok");
      if (result) {
        result.ok = false;
        result.warnings.push(`${ctx}: HTTP ${res.status}`);
      }
      return 0;
    }
    const range = res.headers.get("content-range") ?? "";
    const totalStr = range.split("/")[1];
    const deleted = totalStr && totalStr !== "*" ? parseInt(totalStr, 10) : 0;
    return Number.isFinite(deleted) ? deleted : 0;
  } catch (err) {
    logger.warn({ err, ctx }, "DSR delete threw");
    if (result) {
      result.ok = false;
      result.warnings.push(`${ctx}: threw`);
    }
    return 0;
  }
}

/** Format `in.(...)` filter, returning null if list empty (caller skips call). */
function inFilter(ids: number[]): string | null {
  if (ids.length === 0) return null;
  return `in.(${ids.join(",")})`;
}

/**
 * Pay to start (features/pay-to-start): an entitlement row holds the email Stripe collected
 * for a payment made before the survey, and the visit's attribution. The row stays, with
 * the payment it records (accounting retention, like `payment`); those two are erased.
 * Its bearer token is never exported: it opens the survey and report it was bought for.
 */
const PREPAID_EXPORT_COLUMNS =
  "id,offer,plan,status,amount_cents,list_price_cents,currency,customer_email,utm_tracker," +
  "landing_variant,stripe_session_id,stripe_payment_intent_id,payment_id," +
  "consumed_submission_id,created_at,paid_at,consumed_at";

/**
 * An entitlement found through a survey, not through the person's own address: the payer
 * may be someone else (a gift), so their address and their visit's attribution are theirs,
 * neither exported to nor erased for the survey's taker. The by-address pass covers a
 * payer who is the same person.
 */
const PREPAID_BY_SUBMISSION_COLUMNS =
  "id,offer,plan,status,amount_cents,list_price_cents,currency,landing_variant," +
  "payment_id,consumed_submission_id,created_at,paid_at,consumed_at";

/**
 * The guides' purchases (features/guide-purchase), by the buyer's address. Without the token: it
 * opens the guide.
 */
const GUIDE_EXPORT_COLUMNS =
  "id,guide,status,amount_cents,list_price_cents,currency,customer_email,utm_tracker," +
  "stripe_session_id,stripe_payment_intent_id,created_at,paid_at";

/** For pay to start's rows and the guides': both hold the payer's address and attribution. */
async function pseudonymizePurchase(path: string, ctx: string, result: DsrResult): Promise<number> {
  return patchWhere(path, { customer_email: null, utm_tracker: null }, ctx, result);
}

/** PATCH by filter; the number of rows changed. A failure marks the run partial, as deleteWhere does. */
async function patchWhere(
  path: string,
  body: Record<string, unknown>,
  ctx: string,
  result: DsrResult
): Promise<number> {
  try {
    const res = await supabaseFetch(path, {
      method: "PATCH",
      headers: { Prefer: "return=minimal,count=exact" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      logger.warn({ status: res.status, ctx }, "DSR patch non-ok");
      result.ok = false;
      result.warnings.push(`${ctx}: HTTP ${res.status}`);
      return 0;
    }
    const total = (res.headers.get("content-range") ?? "").split("/")[1];
    const count = total && total !== "*" ? parseInt(total, 10) : 0;
    return Number.isFinite(count) ? count : 0;
  } catch (err) {
    logger.warn({ err, ctx }, "DSR patch threw");
    result.ok = false;
    result.warnings.push(`${ctx}: threw`);
    return 0;
  }
}

interface AppUserRow {
  id: number;
  email: string | null;
}

interface SubmissionRow {
  id: number;
  session_id: string | null;
}

interface PersonalReportRow {
  id: number;
}

/** The person's Mira accounts (mira_user, by email), or null when they could not be read. */
async function miraAccounts(
  emailNorm: string,
  result: DsrResult
): Promise<Array<{ id: string; email: string }> | null> {
  try {
    const res = await supabaseFetch(
      `/rest/v1/mira_user?email=eq.${encodeURIComponent(emailNorm)}&select=*`
    );
    if (res.ok) return (await res.json()) as Array<{ id: string; email: string }>;
  } catch (err) {
    logger.warn({ err }, "DSR: Mira accounts lookup threw");
  }
  result.ok = false;
  result.warnings.push("mira_user: could not be read; run the request again");
  return null;
}

/** Mira: the account and everything it holds, every row (paged past PostgREST's cap). */
async function exportMira(emailNorm: string, result: DsrResult): Promise<void> {
  result.exportData!.mira_sign_in_code = await fetchRows(
    `/rest/v1/mira_sign_in_code?email=eq.${encodeURIComponent(emailNorm)}&select=*`,
    "mira-code"
  );
  // A change of email another account started to this address: the address and when only.
  result.exportData!.mira_email_change_to_address = await fetchRows(
    `/rest/v1/mira_email_change?new_email=eq.${encodeURIComponent(emailNorm)}&select=new_email,issued_at`,
    "mira-email-change"
  );
  const accounts = await miraAccounts(emailNorm, result);
  if (!accounts) return;
  result.exportData!.mira_user = accounts;
  result.rowsAffected.mira_user = accounts.length;
  if (accounts.length === 0) return;
  const ids = `in.(${accounts.map((a) => a.id).join(",")})`;
  const byUser: Array<[string, string]> = [
    ["mira_chat", `/rest/v1/mira_chat?user_id=${ids}&select=*&order=id.asc`],
    // Messages carry no user_id: found through their chat.
    [
      "mira_message",
      `/rest/v1/mira_message?select=*,mira_chat!inner(user_id)&mira_chat.user_id=${ids}&order=id.asc`,
    ],
    ["mira_body_check", `/rest/v1/mira_body_check?user_id=${ids}&select=*&order=id.asc`],
    ["mira_voice_session", `/rest/v1/mira_voice_session?user_id=${ids}&select=*&order=id.asc`],
    ["mira_check", `/rest/v1/mira_check?user_id=${ids}&select=*&order=id.asc`],
    ["mira_nudge", `/rest/v1/mira_nudge?user_id=${ids}&select=*&order=id.asc`],
    ["mira_event", `/rest/v1/mira_event?user_id=${ids}&select=*&order=id.asc`],
    // Challenges & goals: the goals in the person's words, and the days they ticked them.
    ["mira_goal", `/rest/v1/mira_goal?user_id=${ids}&select=*&order=id.asc`],
    ["mira_goal_log", `/rest/v1/mira_goal_log?user_id=${ids}&select=*&order=goal_id.asc,day.asc`],
    // Ratings and quotes (features/mira/reviews.ts): the rating, words, consent and status.
    ["mira_review", `/rest/v1/mira_review?user_id=${ids}&select=*&order=id.asc`],
    // Sign-in & security (22 Nov 2026): public keys and ids only, never a challenge or code hash.
    [
      "mira_passkey",
      `/rest/v1/mira_passkey?user_id=${ids}&select=id,label,public_key,transports,backed_up,counter,created_at,last_used_at&order=created_at.asc,id.asc`,
    ],
    [
      "mira_session",
      `/rest/v1/mira_session?user_id=${ids}&select=id,method,device,city,created_at,last_seen_at&order=created_at.asc,id.asc`,
    ],
    [
      "mira_email_change",
      `/rest/v1/mira_email_change?user_id=${ids}&select=new_email,issued_at,attempts&order=user_id.asc`,
    ],
    // WhatsApp (1 Jan 2027): the consent, the id WhatsApp gives them and since when; never the code.
    [
      "mira_whatsapp",
      `/rest/v1/mira_whatsapp?user_id=${ids}&select=user_id,consent_at,consent_version,wa_user,linked_at,chat_id&order=user_id.asc`,
    ],
    // The daily journal (erased with the account by its ON DELETE CASCADE).
    ["mira_journal_entry", `/rest/v1/mira_journal_entry?user_id=${ids}&select=*&order=id.asc`],
    // Weekly sessions: the slot by its account; its reminders carry no user_id, so through it.
    ["mira_session_slot", `/rest/v1/mira_session_slot?user_id=${ids}&select=*&order=id.asc`],
    [
      "mira_session_reminder",
      `/rest/v1/mira_session_reminder?select=*,mira_session_slot!inner(user_id)&mira_session_slot.user_id=${ids}&order=id.asc`,
    ],
  ];
  for (const [table, path] of byUser) {
    const rows = await fetchAllRows<unknown>(path);
    if (rows === null) {
      result.ok = false;
      result.warnings.push(`${table}: could not be read in full; run the export again`);
    }
    // eslint-disable-next-line security/detect-object-injection -- one of the names above.
    result.exportData![table] = rows ?? [];
  }
  // What a browser did before signing in (logged under its browser id only) stays out: on a
  // shared browser it can be someone else's, and a copy must not reveal others' data (GDPR
  // Art. 15(4)); the export's note says so. So do the chats Mira keeps without an account (from
  // 24 Nov 2026, mira_chat with an anon_id, never read here). The chat carried in at sign-in is
  // the account's own.
  result.warnings.push(
    "mira_event, and chats kept without an account (mira_chat with an anon_id): not included: what a browser did before signing in, which on a shared browser can be someone else's (GDPR Art. 15(4)); the chat carried into the account at sign-in is in mira_chat and mira_message"
  );
}

/**
 * Mira: each account goes through Mira's own account deletion (features/mira/server/store.ts
 * deleteAccount), which also keeps the login of staff and Jarvis members; a code still waiting
 * to be used goes too.
 */
async function deleteMira(emailNorm: string, result: DsrResult): Promise<void> {
  result.rowsAffected.mira_sign_in_code = await deleteWhere(
    `/rest/v1/mira_sign_in_code?email=eq.${encodeURIComponent(emailNorm)}`,
    "mira-code",
    result
  );
  result.rowsAffected.mira_email_change = await deleteWhere(
    `/rest/v1/mira_email_change?new_email=eq.${encodeURIComponent(emailNorm)}`,
    "mira-email-change",
    result
  );
  const accounts = await miraAccounts(emailNorm, result);
  let deleted = 0;
  for (const account of accounts ?? []) {
    try {
      await deleteAccount(account);
      deleted++;
    } catch (err) {
      logger.warn({ err }, "DSR: a Mira account was not deleted");
      result.ok = false;
      result.warnings.push("mira_user: an account was not deleted; run the deletion again");
    }
  }
  result.rowsAffected.mira_user = deleted;
}

interface LibidoSurvey {
  response_id: string;
  state_of_desire_opt_in_at: string | null;
  libido_blueprint_response?: { report_token_hash: string | null };
}

/** The Libido Blueprint surveys this address gave (one details row each), or null if unreadable. */
async function libidoSurveys(emailNorm: string, result: DsrResult): Promise<LibidoSurvey[] | null> {
  try {
    const res = await supabaseFetch(
      `/rest/v1/libido_blueprint_contact?email=eq.${encodeURIComponent(emailNorm)}` +
        "&select=response_id,state_of_desire_opt_in_at,libido_blueprint_response(report_token_hash)"
    );
    if (res.ok) {
      const surveys = (await res.json()) as LibidoSurvey[];
      // Steps are found by an id made from the report's link, so with the secret that made the link.
      const lost = surveys.filter(({ response_id: id, libido_blueprint_response: r }) => {
        return r?.report_token_hash && !reportPathAgain({ id, ...r });
      }).length;
      if (lost) {
        result.warnings.push(
          `libido_blueprint_step: UNSUBSCRIBE_SECRET has changed since ${lost} report(s) were made, so their steps can't be found (DPIA 8.7)`
        );
      }
      return surveys;
    }
  } catch (err) {
    logger.warn({ err }, "DSR: Libido Blueprint lookup threw");
  }
  result.ok = false;
  result.warnings.push("libido_blueprint_contact: could not be read; run the request again");
  return null;
}

/** The Libido Blueprint: each survey's details, answers and report, requests, payments, steps and emails. */
async function exportLibido(emailNorm: string, result: DsrResult): Promise<void> {
  const ids = (await libidoSurveys(emailNorm, result))?.map((s) => s.response_id);
  if (!ids) return;
  result.exportData!.libido_blueprint_contact = await fetchRows(
    `/rest/v1/libido_blueprint_contact?email=eq.${encodeURIComponent(emailNorm)}&select=*`,
    "libido-contact"
  );
  const inIds = `in.(${ids.join(",")})`;
  for (const [table, filter] of [
    ["libido_blueprint_response", `id=${inIds}`],
    ["libido_blueprint_request", `response_id=${inIds}`],
    ["libido_blueprint_payment", `response_id=${inIds}`],
    ["libido_blueprint_step", libidoSteps(ids)],
    ["email_journey_send", libidoSends(ids)],
  ] as const) {
    result.exportData![table] = ids.length
      ? await fetchRows(`/rest/v1/${table}?${filter}&select=*`, table)
      : [];
  }
}

/** What our own count keeps of these surveys' reports: opened, paywall and prices reached. */
const libidoSteps = (ids: string[]) => `visitor_id=in.(${ids.map(reportStepsId).join(",")})`;
/** Which of its emails went out about these surveys. */
const libidoSends = (ids: string[]) =>
  `target=in.(${ids.flatMap((id) => [sendTarget(id), sendTarget(id, "payer")]).join(",")})`;

/**
 * The Libido Blueprint, erased: each survey row emptied (its payments stay for accounting and
 * point at it), then its requests, its report's steps, the record of its emails and its details. The
 * details go last: they are how a run finds the rest, so a run that stops early can be run again.
 */
async function deleteLibido(emailNorm: string, result: DsrResult): Promise<void> {
  const surveys = await libidoSurveys(emailNorm, result);
  if (!surveys?.length) return;
  // PostHog has the survey and the report under this address, tapped answers included. Its
  // copies of these tables are made anew each time, unless someone sets one to add new rows only.
  result.warnings.push(
    "PostHog: delete this address's person by hand, if there is one, with the events and recordings. Its copies of these tables follow by themselves only if they are set to full refresh: an incremental one keeps the answers"
  );
  // Each tick posted the address to Slack (Mark, 21 Dec 2026), which this delete can't reach.
  const ticks = surveys.filter((s) => s.state_of_desire_opt_in_at).length;
  if (ticks) {
    result.warnings.push(
      `Slack's survey channel: delete the "State of Desire ticked" line with this address (${ticks}) by hand`
    );
  }
  const ids = surveys.map((s) => s.response_id);
  const inIds = `in.(${ids.join(",")})`;
  // A therapist request, taken back or not, put the name and address in #expert-talks (Mark, 23 Dec
  // 2026). Read before the requests go: they are what tells which surveys asked.
  const short = (ids: string[]) => ids.map((id) => id.slice(0, 8)).join(", ");
  try {
    const res = await supabaseFetch(
      `/rest/v1/libido_blueprint_request?response_id=${inIds}&kind=eq.therapist&select=response_id`
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const asked = ((await res.json()) as { response_id: string }[]).map((r) => r.response_id);
    if (asked.length) {
      result.warnings.push(
        `#expert-talks: delete the therapist request of Libido Blueprint survey ${short(asked)} by hand`
      );
    }
  } catch (err) {
    logger.warn({ err }, "DSR: Libido Blueprint therapist request lookup failed");
    result.warnings.push(
      `#expert-talks: couldn't check for a post; search the channel for Libido Blueprint survey ${short(ids)}`
    );
  }
  const before = result.ok;
  result.ok = true;
  result.rowsAffected.libido_blueprint_response_emptied = await patchWhere(
    `/rest/v1/libido_blueprint_response?id=${inIds}`,
    {
      answers: {},
      result: {},
      ai: null,
      report_token_hash: null,
      previous_response_id: null,
      utm_source: null,
      utm_medium: null,
      utm_campaign: null,
    },
    "libido-response",
    result
  );
  for (const [table, filter] of [
    ["libido_blueprint_request", `response_id=${inIds}`],
    ["libido_blueprint_step", libidoSteps(ids)],
    ["email_journey_send", libidoSends(ids)],
    ["libido_blueprint_contact", `response_id=${inIds}`],
  ] as const) {
    if (!result.ok) break;
    result.rowsAffected[table] = await deleteWhere(`/rest/v1/${table}?${filter}`, table, result);
  }
  result.ok = before && result.ok;
}

export async function exportDataSubject(emailNorm: string): Promise<DsrResult> {
  const result: DsrResult = { ok: true, rowsAffected: {}, exportData: {}, warnings: [] };
  const enc = encodeURIComponent;

  const waitlist = await fetchRows<unknown>(
    `/rest/v1/waitlist_user?email=eq.${enc(emailNorm)}&select=*`,
    "wl"
  );
  result.exportData!.waitlist_user = waitlist;
  result.rowsAffected.waitlist_user = waitlist.length;

  const suppression = await fetchRows<unknown>(
    `/rest/v1/email_suppression?email=eq.${enc(emailNorm)}&select=*`,
    "supp"
  );
  result.exportData!.email_suppression = suppression;
  result.rowsAffected.email_suppression = suppression.length;

  const invites = await fetchRows<unknown>(
    `/rest/v1/invite_event?or=(referrer_email.eq.${enc(emailNorm)},recipient_email.eq.${enc(emailNorm)})&select=*`,
    "inv"
  );
  result.exportData!.invite_event = invites;
  result.rowsAffected.invite_event = invites.length;

  const bookings = await fetchRows<unknown>(
    `/rest/v1/booking_event?email=eq.${enc(emailNorm)}&select=*`,
    "booking"
  );
  result.exportData!.booking_event = bookings;
  result.rowsAffected.booking_event = bookings.length;

  const prepaid = await fetchRows<unknown>(
    `/rest/v1/prepaid_report_access?customer_email=eq.${enc(emailNorm)}&select=${PREPAID_EXPORT_COLUMNS}`,
    "prepaid"
  );
  result.exportData!.prepaid_report_access = prepaid;
  result.rowsAffected.prepaid_report_access = prepaid.length;

  const guides = await fetchRows<unknown>(
    `/rest/v1/guide_purchase?customer_email=eq.${enc(emailNorm)}&select=${GUIDE_EXPORT_COLUMNS}`,
    "guide"
  );
  result.exportData!.guide_purchase = guides;
  result.rowsAffected.guide_purchase = guides.length;

  await exportMira(emailNorm, result);
  await exportLibido(emailNorm, result);

  const users = await fetchRows<AppUserRow>(
    `/rest/v1/app_user?email=eq.${enc(emailNorm)}&select=*`,
    "user"
  );
  result.exportData!.app_user = users;
  result.rowsAffected.app_user = users.length;

  if (users.length === 0) return result;
  const userIds = users.map((u) => u.id);
  const userIdsFilter = inFilter(userIds)!;

  const submissions = await fetchRows<SubmissionRow>(
    `/rest/v1/survey_submission?user_id=${userIdsFilter}&select=*`,
    "sub"
  );
  result.exportData!.survey_submission = submissions;
  result.rowsAffected.survey_submission = submissions.length;

  if (submissions.length === 0) return result;
  const subIds = submissions.map((s) => s.id);
  const subFilter = inFilter(subIds)!;

  const exportSessionIds = submissions
    .map((s) => s.session_id)
    .filter((s): s is string => typeof s === "string" && s.length > 0);
  if (exportSessionIds.length > 0) {
    result.exportData!.survey_behavior_event = await fetchRows(
      `/rest/v1/survey_behavior_event?session_id=in.(${exportSessionIds.join(",")})&select=*`,
      "sbe"
    );
    result.exportData!.survey_sheet_event = await fetchRows(
      `/rest/v1/survey_sheet_event?session_id=in.(${exportSessionIds.join(",")})&select=*`,
      "sse"
    );
  }
  // Mirror the delete path's by-submission booking_event coverage so Art. 15
  // export discloses bookings linked to a submission even if booked under a
  // different invitee email than the account email. [Audit H2 export symmetry]
  result.exportData!.booking_event_by_submission = await fetchRows(
    `/rest/v1/booking_event?survey_submission_id=${subFilter}&select=*`,
    "be-sub"
  );
  // An entitlement this person's survey claimed, though Stripe took another address.
  result.exportData!.prepaid_report_access_by_submission = await fetchRows(
    `/rest/v1/prepaid_report_access?consumed_submission_id=${subFilter}&select=${PREPAID_BY_SUBMISSION_COLUMNS}`,
    "prepaid-sub"
  );

  result.exportData!.survey_submission_answer = await fetchRows(
    `/rest/v1/survey_submission_answer?survey_submission_id=${subFilter}&select=*`,
    "ans"
  );
  result.exportData!.scoring_result = await fetchRows(
    `/rest/v1/scoring_result?survey_submission_id=${subFilter}&select=*`,
    "sr"
  );
  result.exportData!.analytics_event = await fetchRows(
    `/rest/v1/analytics_event?survey_submission_id=${subFilter}&select=*`,
    "ae"
  );
  // report_section_feedback carries the user's 👍/👎 plus free-text
  // `comment`/`issue` — user-authored content that an Art. 15 access request
  // must return in full.
  result.exportData!.report_section_feedback = await fetchRows(
    // eslint-disable-next-line no-secrets/no-secrets -- REST path, not a secret
    `/rest/v1/report_section_feedback?survey_submission_id=${subFilter}&select=*`,
    "rsf"
  );
  // Each nurture email's delivery, opens and clicks, kept per reader: theirs to see.
  result.exportData!.email_message_event = await fetchRows(
    `/rest/v1/email_message_event?survey_submission_id=${subFilter}&select=*`,
    "eme"
  );
  // Each day they came back after their first visit, and what brought them.
  result.exportData!.reader_return = await fetchRows(
    `/rest/v1/reader_return?survey_submission_id=${subFilter}&select=*`,
    "rr"
  );
  // The unlock-feedback email, its answer and the reader's own words on the follow-up.
  result.exportData!.unlock_feedback = await fetchRows(
    // eslint-disable-next-line no-secrets/no-secrets -- REST path, not a secret
    `/rest/v1/unlock_feedback?survey_submission_id=${subFilter}&select=*`,
    "uf"
  );
  // The newsletter: their enrolment, where they are in the series, their choices and, if they
  // left, why in their own words; and every change they made on the email preferences page.
  const newsletterRows = await fetchRows<{ id: number }>(
    `/rest/v1/newsletter_subscriber?survey_submission_id=${subFilter}&select=*`,
    "nls"
  );
  result.exportData!.newsletter_subscriber = newsletterRows;
  result.exportData!.newsletter_preference_event = newsletterRows.length
    ? await fetchRows(
        `/rest/v1/newsletter_preference_event?subscriber_id=in.(${newsletterRows.map((r) => r.id).join(",")})&select=*`,
        "nle"
      )
    : [];
  // report_access_token is keyed by survey_submission_id (NOT personal_report_id
  // — that column does not exist on this table), so it is fetched here with the
  // submission filter, independent of whether a personal_report row exists yet.
  result.exportData!.report_access_token = await fetchRows(
    `/rest/v1/report_access_token?survey_submission_id=${subFilter}&select=*`,
    "rat"
  );

  const reports = await fetchRows<PersonalReportRow>(
    `/rest/v1/personal_report?survey_submission_id=${subFilter}&select=*`,
    "pr"
  );
  result.exportData!.personal_report = reports;
  result.rowsAffected.personal_report = reports.length;

  if (reports.length === 0) {
    result.warnings.push("payment data retained (accounting retention)");
    return result;
  }
  const reportIds = reports.map((r) => r.id);
  const reportFilter = inFilter(reportIds)!;

  result.exportData!.report_share = await fetchRows(
    `/rest/v1/report_share?personal_report_id=${reportFilter}&select=*`,
    "rs"
  );
  result.warnings.push("payment data retained (accounting retention)");
  return result;
}

/**
 * #expert-talks (Survey 2.0's free expert talk, features/survey/server/expertTalkPost.ts): a Yes
 * on 17004 with a number was posted to a Slack channel this delete can't reach, and privacy policy
 * §9 promises that post goes too. So the delete names each survey whose post to remove by hand,
 * read before the answers go: afterwards nothing links the email to the post's #id.
 */
async function warnOfExpertTalkPosts(
  subIds: number[],
  subFilter: string,
  result: DsrResult
): Promise<void> {
  const ids = (list: number[]) => list.map((id) => `#${id}`).join(", ");
  try {
    const res = await supabaseFetch(
      `/rest/v1/survey_submission_answer?survey_submission_id=${subFilter}` +
        `&answer_text=not.is.null&answer_text=neq.` +
        `&select=survey_submission_id,survey_question!inner(frontend_qid)` +
        `&survey_question.frontend_qid=eq.17004`
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = (await res.json()) as Array<{ survey_submission_id: number }>;
    const posted = [...new Set(rows.map((r) => r.survey_submission_id))];
    if (posted.length > 0) {
      result.warnings.push(
        `#expert-talks: delete the post for survey submission ${ids(posted)} by hand`
      );
    }
  } catch (err) {
    logger.warn({ err }, "DSR: expert-talk lookup failed");
    result.warnings.push(
      `#expert-talks: couldn't check for a post; search the channel for survey submission ${ids(subIds)}`
    );
  }
}

export async function deleteDataSubject(emailNorm: string): Promise<DsrResult> {
  const result: DsrResult = { ok: true, rowsAffected: {}, warnings: [] };
  const enc = encodeURIComponent;

  // Tier 1: directly email-keyed rows. Safe to delete unconditionally
  // regardless of whether the cascade later succeeds or is blocked by a
  // payment FK. Bug fix: previously waitlist was only deleted when no
  // app_user existed AND no payment block fired — leaving orphan waitlist
  // rows for paying customers requesting deletion.
  result.rowsAffected.invite_event = await deleteWhere(
    `/rest/v1/invite_event?or=(referrer_email.eq.${enc(emailNorm)},recipient_email.eq.${enc(emailNorm)})`,
    "inv",
    result
  );
  result.rowsAffected.email_suppression = await deleteWhere(
    `/rest/v1/email_suppression?email=eq.${enc(emailNorm)}`,
    "supp",
    result
  );
  result.rowsAffected.waitlist_user = await deleteWhere(
    `/rest/v1/waitlist_user?email=eq.${enc(emailNorm)}`,
    "wl",
    result
  );
  // booking_event stores the Calendly invitee email (plain column) + name/email
  // inside the `raw` jsonb. Its survey_submission_id/personal_report_id FKs are
  // ON DELETE SET NULL, so the cascade below would orphan — not erase — this PII.
  // Delete by invitee email here (Tier 1); also deleted by submission id in the
  // cascade below to catch rows booked under a different address. [Audit H2]
  result.rowsAffected.booking_event = await deleteWhere(
    `/rest/v1/booking_event?email=eq.${enc(emailNorm)}`,
    "booking",
    result
  );
  result.rowsAffected.prepaid_report_access_pseudonymized = await pseudonymizePurchase(
    `/rest/v1/prepaid_report_access?customer_email=eq.${enc(emailNorm)}`,
    "prepaid",
    result
  );
  result.rowsAffected.guide_purchase_pseudonymized = await pseudonymizePurchase(
    `/rest/v1/guide_purchase?customer_email=eq.${enc(emailNorm)}`,
    "guide",
    result
  );
  await deleteMira(emailNorm, result);
  await deleteLibido(emailNorm, result);

  // Tier 2: app_user-rooted cascade.
  const users = await fetchRows<AppUserRow>(
    `/rest/v1/app_user?email=eq.${enc(emailNorm)}&select=id`,
    "user-lookup"
  );

  if (users.length === 0) {
    result.warnings.push("payment data retained (accounting retention)");
    return result;
  }

  const userIds = users.map((u) => u.id);
  const userIdsFilter = inFilter(userIds)!;
  result.rowsAffected.app_user_matched = users.length;

  // P-02: payments are retained for accounting/tax (§147 AO, §257 HGB). The
  // payment.user_id column is NOT NULL, so the app_user row itself cannot be
  // hard-deleted while any payment references it. Instead we PSEUDONYMIZE
  // app_user (strip email, first_name, utm_tracker, auth_user_id) so the row
  // is no longer linkable to the natural person. The rest of the cascade
  // (personal_report, survey_submission, scoring, etc.) deletes as normal —
  // and the payment.personal_report_id FK now uses ON DELETE SET NULL
  // (migration 20260527120000) so the personal_report deletion no longer
  // throws an FK violation.
  const payments = await fetchRows<{ id: number }>(
    `/rest/v1/payment?user_id=${userIdsFilter}&select=id&limit=1`,
    "pay-check"
  );
  const hasPayments = payments.length > 0;

  // No payments path falls through to delete app_user; payments path
  // pseudonymizes it below.
  const submissions = await fetchRows<SubmissionRow>(
    `/rest/v1/survey_submission?user_id=${userIdsFilter}&select=id,session_id`,
    "sub-lookup"
  );
  const subIds = submissions.map((s) => s.id);
  const sessionIds = submissions
    .map((s) => s.session_id)
    .filter((s): s is string => typeof s === "string" && s.length > 0);

  if (subIds.length > 0) {
    const subFilter = inFilter(subIds)!;

    // survey_behavior_event has NO email/app_user FK and NO cascade from
    // survey_submission — it is keyed only by session_id and stores client_ip +
    // per-question telemetry. Erase it explicitly by the submissions' session_ids
    // or it survives erasure indefinitely (GDPR Art. 17). [Audit M3]
    if (sessionIds.length > 0) {
      result.rowsAffected.survey_behavior_event = await deleteWhere(
        `/rest/v1/survey_behavior_event?session_id=in.(${sessionIds.join(",")})`,
        "sbe",
        result
      );
      // The survey's sheets (survey_sheet_event, 17 Dec 2026): the same session key, the same erasure.
      result.rowsAffected.survey_sheet_event = await deleteWhere(
        `/rest/v1/survey_sheet_event?session_id=in.(${sessionIds.join(",")})`,
        "sse",
        result
      );
    }
    // booking_event.survey_submission_id is ON DELETE SET NULL — deleting the
    // submission would orphan the invitee PII in `raw` rather than remove it.
    // Delete by submission id here (complements the Tier-1 by-email delete). [Audit H2]
    result.rowsAffected.booking_event_by_submission = await deleteWhere(
      `/rest/v1/booking_event?survey_submission_id=${subFilter}`,
      "be-sub",
      result
    );
    // No by-submission pass for pay-to-start entitlements: what such a row holds about a
    // person (the address Stripe took, the visit's attribution) is the payer's, erased by
    // the by-address pass above when the payer asks. The survey's link to it goes with the
    // submission (consumed_submission_id is ON DELETE SET NULL).

    // Personal report sub-cascade (must precede survey_submission delete).
    const reports = await fetchRows<PersonalReportRow>(
      `/rest/v1/personal_report?survey_submission_id=${subFilter}&select=id`,
      "pr-lookup"
    );
    const reportIds = reports.map((r) => r.id);

    if (reportIds.length > 0) {
      const reportFilter = inFilter(reportIds)!;
      result.rowsAffected.report_access_email = await deleteWhere(
        `/rest/v1/report_access_email?personal_report_id=${reportFilter}`,
        "rae",
        result
      );
      result.rowsAffected.report_share = await deleteWhere(
        `/rest/v1/report_share?personal_report_id=${reportFilter}`,
        "rs",
        result
      );
      result.rowsAffected.personal_report_section = await deleteWhere(
        `/rest/v1/personal_report_section?personal_report_id=${reportFilter}`,
        "prs",
        result
      );
      result.rowsAffected.report_price_quote = await deleteWhere(
        `/rest/v1/report_price_quote?personal_report_id=${reportFilter}`,
        "rpq",
        result
      );
      result.rowsAffected.personal_report = await deleteWhere(
        `/rest/v1/personal_report?id=${reportFilter}`,
        "pr",
        result
      );
    }

    // Before the answers go: they are what tells a survey that asked for an expert talk.
    await warnOfExpertTalkPosts(subIds, subFilter, result);

    // Survey-submission sub-cascade.
    const answerIds = (
      await fetchRows<{ id: number }>(
        `/rest/v1/survey_submission_answer?survey_submission_id=${subFilter}&select=id`,
        "ans-lookup"
      )
    ).map((a) => a.id);
    const ansFilter = inFilter(answerIds);
    if (ansFilter) {
      await deleteWhere(
        `/rest/v1/survey_submission_answer_options?survey_submission_answer_id=${ansFilter}`,
        "ans-opts",
        result
      );
      await deleteWhere(
        `/rest/v1/survey_submission_answer_history?survey_submission_answer_id=${ansFilter}`,
        "ans-hist",
        result
      );
    }

    result.rowsAffected.survey_submission_answer = await deleteWhere(
      `/rest/v1/survey_submission_answer?survey_submission_id=${subFilter}`,
      "ans",
      result
    );
    result.rowsAffected.scoring_result = await deleteWhere(
      `/rest/v1/scoring_result?survey_submission_id=${subFilter}`,
      "sr",
      result
    );
    result.rowsAffected.analytics_event = await deleteWhere(
      `/rest/v1/analytics_event?survey_submission_id=${subFilter}`,
      "ae",
      result
    );
    // report_section_feedback (👍/👎 + free-text comment/issue). Its
    // survey_submission_id FK is ON DELETE CASCADE, so the survey_submission
    // delete below would clear these implicitly — but we delete + count them
    // explicitly so the audit log records the erasure rather than relying on
    // silent cascade ordering.
    result.rowsAffected.report_section_feedback = await deleteWhere(
      // eslint-disable-next-line no-secrets/no-secrets -- REST path, not a secret
      `/rest/v1/report_section_feedback?survey_submission_id=${subFilter}`,
      "rsf",
      result
    );
    // unlock_feedback holds the reader's own words. Its cascade from survey_submission would
    // clear it too; deleted and counted here for the same reason as the feedback above.
    result.rowsAffected.unlock_feedback = await deleteWhere(
      // eslint-disable-next-line no-secrets/no-secrets -- REST path, not a secret
      `/rest/v1/unlock_feedback?survey_submission_id=${subFilter}`,
      "uf",
      result
    );
    // The newsletter row holds the reader's own words when they left. Its cascade from
    // survey_submission would clear it (and its log through subscriber_id); deleted and counted
    // here for the same reason as unlock_feedback above.
    const newsletterIds = (
      await fetchRows<{ id: number }>(
        `/rest/v1/newsletter_subscriber?survey_submission_id=${subFilter}&select=id`,
        "nls"
      )
    ).map((r) => r.id);
    if (newsletterIds.length) {
      result.rowsAffected.newsletter_preference_event = await deleteWhere(
        `/rest/v1/newsletter_preference_event?subscriber_id=in.(${newsletterIds.join(",")})`,
        "nle",
        result
      );
    }
    result.rowsAffected.newsletter_subscriber = await deleteWhere(
      `/rest/v1/newsletter_subscriber?survey_submission_id=${subFilter}`,
      "nls",
      result
    );
    // report_access_token is keyed by survey_submission_id and its FK to
    // survey_submission is ON DELETE CASCADE (set by 20260527120200), so the
    // survey_submission delete below would clear it anyway — but we delete it
    // explicitly here (by the correct column) so the audit log records the
    // tokens and the order never relies on cascade timing.
    result.rowsAffected.report_access_token = await deleteWhere(
      `/rest/v1/report_access_token?survey_submission_id=${subFilter}`,
      "rat",
      result
    );
    result.rowsAffected.survey_submission = await deleteWhere(
      `/rest/v1/survey_submission?id=${subFilter}`,
      "sub",
      result
    );
  }

  if (hasPayments) {
    // Pseudonymize the app_user row. The PK survives (so payment.user_id
    // stays referentially intact), but email/first_name/utm_tracker/
    // auth_user_id are nulled — the row no longer identifies a natural
    // person, satisfying GDPR Art. 17 § 1 read with § 3 (retention for legal
    // obligations is a § 3(b) exception, but the residual data must be
    // minimized). The hash of the original email goes into the audit log
    // via the caller, so a future regulator inquiry can re-link if needed
    // (e.g. proof of erasure).
    try {
      const patch = await supabaseFetch(`/rest/v1/app_user?id=${userIdsFilter}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          email: null,
          first_name: null,
          utm_tracker: null,
          auth_user_id: null,
        }),
      });
      if (patch.ok) {
        result.rowsAffected.app_user_pseudonymized = users.length;
      } else {
        result.ok = false;
        result.warnings.push(`app_user pseudonymize non-ok: ${patch.status}`);
      }
    } catch (err) {
      result.ok = false;
      logger.warn({ err }, "DSR app_user pseudonymize threw");
      result.warnings.push("app_user pseudonymize threw");
    }
    result.warnings.push(
      "payment data retained (accounting retention); app_user pseudonymized in place"
    );
    return result;
  }

  result.rowsAffected.app_user = await deleteWhere(
    `/rest/v1/app_user?id=${userIdsFilter}`,
    "user",
    result
  );
  // waitlist_user is already deleted as a Tier-1 email-keyed row above.

  result.warnings.push("payment data retained (accounting retention)");
  return result;
}

export async function recordDsrAuditLog({
  emailNorm,
  action,
  adminEmail,
  ip,
  rowsAffected,
  notes,
}: {
  emailNorm: string;
  action: DsrAction;
  adminEmail: string;
  ip: string | null;
  rowsAffected: Record<string, number>;
  notes: string;
}): Promise<void> {
  try {
    await supabaseFetch("/rest/v1/data_subject_request_log", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        email_normalized: emailNorm,
        email_sha256: emailHash(emailNorm),
        action,
        admin_email: adminEmail,
        ip,
        rows_affected: rowsAffected,
        notes,
      }),
    });
  } catch (err) {
    // The DSR work already happened; failing to log is bad but not catastrophic.
    // Surface to ops Slack via the logger.error → Slack mirror.
    logger.error({ err, action }, "DSR audit log write failed");
  }
}
