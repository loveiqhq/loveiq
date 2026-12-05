/**
 * What an email event does, whichever provider sent it: the suppression a bounce or complaint
 * calls for, the replay guard, the A/B counters, each email's own events (email_message_event),
 * the newsletter's clicks by link, a Mira nudge's delivery and first open, the reader-came-back
 * ping and the ops alerts. /api/resend/webhook hands over Resend's events as they come;
 * /api/ses/webhook maps Amazon SES's into the same shape first (shared/emails/sns.ts).
 */
import { NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { noteReaderReturn } from "@features/attribution/server/return-ping";
import { addToSuppression } from "@shared/emails/suppression";
import { isNewsletterStage } from "@features/newsletter/logic/catalog";
import { newsletterClickKind } from "@features/newsletter/logic/links";
import { scheduleAfterResponse } from "@shared/http/after-response";
import { fetchWithTimeout } from "@shared/http/fetch-with-timeout";
import logger from "@shared/observability/logger";
import { notifySlack, maskEmail, escapeSlack } from "@shared/observability/slack";
import { supabaseRestUrl } from "@shared/env/supabase-urls";

/**
 * R-02: Application-level idempotency. Returns true if this event id is new
 * (caller should process). Returns false if the event has already been
 * processed (caller should return ok without side effects). Fails OPEN on a
 * Supabase failure: prefer occasional double-processing over silently dropping
 * the event.
 *
 * `certain` says whether the claim actually committed. That distinction did not
 * matter while every downstream effect was idempotent — `addToSuppression` and a
 * deduped Slack ping. It matters now: the experiment counter is an INCREMENT.
 * Fail open, Supabase recovers, Resend retries, the claim succeeds the second
 * time — and one click has been counted twice, asymmetrically across arms,
 * during exactly the incident where nobody is reading the digest closely.
 */
async function claimResendEvent(
  svixId: string,
  eventType: string,
  email: { message_id: string | null; template: string | null }
): Promise<{ process: boolean; certain: boolean }> {
  const url = supabaseRestUrl();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { process: true, certain: false };
  const claim = (row: Record<string, unknown>) =>
    fetchWithTimeout(`${url}/rest/v1/resend_webhook_event`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(row),
      timeoutMs: 3000,
    });
  try {
    const row = { svix_id: svixId, event_type: eventType };
    let res = await claim({ ...row, ...email });
    // This code can reach production before its migration: PostgREST then refuses the two new
    // columns (PGRST204), and the claim, the replay guard, is written again without them.
    if (res.status === 400 && (await res.text()).includes("PGRST204")) res = await claim(row);
    if (res.status === 409) return { process: false, certain: true }; // already handled
    if (!res.ok) {
      logger.warn({ status: res.status, svixId }, "Resend webhook claim non-ok — failing open");
      return { process: true, certain: false };
    }
    return { process: true, certain: true };
  } catch (err) {
    logger.warn({ err, svixId }, "Resend webhook claim threw — failing open");
    return { process: true, certain: false };
  }
}

// Process-scoped Upstash client used for the per-day email-engagement
// counters consumed by the funnel-digest cron's morning summary.
let _engagementRedis: Redis | null | undefined;
function getEngagementRedis(): Redis | null {
  if (_engagementRedis !== undefined) return _engagementRedis;
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  _engagementRedis = url && token ? new Redis({ url, token }) : null;
  return _engagementRedis;
}

/** Which mira_nudge column each Resend event fills, the first time only. */
const NUDGE_COLUMNS: Record<string, string> = {
  "email.delivered": "delivered_at",
  "email.opened": "opened_at",
};

/**
 * A Mira nudge email carries its mira_nudge row id as the `mira_nudge` tag
 * (features/mira/server/nudges.ts), so its delivery and first open land on that row for the
 * "Nudge emails" numbers. Only an empty column is filled, so a retry or a second open changes
 * nothing; staging mail that reaches this webhook names a row that doesn't exist and updates
 * nothing. Best effort: a failed write costs one open in the counts, never the webhook.
 */
async function recordNudgeEvent(payload: {
  type: string;
  created_at?: unknown;
  data: { tags?: unknown };
}): Promise<void> {
  const column = NUDGE_COLUMNS[payload.type];
  const id = readTags(payload.data?.tags).get("mira_nudge");
  if (
    !column ||
    !id ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  ) {
    return;
  }
  const url = supabaseRestUrl();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;
  const when = typeof payload.created_at === "string" ? Date.parse(payload.created_at) : NaN;
  try {
    const res = await fetchWithTimeout(`${url}/rest/v1/mira_nudge?id=eq.${id}&${column}=is.null`, {
      method: "PATCH",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        [column]: new Date(Number.isNaN(when) ? Date.now() : when).toISOString(),
      }),
      timeoutMs: 3000,
    });
    if (!res.ok) logger.warn({ status: res.status }, "mira: a nudge email event was not recorded");
  } catch (err) {
    logger.warn({ err }, "mira: a nudge email event was not recorded");
  }
}

/**
 * The tags the email was sent with, which Resend echoes back on every webhook. Resend sends
 * them either as [{name,value}] or as a plain object, depending on the API version that
 * created the send. Accept both rather than silently recording nothing the day they change it.
 */
function readTags(raw: unknown): Map<string, string> {
  const tags = new Map<string, string>();
  if (Array.isArray(raw)) {
    for (const t of raw) {
      const o = t as { name?: unknown; value?: unknown };
      if (typeof o?.name === "string" && typeof o?.value === "string") tags.set(o.name, o.value);
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string") tags.set(k, v);
    }
  }
  return tags;
}

/**
 * Record one event against the A/B arm the email was sent with.
 *
 * The arm rides on the Resend `tags` set at send time (`emailExperimentTags`),
 * and Resend echoes them back on every webhook — which is the whole reason the
 * five email experiments are readable at all. Before this they picked a
 * template and forgot, so their results existed nowhere.
 *
 * Best-effort and silent: an experiment counter is not worth failing a webhook
 * whose real job is suppressing bounces and complaints. An untagged email — every
 * transactional send, and every A/B email sent before this shipped — has no tags
 * and is skipped rather than bucketed into a fake arm. So is a test send (see
 * `isTestRecipient`): staging's emails reach this webhook too.
 */
async function recordExperimentEvent(
  payload: { data?: { tags?: unknown } },
  eventType: string,
  recipient: string | undefined
): Promise<void> {
  const url = supabaseRestUrl();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || isTestRecipient(recipient)) return;

  const tags = readTags(payload.data?.tags);
  const experiment = tags.get("exp");
  const arm = tags.get("arm");
  if (!experiment || !arm) return;

  try {
    const res = await fetchWithTimeout(`${url}/rest/v1/rpc/bump_email_experiment_event`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        // Berlin, like every other daily bucket in the reporting layer.
        p_day: new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Berlin" }),
        p_experiment: experiment,
        p_arm: arm,
        p_event_type: eventType,
      }),
      timeoutMs: 3000,
    });
    /**
     * CHECK THE STATUS. `fetchWithTimeout` resolves on any HTTP code and only
     * throws on abort or a network error, so discarding the Response made every
     * failure silent — including the most likely one by far: deploying this code
     * before applying the migration, which answers 404 PGRST202. Every counter
     * write would be dropped, the digest would print "results start accumulating
     * from this deploy" every morning forever, and nothing anywhere would say so.
     * `claimResendEvent` a few lines up logs its non-ok for exactly this reason.
     */
    if (!res.ok) {
      logger.warn(
        { status: res.status, experiment, arm, eventType },
        "email experiment counter non-ok — is the migration applied?"
      );
    }
  } catch (err) {
    logger.warn({ err, experiment, eventType }, "email experiment counter failed");
  }
}

/** A provider's id for one email (SES's mail.messageId, Resend's email_id). */
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** A tag value as SES and Resend take one: letters, digits, _ and -, at most 256. */
const TAG_VALUE = /^[A-Za-z0-9_-]{1,256}$/;

/** The events kept for each email (email_message_event). */
const PER_EMAIL_EVENTS = new Set([
  "email.sent",
  "email.delivered",
  "email.opened",
  "email.clicked",
  "email.bounced",
  "email.complained",
]);

/**
 * A test send, never a reader: Resend's test addresses (delivered@resend.dev, bounced@…), which
 * staging mails, and SES's mailbox simulator (success@simulator.amazonses.com, …). Production's
 * webhook receives staging's emails too (one Resend account), so neither the daily tallies nor an
 * email's own events may count them.
 */
function isTestRecipient(recipient: string | undefined): boolean {
  return Boolean(
    recipient?.endsWith("@resend.dev") || recipient?.endsWith("@simulator.amazonses.com")
  );
}

/**
 * Whether the email went to its submission's own reader: the only case its events are kept
 * against that submission. Staging's emails reach this webhook too, and staging's submission
 * ids collide with real readers' on production; a send to anyone else (a recipient, a test
 * address) is no event of that reader's either. A failed lookup keeps nothing. The addresses
 * are compared here and never stored or logged.
 */
async function sentToReader(
  url: string,
  key: string,
  sub: string,
  recipient: string | undefined,
  log: { stage: string; eventType: string }
): Promise<boolean> {
  if (!recipient) return false;
  try {
    const res = await fetchWithTimeout(
      `${url}/rest/v1/survey_submission?id=eq.${sub}&select=app_user!fk_survey_submission_user(email)&limit=1`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` }, timeoutMs: 3000 }
    );
    if (!res.ok) {
      logger.warn({ status: res.status, ...log }, "email message event: reader lookup non-ok");
      return false;
    }
    const rows = (await res.json()) as Array<{ app_user?: { email?: unknown } | null }>;
    const owner = rows[0]?.app_user?.email;
    if (typeof owner === "string" && owner.toLowerCase().trim() === recipient) return true;
    logger.info(log, "email message event skipped: not sent to the submission's reader");
    return false;
  } catch (err) {
    logger.warn({ err, ...log }, "email message event: reader lookup failed");
    return false;
  }
}

/**
 * Keep an email's send, delivery, open, click, bounce or complaint: AP-Analytics counts them per
 * email (Emails, Report, Unlock feedback). The email is known by the `stage` and `sub`
 * (submission) tags its send carried; one without them (no reader yet, as Survey paused) is
 * skipped, and so is one not sent to that submission's reader (`sentToReader`) or sent to a test
 * address. Its A/B version, the `arm` tag, is kept as `variant` when it has one.
 *
 * Ids and a time only: never the address, the IP, the user agent or the clicked link, which
 * carries the report token and the promo code.
 *
 * The table's key (email, kind) keeps the first and drops the rest, so a retry or a second
 * open adds nothing and, unlike the counter, this needs no certain claim. Best effort, like
 * the counter: a failure is logged, never answered with an error.
 */
async function recordMessageEvent(
  payload: {
    type?: unknown;
    created_at?: unknown;
    data?: {
      email_id?: unknown;
      tags?: unknown;
      created_at?: unknown;
      click?: { link?: unknown; userAgent?: unknown };
    };
  },
  recipient: string | undefined
): Promise<void> {
  const url = supabaseRestUrl();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    !url ||
    !key ||
    typeof payload.type !== "string" ||
    !PER_EMAIL_EVENTS.has(payload.type) ||
    isTestRecipient(recipient)
  ) {
    return;
  }
  const tags = readTags(payload.data?.tags);
  const stage = tags.get("stage") ?? "";
  const sub = tags.get("sub") ?? "";
  const resendId = payload.data?.email_id;
  if (
    !/^[A-Za-z0-9_-]{1,64}$/.test(stage) ||
    !/^[1-9][0-9]{0,14}$/.test(sub) ||
    typeof resendId !== "string" ||
    !MESSAGE_ID.test(resendId)
  ) {
    return;
  }
  const eventType = payload.type.replace(/^email\./, "");
  // The newsletter's clicks are also kept by kind: its main call to action or any other link
  // (AP-Analytics' "CTR · main CTA" and "CTR · other links"). A click on its preferences or
  // unsubscribe link is someone leaving, not reading: it is no click at all.
  const linkKind =
    eventType === "clicked" && isNewsletterStage(stage)
      ? newsletterClickKind(payload.data?.click?.link)
      : null;
  if (linkKind === "admin") return;
  if (!(await sentToReader(url, key, sub, recipient, { stage, eventType }))) return;
  const arm = tags.get("arm");
  // When it happened: the envelope's time. data.created_at is when the EMAIL was created, the
  // same for its delivery, opens and clicks.
  const at = typeof payload.created_at === "string" ? Date.parse(payload.created_at) : NaN;
  const kinds = linkKind ? [eventType, `clicked_${linkKind}`] : [eventType];
  for (const kind of kinds) {
    try {
      const res = await fetchWithTimeout(`${url}/rest/v1/email_message_event`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          Prefer: "resolution=ignore-duplicates,return=minimal",
        },
        body: JSON.stringify({
          resend_id: resendId,
          event_type: kind,
          stage,
          survey_submission_id: Number(sub),
          ...(arm && /^[A-Za-z0-9_-]{1,16}$/.test(arm) ? { variant: arm } : {}),
          first_at: new Date(Number.isFinite(at) ? at : Date.now()).toISOString(),
        }),
        timeoutMs: 3000,
      });
      // Status checked for the reason the counter's is: fetchWithTimeout resolves on any HTTP code.
      if (!res.ok) {
        logger.warn(
          { status: res.status, stage, eventType: kind },
          "email message event non-ok — is the migration applied?"
        );
      }
    } catch (err) {
      logger.warn({ err, stage, eventType: kind }, "email message event failed");
    }
  }
  // A click is the reader coming back: their #incoming-surveys thread hears of it, once a day,
  // after this answers (return-ping.ts). Not the unsubscribe link: that is leaving. The send
  // time and the click's user agent tell a link scanner from a reader. Both the link and the
  // user agent are only looked at, never kept.
  const click = payload.data?.click;
  const link = click?.link;
  if (eventType === "clicked" && !(typeof link === "string" && link.includes("/api/unsubscribe"))) {
    const signal = {
      submissionId: Number(sub),
      source: "email" as const,
      at: new Date(Number.isFinite(at) ? at : Date.now()),
      via: stage,
      sentAt: typeof payload.data?.created_at === "string" ? payload.data.created_at : null,
      userAgent: typeof click?.userAgent === "string" ? click.userAgent : null,
    };
    scheduleAfterResponse("reader-return-click", () => noteReaderReturn(signal));
  }
}

async function bumpEmailEngagement(kind: "opened" | "clicked"): Promise<void> {
  const redis = getEngagementRedis();
  if (!redis) return;
  const day = new Date().toISOString().slice(0, 10);
  const key = `email_engage:${kind}:${day}`;
  try {
    const n = await redis.incr(key);
    // 8-day TTL — yesterday's count is still queryable by tomorrow's
    // digest, and the key drops automatically after a week.
    if (n === 1) await redis.expire(key, 8 * 86_400);
  } catch {
    // KV errors must never break the webhook handler.
  }
}

/**
 * Writes the suppression a bounce, a complaint or a send Resend refused calls for. True
 * when the event calls for none, or the write landed.
 */
async function suppressFor(type: unknown, email: string): Promise<boolean> {
  switch (type) {
    // A bounce (or a send Resend refused) only records an address not yet listed, so it
    // never relabels a complaint; a complaint, the reason that matters most, overwrites.
    // A bounce used to turn a recorded complaint into "hard_bounce".
    case "email.bounced":
    case "email.suppressed":
      return addToSuppression(email, "hard_bounce", { ifAbsent: true });
    case "email.complained":
      return addToSuppression(email, "complaint");
    default:
      return true;
  }
}

/**
 * One email event in Resend's webhook shape (`type` "email.delivered", "email.clicked", …).
 * `tags` carries the A/B arm and the email's stage and submission back from the send; see
 * recordExperimentEvent and recordMessageEvent.
 */
export interface EmailEvent {
  type: string;
  created_at?: unknown;
  data: {
    to?: string[];
    tags?: unknown;
    email_id?: unknown;
    created_at?: unknown;
    click?: { link?: unknown; userAgent?: unknown };
  };
}

/**
 * Everything one verified event does. `eventId` is the provider's id for this delivery of the
 * event, the replay guard's key: Resend's svix id, or SES's SNS MessageId, both kept in
 * resend_webhook_event.svix_id so the two dedupe (and are counted) alike. None means no guard. `source` names the provider in the logs
 * and the ops alerts.
 */
export async function handleEmailEvent(
  payload: EmailEvent,
  eventId: string | null,
  source: "Resend" | "SES" = "Resend"
): Promise<NextResponse> {
  /**
   * The suppression comes before the replay guard, so a failed write gets a retry.
   *
   * It used to come after the claim and its failure was swallowed: the event was
   * claimed and answered 200, Resend never retried, and a complaint lost to a Supabase
   * blip left the address on every list. The write is an idempotent upsert, so a replay
   * repeating it is harmless, and answering before the claim means the retry is
   * processed in full (counter and Slack ping), once.
   */
  const email = payload.data?.to?.[0]?.toLowerCase().trim();
  if (email && !(await suppressFor(payload.type, email))) {
    return NextResponse.json({ error: "Suppression not recorded." }, { status: 503 });
  }

  // R-02: claim the event id (svix_id; SES: the SNS MessageId) before side effects. The same id
  // arriving twice (a provider retry) now no-ops the second handler.
  /**
   * Whether the replay guard actually committed. Without a svix id there is no
   * guard at all, so an increment behind it could double-count on any retry.
   */
  let claimCertain = false;
  if (eventId) {
    const tags = readTags(payload.data?.tags);
    const id = payload.data?.email_id;
    const template = tags.get("template") ?? tags.get("stage") ?? tags.get("campaign");
    // Which email it is, for AP-Analytics' "All emails by template": ids only, and no template
    // for a test address, which no count takes (isTestRecipient).
    const claim = await claimResendEvent(eventId, payload.type, {
      message_id: typeof id === "string" && MESSAGE_ID.test(id) ? id : null,
      template: template && TAG_VALUE.test(template) && !isTestRecipient(email) ? template : null,
    });
    claimCertain = claim.certain;
    if (!claim.process) {
      logger.info({ eventId, type: payload.type }, `${source} webhook replay — already processed`);
      return NextResponse.json({ ok: true, deduped: true });
    }
  }

  /**
   * Before the recipient check, and for EVERY event type.
   *
   * `delivered` is the denominator — an email that never arrived cannot be
   * opened, so counting sends instead would penalise whichever arm happened to
   * draw more dead addresses. Bounces and complaints are worth having per arm
   * too: a variant that gets marked as spam more often is a result, not noise.
   */
  /**
   * ONLY behind a claim that certainly committed.
   *
   * A counter is an increment, and a double count is unrecoverable — there is no
   * way to tell afterwards which of two rows was the duplicate. A MISSED count is
   * recoverable: the arms are affected equally in expectation and the rate is
   * unchanged. So when the replay guard is uncertain, this skips rather than
   * risks inflating the arm that happened to be in flight during an incident.
   *
   * `payload.type` is read defensively: this is the first place in the handler
   * that dereferences it rather than comparing it, and a verified payload missing
   * the field used to fall through to a 200 instead of throwing a TypeError into
   * a retry storm.
   */
  if (claimCertain && typeof payload.type === "string") {
    await recordExperimentEvent(payload, payload.type.replace(/^email\./, ""), email);
  }
  // Keyed per email and kind, so a retry adds nothing: no certain claim needed.
  await recordMessageEvent(payload, email);
  // A Mira nudge's first delivery and first open, on its own row: also retry-safe.
  await recordNudgeEvent(payload);

  if (!email) {
    return NextResponse.json({ ok: true });
  }

  if (payload.type === "email.bounced") {
    logger.info({ email }, "Hard bounce — address suppressed");
    await notifySlack({
      channel: "ops",
      kind: "email_bounce",
      text: `:envelope_with_arrow: Hard bounce — ${escapeSlack(maskEmail(email))} suppressed`,
      username: "ops_alerts",
    });
  } else if (payload.type === "email.complained") {
    logger.info({ email }, "Spam complaint — address suppressed");
    await notifySlack({
      channel: "ops",
      kind: "email_complaint",
      text: `:rotating_light: Spam complaint — ${escapeSlack(maskEmail(email))} suppressed. Review template + sender reputation.`,
      username: "ops_alerts",
    });
  } else if (payload.type === "email.suppressed") {
    // Resend refused the send because the address is on its account-level
    // suppression list (an earlier bounce or complaint, some from before our
    // table existed). Without this our own senders kept retrying it. No Slack
    // ping: Resend already blocked it, so there is nothing to act on.
    logger.info({ email }, `${source} suppressed a send — address suppressed`);
  } else if (payload.type === "email.failed") {
    // B3: Resend rejected the send before delivery attempt (different from
    // hard bounce). Rare. Often a misconfigured From address or invalid
    // recipient format. Worth a per-event ping so it surfaces quickly.
    logger.warn({ email, type: payload.type }, `${source} email.failed`);
    await notifySlack({
      channel: "ops",
      kind: "email_failed",
      text: `:x: ${source} rejected the send — ${escapeSlack(maskEmail(email))} (${source} returned email.failed)`,
      username: "ops_alerts",
    });
  } else if (payload.type === "email.delivery_delayed") {
    // B4: Resend hit a transient delay (recipient server slow / temp
    // greylisting). Early signal of deliverability degradation. Rare.
    logger.warn({ email, type: payload.type }, `${source} email.delivery_delayed`);
    await notifySlack({
      channel: "ops",
      kind: "email_delivery_delayed",
      text: `:hourglass_flowing_sand: ${source} delivery delayed for ${escapeSlack(maskEmail(email))}. Recipient mail server slow or greylisting.`,
      username: "ops_alerts",
    });
  } else if (payload.type === "email.opened") {
    // B1: aggregate-only — bump daily KV counter, surfaced in the morning
    // digest. NO per-event Slack ping (would be hundreds per day).
    await bumpEmailEngagement("opened");
  } else if (payload.type === "email.clicked") {
    // B2: same as B1 but for clicks (CTR signal).
    await bumpEmailEngagement("clicked");
  } else {
    logger.info({ email, type: payload.type }, `${source} webhook received`);
  }

  return NextResponse.json({ ok: true });
}
