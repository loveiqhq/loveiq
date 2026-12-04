/**
 * The email preferences page's server side (Mark's opt-out flow, page "Newsletter Issues":
 * Unsubscribe 2 "Before you go", 3 "Tell us why", 4a "Unsubscribed", 4b "Preferences saved").
 * The page is reached only through a newsletter email's footer: its signed link (the
 * unsubscribe token, UNSUBSCRIBE_SECRET) names the address and the email it came from. Every
 * change is kept in newsletter_preference_event for AP-Analytics; "Unsubscribe from everything"
 * writes the suppression list as every unsubscribe does, so no LoveIQ email reaches them again.
 */

import { createHash } from "node:crypto";
import { Resend } from "resend";
import { supabaseFetch } from "@features/admin/server/supabase";
import { addToSuppression, suppressionState } from "@shared/emails/suppression";
import { sanitizeCampaign, verifyUnsubscribeToken } from "@shared/emails/unsubscribe-token";
import logger from "@shared/observability/logger";
import { notifySlack, maskEmail, escapeSlack } from "@shared/observability/slack";
import { areFeaturesEnabled } from "@shared/flags/system-flags";
import { SERIES, STATE_OF_DESIRE_URL, isNewsletterStage, seriesEmail } from "../logic/catalog";
import { nextSend, isTimeZone, localTime, type SendHour } from "../logic/schedule";
import { DEFAULT_TIME_ZONE } from "../logic/time-zone";
import { stillYes } from "./consent";

export const TOPICS = [
  { key: "sexuality", label: "Sexuality" },
  { key: "anxiety", label: "Anxiety" },
  { key: "assessments", label: "New assessments" },
  { key: "guides", label: "Guides" },
  { key: "product", label: "Product updates" },
] as const;
export type Topic = (typeof TOPICS)[number]["key"];

export const REASONS = [
  { key: "too_many", label: "Too many emails" },
  { key: "not_relevant", label: "Not relevant to my topics" },
  { key: "not_useful", label: "Content isn’t useful to me" },
  { key: "dont_remember", label: "I don’t remember signing up" },
  { key: "other_channel", label: "I prefer another channel" },
  { key: "something_else", label: "Something else" },
] as const;
export type Reason = (typeof REASONS)[number]["key"];

export const PAUSE_DAYS = 30;

/**
 * The cookie that carries a footer link's signed token from GET /api/email-preferences/open to
 * the page and its POSTs: the token names the reader's address, and the page's address is what
 * Clarity and GA4 record, so the token never stays in it.
 */
export const PREFS_COOKIE = "nl_prefs";

export interface PreferencesState {
  frequency: "all" | "weekly";
  topics: Topic[];
  pausedUntil: string | null;
  unsubscribed: boolean;
  /** "Tuesday, 10:00 your time", or null when no email is due (paused topics, series done). */
  nextEmail: string | null;
}

interface SubscriberRow {
  id: number;
  user_id: number;
  enrolled_at: string;
  send_hour: SendHour;
  time_zone: string;
  series_step: number;
  series_sent_at: string | null;
  frequency: "all" | "weekly";
  topics: Topic[];
  paused_until: string | null;
  unsubscribed_at: string | null;
}

const SELECT =
  "id,user_id,enrolled_at,send_hour,time_zone,series_step,series_sent_at,frequency,topics,paused_until,unsubscribed_at";

/**
 * Which link a page was opened with: a short hash of its token, sent back with every change. The
 * cookie holds the last link opened in this browser, so a page left open from another reader's
 * link must not change that reader's choices (409 in the route).
 */
export function linkIdOf(token: string): string {
  return createHash("sha256").update(token).digest("base64url").slice(0, 16);
}

/** The signed link's address and email, or null for a link that is not ours or has expired. */
export function readToken(token: string): { email: string; campaign: string } | null {
  const secret = process.env.UNSUBSCRIBE_SECRET;
  if (!secret || !token) return null;
  const result = verifyUnsubscribeToken(token, secret);
  if (!result) return null;
  return { email: result.email.trim().toLowerCase(), campaign: sanitizeCampaign(result.campaign) };
}

async function getJson<T>(path: string): Promise<T> {
  const r = await supabaseFetch(path);
  if (!r.ok) throw new Error(`preferences_query_failed:${r.status}`);
  return (await r.json()) as T;
}

/** The reader's newsletter row, by the address the link names. */
export async function subscriberFor(email: string): Promise<SubscriberRow | null> {
  const users = await getJson<Array<{ id: number }>>(
    `/rest/v1/app_user?email=eq.${encodeURIComponent(email)}&select=id&limit=1`
  );
  if (!users[0]) return null;
  const rows = await getJson<SubscriberRow[]>(
    `/rest/v1/newsletter_subscriber?user_id=eq.${users[0].id}&select=${SELECT}&limit=1`
  );
  return rows[0] ?? null;
}

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * What the page shows. `suppressed`: the address is on the suppression list, which is all a mail
 * app's one-click unsubscribe leaves. `open`: whether an email's switch is on. An email that is
 * switched off, or has nowhere to send the reader yet, holds them there, so no date is promised.
 */
export function stateOf(
  sub: SubscriberRow,
  nowMs: number,
  facts: { suppressed: boolean; withdrawn: boolean; open: (flag: string) => boolean }
): PreferencesState {
  const tz = isTimeZone(sub.time_zone) ? sub.time_zone : DEFAULT_TIME_ZONE;
  const paused = sub.paused_until && Date.parse(sub.paused_until) > nowMs ? sub.paused_until : null;
  const unsubscribed = Boolean(sub.unsubscribed_at) || facts.suppressed;
  let nextEmail: string | null = null;
  // `withdrawn`: a retake said no to 16015 since, so the series stopped (run.ts).
  if (!unsubscribed && !facts.withdrawn && sub.topics.includes("sexuality")) {
    const next = nextSend(
      {
        enrolledAt: Date.parse(sub.enrolled_at),
        step: sub.series_step,
        lastSentAt: sub.series_sent_at ? Date.parse(sub.series_sent_at) : null,
        sendHour: sub.send_hour,
        timeZone: tz,
        pausedUntil: paused ? Date.parse(paused) : null,
      },
      nowMs
    );
    const def = next && "at" in next ? seriesEmail(next.step) : null;
    const held = !def || !facts.open(def.flag) || (def.step === 6 && !STATE_OF_DESIRE_URL);
    if (next && "at" in next && !held) {
      const t = localTime(Math.max(next.at, nowMs), tz);
      const day =
        next.at - nowMs > 7 * 86_400_000
          ? `${WEEKDAY[t.weekday]} ${t.day} ${MONTH[t.month - 1]}`
          : WEEKDAY[t.weekday];
      nextEmail = `${day}, ${String(sub.send_hour).padStart(2, "0")}:00 your time`;
    }
  }
  return {
    frequency: sub.frequency,
    topics: sub.topics,
    pausedUntil: paused,
    unsubscribed,
    nextEmail,
  };
}

/** The page's state for this reader: their row, the suppression list and the email switches. */
export async function readState(
  email: string,
  sub: SubscriberRow,
  nowMs = Date.now()
): Promise<PreferencesState> {
  const [suppression, on, yes] = await Promise.all([
    suppressionState(email),
    areFeaturesEnabled(
      SERIES.map((s) => s.flag),
      false
    ),
    stillYes([sub.user_id]),
  ]);
  const open = new Set(SERIES.filter((_, i) => on[i]).map((s) => s.flag as string));
  return stateOf(sub, nowMs, {
    suppressed: suppression === "suppressed",
    withdrawn: !yes.has(sub.user_id),
    open: (flag) => open.has(flag),
  });
}

async function patch(id: number, body: Record<string, unknown>): Promise<void> {
  const res = await supabaseFetch(`/rest/v1/newsletter_subscriber?id=eq.${id}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ ...body, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new Error(`preferences_save_failed:${res.status}`);
}

async function logEvent(row: Record<string, unknown>): Promise<void> {
  const res = await supabaseFetch("/rest/v1/newsletter_preference_event", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(row),
  });
  // The change itself is saved; a lost log row is a gap in AP-Analytics, said in the log.
  if (!res.ok) logger.warn({ status: res.status }, "newsletter: preference event not kept");
}

export type Choice = { kind: "weekly" } | { kind: "pause" } | { kind: "topics"; topics: Topic[] };

/** Saves the reader's choice and returns their row as it now is. */
export async function saveChoice(
  sub: SubscriberRow,
  choice: Choice,
  campaign: string
): Promise<SubscriberRow> {
  const now = Date.now();
  if (choice.kind === "weekly") {
    await patch(sub.id, { frequency: "weekly", paused_until: null });
    await logEvent({
      subscriber_id: sub.id,
      kind: "saved",
      frequency: "weekly",
      campaign: campaign || null,
    });
    return { ...sub, frequency: "weekly", paused_until: null };
  }
  if (choice.kind === "pause") {
    const until = new Date(now + PAUSE_DAYS * 86_400_000).toISOString();
    await patch(sub.id, { paused_until: until });
    await logEvent({ subscriber_id: sub.id, kind: "paused", campaign: campaign || null });
    return { ...sub, paused_until: until };
  }
  const topics = [...new Set(choice.topics)];
  await patch(sub.id, { topics, paused_until: null });
  await logEvent({ subscriber_id: sub.id, kind: "saved", topics, campaign: campaign || null });
  return { ...sub, topics, paused_until: null };
}

async function pingSlack(text: string): Promise<void> {
  try {
    await notifySlack({ channel: "ops", kind: "unsubscribe", text, username: "ops_alerts" });
  } catch (err) {
    logger.warn({ err }, "newsletter: Slack ping failed");
  }
}

/** Unsubscribe from everything: the suppression list, the reader's row, the log. */
export async function unsubscribe(
  email: string,
  sub: SubscriberRow | null,
  campaign: string,
  reason: Reason | null,
  note: string | null
): Promise<boolean> {
  // Already on the list (a mail app's one-click unsubscribe, a bounce): nothing to add, and the
  // list keeps one row per address, so a second insert would be refused.
  const listed = (await suppressionState(email)) === "suppressed";
  if (
    !listed &&
    !(await addToSuppression(email, "unsubscribed", { campaign, channel: "footer" }))
  ) {
    return false;
  }
  if (sub) {
    await patch(sub.id, {
      unsubscribed_at: new Date().toISOString(),
      unsubscribe_reason: reason,
      unsubscribe_note: note,
    });
    await logEvent({
      subscriber_id: sub.id,
      kind: "unsubscribed",
      reason,
      campaign: campaign || null,
    });
  }
  await pingSlack(
    `:no_bell: Newsletter unsubscribe — ${escapeSlack(maskEmail(email))} — ${escapeSlack(campaign || "no email named")}${reason ? ` — ${reason}` : ""}`
  );
  return true;
}

/** How long after leaving the signed link can still undo it ("Unsubscribed by mistake?"). */
export const RESUBSCRIBE_WINDOW_MS = 24 * 3_600_000;

/**
 * "Unsubscribed by mistake? Resubscribe": undoes the reader's own newsletter unsubscribe from a
 * newsletter email (on this page, or the mail app's one-click) within RESUBSCRIBE_WINDOW_MS. The
 * footer link is a bearer token that a forwarded email hands on, so it may only undo that recent
 * mistake: never
 * an older unsubscribe, one made from another email, a bounce or a spam complaint (those need a
 * new yes in the survey, or a word to hello@loveiq.org).
 */
export async function resubscribe(
  email: string,
  sub: SubscriberRow | null,
  campaign: string,
  nowMs = Date.now()
): Promise<"ok" | "not_allowed" | "failed"> {
  if (!isNewsletterStage(campaign)) return "not_allowed";
  const rows = await getJson<Array<{ source_campaign: string | null; created_at: string }>>(
    `/rest/v1/email_suppression?email=eq.${encodeURIComponent(email)}&select=reason,source_campaign,created_at&limit=5`
  );
  const row = (
    rows as Array<{ reason?: string; source_campaign: string | null; created_at: string }>
  )[0];
  if (
    !row ||
    row.reason !== "unsubscribed" ||
    !isNewsletterStage(row.source_campaign ?? "") ||
    !(nowMs - Date.parse(row.created_at) <= RESUBSCRIBE_WINDOW_MS)
  ) {
    return "not_allowed";
  }
  const res = await supabaseFetch(
    `/rest/v1/email_suppression?email=eq.${encodeURIComponent(email)}&reason=eq.unsubscribed`,
    { method: "DELETE", headers: { Prefer: "return=minimal" } }
  );
  if (!res.ok) return "failed";
  const key = process.env.RESEND_API_KEY;
  if (key) {
    try {
      const { error } = await new Resend(key).contacts.update({ email, unsubscribed: false });
      if (error && error.name !== "not_found") {
        logger.warn({ error: error.name }, "newsletter: Resend resubscribe failed");
      }
    } catch (err) {
      logger.warn({ err }, "newsletter: Resend resubscribe failed");
    }
  }
  if (sub) {
    await patch(sub.id, {
      unsubscribed_at: null,
      unsubscribe_reason: null,
      unsubscribe_note: null,
      resubscribed_at: new Date(nowMs).toISOString(),
    });
    await logEvent({ subscriber_id: sub.id, kind: "resubscribed", campaign: campaign || null });
  }
  await pingSlack(`:bell: Newsletter resubscribe — ${escapeSlack(maskEmail(email))}`);
  return "ok";
}
