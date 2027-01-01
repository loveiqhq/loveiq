/**
 * Persists a small allowlist of report-engagement events to `analytics_event`
 * so the admin submission timeline can surface them. The same events are
 * still dispatched to GA4 client-side; this endpoint is the durable-storage
 * mirror.
 *
 * Strict gates:
 *   - CSRF token required (double-submit cookie)
 *   - IP rate-limited at 60/min
 *   - Only the allowlisted event_type values are accepted
 *   - The submission id is verified by lookup before insert (FK guard)
 *
 * Body: {
 *   event_type: AllowedEvent,
 *   submission_id?: number,
 *   metadata?: Record<string, unknown>,
 *   duration_ms?: number,
 * }
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyCsrfHeaderOrBody } from "@shared/http/csrf";
import { redactReportToken, redactReportTokensDeep } from "@shared/format/redact-report-token";
import { checkRateLimit, getClientIp } from "@shared/http/ratelimit";
import { supabaseFetch } from "@features/admin/server/supabase";
import { refreshJourneyDetail } from "@features/attribution/server/journey-message";
import { postReactivationOnRead } from "@features/attribution/server/reactivation-post";
import { isPosthogSessionId } from "@features/analytics/posthog-session-id";
import { scheduleAfterResponse } from "@shared/http/after-response";
import logger from "@shared/observability/logger";
import { exitReasons, type ExitStage } from "@features/report/ui/gate/exit/exitContent";

const ALLOWED_EVENTS = [
  // Original 8 — funnel + engagement timers
  "report_viewed",
  "paywall_view",
  "paywall_initiated",
  "price_shown",
  "begin_checkout",
  "paywall_unlocked",
  "report_engagement_1min",
  "report_engagement_5min",
  "report_engagement_10min",
  // Report-page intent + dismiss events (Phase B.1)
  "report_chapter_menu_opened",
  "paywall_dismissed",
  "scroll_paywall_dismissed",
  "lock_icon_clicked",
  "sticky_unlock_clicked",
  "report_share_opened",
  "refer_friend_opened",
  "chapter_feedback_submitted",
  // "Listen to your report": a chapter read aloud
  "report_listen_started",
  "report_listen_paused",
  "report_listen_rewound",
  "report_listen_finished",
  "report_listen_failed",
  "report_listen_left",
  // Survey + wizard funnel slot (Phase B.2)
  "wizard_slide_advanced",
  // The wizard's report map stepping through its deep dives (30.09)
  "wizard_map_step",
  // eslint-disable-next-line no-secrets/no-secrets -- not a secret, analytics event name
  "survey_confirmation_cta_clicked",
  // Invite (Phase B.4)
  "invite_modal_dismissed",
  // Checkout return (Phase B.5)
  "checkout_return_viewed",
  "checkout_retry_clicked",
  "checkout_abandoned_return",
  // UX quality signals (Phase D)
  "scroll_depth_25",
  "scroll_depth_50",
  "scroll_depth_75",
  "scroll_depth_100",
  "rage_click",
  // Forced-paywall A/B experiment (Phase E)
  "experiment_exposure",
  "scroll_paywall_shown",
  "experiment_card_flipped",
  // Locked-chapter-card paywall surface (inline price)
  "locked_card_price_shown",
  // Per-chapter reading and the wizard's Skip Intro (14.10)
  "report_chapter_stats",
  "wizard_skipped",
  // The report's guided tour: a first run's start and how it ended, and each replay
  "tour_started",
  "tour_completed",
  "tour_skipped",
  "tour_left",
  "tour_replayed",
  // The EUR 1.99 pre-unlock gate: seen, its two buttons, its way out, and the browser's or
  // phone's own Back on it
  "initial_gate_viewed",
  "initial_gate_cta_click",
  "initial_gate_back",
  "initial_gate_browser_back",
  // Its own amount that can't be charged, its "Are you sure?" sheet's prices and how the sheet
  // went, and a checkout it could not open
  "initial_gate_amount_invalid",
  "initial_gate_zero_sheet_price",
  "initial_gate_zero_sheet_opened",
  "initial_gate_zero_sheet_closed",
  "initial_gate_checkout_failed",
  // The paygate's exit pages (pre: the gate's way out; full: the full report's, after the
  // EUR 1.99): seen, the reason tapped, a sentence written, Unlock pressed, and left
  "paygate_exit_viewed",
  "paygate_exit_reason",
  "paygate_exit_note",
  "paygate_exit_cta_click",
  "paygate_exit_leave",
  // The report opened from an email's link: a return, for the Slack journey message
  "email_return",
  // A minute of active reading, which the #report-reactivations post waits for
  "report_active_1min",
] as const;

type AllowedEvent = (typeof ALLOWED_EVENTS)[number];

/**
 * The events that get their own refresh slot below — see the comment there: the
 * active-time heartbeats the report page emits at 1, 5 and 10 minutes, and the
 * tour's start, the rail's "Report Tutorial" (Marcus, 9 Dec 2026), which lands
 * with the wizard's last events.
 */
const OWN_SLOT_EVENTS = new Set<string>([
  "report_engagement_1min",
  "report_engagement_5min",
  "report_engagement_10min",
  "tour_started",
]);

/**
 * The tour's ends that lead straight to the price page. They refresh nothing: the
 * price page follows within a second and redraws the whole rail itself (/api/report),
 * and a detail redraw started here, slower and built from older rows, could land
 * over it and leave "Paywall hit" red.
 */
const LEFT_TO_THE_PRICE_PAGE = new Set<string>(["tour_completed", "tour_skipped"]);

function entityTypeFor(event: AllowedEvent): string {
  switch (event) {
    case "report_viewed":
    case "report_engagement_1min":
    case "report_engagement_5min":
    case "report_engagement_10min":
    case "report_chapter_menu_opened":
    case "report_share_opened":
    case "refer_friend_opened":
    case "chapter_feedback_submitted":
    case "report_listen_started":
    case "report_listen_paused":
    case "report_listen_rewound":
    case "report_listen_finished":
    case "report_listen_failed":
    case "report_listen_left":
    case "report_chapter_stats":
    case "tour_started":
    case "tour_completed":
    case "tour_skipped":
    case "tour_left":
    case "tour_replayed":
    case "email_return":
    case "report_active_1min":
      return "report";
    case "paywall_view":
    case "paywall_initiated":
    case "price_shown":
    case "paywall_dismissed":
    case "scroll_paywall_dismissed":
    case "lock_icon_clicked":
    case "initial_gate_viewed":
    case "initial_gate_cta_click":
    case "initial_gate_back":
    case "initial_gate_browser_back":
    case "initial_gate_amount_invalid":
    case "initial_gate_zero_sheet_price":
    case "initial_gate_zero_sheet_opened":
    case "initial_gate_zero_sheet_closed":
    case "paygate_exit_viewed":
    case "paygate_exit_reason":
    case "paygate_exit_note":
    case "paygate_exit_cta_click":
    case "paygate_exit_leave":
      return "paywall";
    case "begin_checkout":
    case "paywall_unlocked":
    case "sticky_unlock_clicked":
    case "checkout_return_viewed":
    case "checkout_retry_clicked":
    case "checkout_abandoned_return":
    case "initial_gate_checkout_failed":
      return "checkout";
    case "wizard_slide_advanced":
    case "wizard_map_step":
    case "wizard_skipped":
    // eslint-disable-next-line no-secrets/no-secrets -- not a secret, analytics event name
    case "survey_confirmation_cta_clicked":
      return "survey";
    case "invite_modal_dismissed":
      return "invite";
    case "scroll_depth_25":
    case "scroll_depth_50":
    case "scroll_depth_75":
    case "scroll_depth_100":
    case "rage_click":
      return "ux";
    case "scroll_paywall_shown":
    case "locked_card_price_shown":
      return "paywall";
    case "experiment_exposure":
    case "experiment_card_flipped":
      return "experiment";
  }
}

/**
 * A reader's own sentence from an exit page's "Something else" (paygate_exit_note) is kept
 * at the page's own cap even if a client sends more: the whole metadata would otherwise be
 * bounded only by its 8 KB.
 */
const EXIT_NOTE_MAX = 500;
function clampExitNote(
  event: AllowedEvent,
  metadata: Record<string, unknown>
): Record<string, unknown> {
  if (event !== "paygate_exit_note" || typeof metadata.answer_text !== "string") return metadata;
  return { ...metadata, answer_text: metadata.answer_text.slice(0, EXIT_NOTE_MAX) };
}

/**
 * The exit pages' fields hold only what the pages send: a made-up stage, way out or place would
 * be counted nowhere, and a made-up reason code would be read as a reason of its own.
 */
const EXIT_VIA = new Set(["back", "maybe_later", "chapters", "browser_back"]);
const EXIT_PLACES = new Set(["card", "sticky"]);
function exitFieldsValid(event: AllowedEvent, metadata: Record<string, unknown> = {}): boolean {
  if (!event.startsWith("paygate_exit_")) return true;
  const stage = metadata.stage;
  if (stage !== "pre" && stage !== "full") return false;
  switch (event) {
    case "paygate_exit_reason":
      return exitReasons(stage as ExitStage, 0).some((r) => r.code === metadata.reason);
    case "paygate_exit_leave":
      return EXIT_VIA.has(String(metadata.via));
    case "paygate_exit_cta_click":
      return EXIT_PLACES.has(String(metadata.place));
    default:
      return true;
  }
}

/**
 * An email return's campaign is printed on the Slack journey message by name, so only what
 * our emails' links carry is stored: a utm-shaped token, or none.
 */
/**
 * The active minute's email is named on the #report-reactivations post and kept on the day's
 * return row, whose CHECK holds the same shape: a utm-shaped token, or none.
 */
function activeMinuteValid(event: AllowedEvent, metadata: Record<string, unknown> = {}): boolean {
  if (event !== "report_active_1min") return true;
  const via = metadata.via;
  if (via === null || via === undefined) return true;
  return typeof via === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(via);
}

/**
 * The active minute's PostHog session names the recording the #report-reactivations post links
 * (reactivation-post.ts), in that link's path: one not of PostHog's shape costs the link, never
 * the minute. So does one the report-token redaction at the write would change, so the row and
 * the post hold the same id. Returns a copy; the parsed body is left alone.
 */
function keepRecordedSession(
  event: AllowedEvent,
  metadata: Record<string, unknown>
): Record<string, unknown> {
  if (event !== "report_active_1min" || !("session" in metadata)) return metadata;
  const { session } = metadata;
  if (isPosthogSessionId(session) && redactReportToken(session) === session) return metadata;
  const kept = { ...metadata };
  delete kept.session;
  return kept;
}

function emailReturnValid(event: AllowedEvent, metadata: Record<string, unknown> = {}): boolean {
  if (event !== "email_return") return true;
  const campaign = metadata.campaign;
  if (campaign === null || campaign === undefined) return true;
  return typeof campaign === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(campaign);
}

const schema = z.object({
  event_type: z.enum(ALLOWED_EVENTS),
  // Required: events without a submission FK can't be surfaced in the admin
  // timeline (which is the whole point of persisting them), and writing a
  // sentinel entity_id=0 would clutter analytics_event with orphan rows.
  submission_id: z.number().int().positive(),
  // Bound size, not shape: cap key count and total serialized size so an
  // attacker can't write oversized/deeply-nested JSON into analytics_event.
  // Any reasonable flat analytics metadata stays well under these limits. [Audit L3]
  metadata: z
    .record(z.string().max(128), z.unknown())
    .refine((obj) => Object.keys(obj).length <= 50 && JSON.stringify(obj).length <= 8192, {
      message: "metadata too large",
    })
    .optional(),
  duration_ms: z.number().int().min(0).max(86_400_000).optional(),
  // Beacon fallback: sendBeacon() cannot set headers, so callers may include
  // the CSRF token in the body. Header is preferred when available.
  _csrf: z.string().optional(),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    // Why a body was refused, never the body (it carries a visitor's ids): the persona walks'
    // iPhone runs have met a 400 here on every walk since 2026-10-19, and nothing said why.
    // An empty or unreadable body (`body: null`) points at the browser's beacon (the walks'
    // was Playwright's WebKit emptying Blob beacons under a request route; the senders send
    // strings since 04.11), a named field at the caller. A warning: the logger mirrors only
    // errors to Slack.
    logger.warn(
      {
        body: body === null ? null : typeof body,
        // The field only, and a few: a metadata key is the sender's text, any length.
        issues: parsed.error.issues
          .slice(0, 5)
          .map((i) => `${String(i.path[0] ?? "(root)")}:${i.code}`),
      },
      "analytics-event: refused a body that does not parse"
    );
    return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  }
  if (
    !exitFieldsValid(parsed.data.event_type, parsed.data.metadata) ||
    !emailReturnValid(parsed.data.event_type, parsed.data.metadata) ||
    !activeMinuteValid(parsed.data.event_type, parsed.data.metadata)
  ) {
    logger.warn({ event: parsed.data.event_type }, "analytics-event: refused a field");
    return NextResponse.json({ error: "Invalid input." }, { status: 400 });
  }

  if (!(await verifyCsrfHeaderOrBody(request, parsed.data._csrf))) {
    return NextResponse.json({ error: "Invalid request." }, { status: 403 });
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(ip, {
    bucket: "analytics-event",
    limit: 60,
    windowMs: 60_000,
  });
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Rate limited." }, { status: 429 });
  }

  const { event_type, submission_id, metadata, duration_ms } = parsed.data;

  // R-18: per-submission cap. The IP-level limit alone lets one IP spam
  // events for a SINGLE known submission_id at 60/min. Add a tighter
  // bucket keyed by (ip, submission_id) at 20/min — enough headroom for
  // legit per-page activity but stops single-target floods.
  const perSubmissionLimit = await checkRateLimit(`${ip}:${submission_id}`, {
    bucket: "analytics-event-per-submission",
    limit: 20,
    windowMs: 60_000,
  });
  if (!perSubmissionLimit.allowed) {
    return NextResponse.json({ error: "Rate limited." }, { status: 429 });
  }
  void parsed.data._csrf;

  // The metadata to write, its session checked (keepRecordedSession); the write redacts it.
  const eventMetadata = keepRecordedSession(event_type, clampExitNote(event_type, metadata ?? {}));

  // Best effort, as every answer below is a 204: a timeout, an open breaker or an unreadable
  // reply loses this one event, and is no reason to answer a beacon with a 500.
  try {
    // FK guard: ensure the submission exists. analytics_event has a real FK to
    // survey_submission and inserts with a bogus id would 409 noisily.
    const lookup = await supabaseFetch(
      `/rest/v1/survey_submission?id=eq.${submission_id}&select=id&limit=1`
    );
    if (!lookup.ok) {
      return new NextResponse(null, { status: 204 });
    }
    const rows = (await lookup.json()) as Array<{ id: number }>;
    if (rows.length === 0) {
      // Unknown submission id — silently drop. Don't tell the client whether
      // it exists.
      return new NextResponse(null, { status: 204 });
    }

    const insertRes = await supabaseFetch("/rest/v1/analytics_event", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        event_type,
        entity_type: entityTypeFor(event_type),
        // entity_id is NOT NULL bigint — pair it with the submission id so
        // entity_type:entity_id has consistent meaning across rows.
        entity_id: submission_id,
        survey_submission_id: submission_id,
        // A report token is the auth on a report, so it must not persist here.
        // Applied at the INSERT rather than at the parse, because this is the
        // only point that sees exactly what is about to be written — and the
        // PostHog event, which we decided to keep intact, has already been sent
        // from the client by now. See shared/format/redact-report-token.ts.
        metadata: redactReportTokensDeep(eventMetadata),
        ...(typeof duration_ms === "number" ? { duration_ms } : {}),
      }),
    });

    if (!insertRes.ok) {
      // warn-not-error: best-effort event capture, route already returns 204
      // regardless. Capture response body for diagnosis (PostgREST surfaces
      // code/message/details on 4xx).
      let respBody = "";
      try {
        if (typeof insertRes.clone === "function") {
          respBody = await insertRes.clone().text();
        } else if (typeof insertRes.text === "function") {
          respBody = await insertRes.text();
        }
      } catch {
        // Best-effort capture only.
      }
      logger.warn(
        { status: insertRes.status, event_type, respBody: respBody.slice(0, 500) },
        "analytics_event insert non-2xx"
      );
      // Don't leak details — return 204 so the client doesn't retry endlessly.
      return new NextResponse(null, { status: 204 });
    }
  } catch (err) {
    logger.warn({ err, event_type }, "analytics-event: the database could not be reached");
    return new NextResponse(null, { status: 204 });
  }

  // A returning reader who read for a minute: the #report-reactivations post waits for this.
  // It posts only a day the server already holds as a return, for a reader who opened their
  // report that day (a report_session): a minute faked for anyone else posts nothing.
  if (event_type === "report_active_1min") {
    const via = typeof metadata?.via === "string" ? metadata.via : null;
    // The session as the row keeps it (the redaction leaves a kept id whole): the post and its
    // redraws link the same recording.
    const session = isPosthogSessionId(eventMetadata.session) ? eventMetadata.session : null;
    scheduleAfterResponse("reactivation-read", () =>
      postReactivationOnRead({ submissionId: submission_id, at: new Date(), via, session })
    );
  }

  /**
   * Keep the "Report time" line on the Slack journey message moving.
   *
   * Report activity moves that line and nothing else — the journey state is
   * unchanged — so the ordinary advance-gated refresh would skip all of it.
   *
   * ANY report-page event counts, not just the three engagement milestones. The
   * dwell is measured from the event stream now, so the number is only as fresh
   * as the last edit: gated on milestones alone, a reader who crossed one minute
   * and then read for eight more was frozen at their first minute, because
   * nothing after 60s was allowed to re-render the message. A scroll, a chapter
   * open or a dismissed paywall all prove they were still in there.
   *
   * Survey-entity events are excluded: the wizard fires them before the report
   * exists, so they can only ever produce the same "—".
   *
   * After the response, because these arrive from a tab the reader is still
   * sitting in (and, at the end of a sitting, possibly one they are closing). A
   * Slack round-trip must not be in front of that.
   */
  if (entityTypeFor(event_type) !== "survey" && !LEFT_TO_THE_PRICE_PAGE.has(event_type)) {
    /**
     * Two buckets, both keyed on the SUBMISSION and deliberately not on the IP —
     * the thing worth protecting is the one Slack message.
     *
     * A milestone keeps its own hourly slot per event type. That slot is what
     * makes a quiet reader visible: they produce no scrolls and no clicks, so
     * their 1/5/10-minute heartbeats are the only evidence that time is passing,
     * and a shared bucket would let ordinary chatter swallow them.
     *
     * Everything else shares one slot every five minutes. That bounds a chatty
     * page (scroll depth alone fires four times) at twelve edits an hour while
     * still letting the LAST thing a reader does land in Slack, which is what
     * makes the final number true. Without a bound, every repeat would rewrite
     * the message — nothing downstream dedupes, there is no uniqueness on
     * (submission_id, event_type), the insert above is a bare INSERT, and an
     * anonymous caller holding only a CSRF cookie (which any request mints)
     * could drive `chat.update` past its Tier 3 budget against guessed
     * sequential ids.
     */
    // An email return keeps a slot of its own too: it lands with the open's burst
    // (report_viewed and friends), whose shared slot would otherwise swallow the one
    // refresh that names it.
    const isMilestone = OWN_SLOT_EVENTS.has(event_type) || event_type === "email_return";
    const fresh = await checkRateLimit(
      isMilestone ? `${submission_id}:${event_type}` : String(submission_id),
      isMilestone
        ? { bucket: "journey-dwell-refresh", limit: 1, windowMs: 3_600_000 }
        : { bucket: "journey-activity-refresh", limit: 1, windowMs: 300_000 }
    );
    if (fresh.allowed) {
      scheduleAfterResponse("journey-dwell-refresh", () => refreshJourneyDetail(submission_id));
    }
  }

  return new NextResponse(null, { status: 204 });
}
