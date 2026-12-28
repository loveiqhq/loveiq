/**
 * Post the journey notification, then keep it up to date as the person moves.
 *
 * The whole point is that the message in Slack stops being a snapshot of the one
 * instant a survey was submitted. At submit time only "survey done" can be true —
 * report-open, paywall, checkout and paid all read rows that do not exist yet, and
 * the pricing/paywall arms have no quote to read — so the rail was permanently
 * 1-of-5 with two arm rows permanently "Not recorded". Now each milestone edits
 * the original message.
 *
 * Every function here is best-effort and never throws: a Slack notification must
 * not be able to fail a survey submission, a report view, a checkout or a
 * payment. Callers wrap these in `scheduleAfterResponse`, so nothing here is on a
 * user's critical path either.
 *
 * Without `SLACK_BOT_TOKEN` + `SLACK_JOURNEY_CHANNEL_ID` this degrades to exactly
 * the previous behaviour: one webhook post, no updates.
 */

import { buildSubmissionJourney } from "@features/attribution/server/journey";
import { refreshReactivationPost } from "@features/attribution/server/reactivation-post";
import {
  buildJourneyMessage,
  JOURNEY_STEPS,
  type JourneyStep,
} from "@features/attribution/server/slack-journey";
import { supabaseFetch } from "@features/admin/server/supabase";
import type { SlackBlock } from "@shared/observability/slack";
import {
  isSlackBotConfigured,
  postJourneyMessage,
  updateJourneyMessage,
} from "@shared/observability/slack-bot";
import logger from "@shared/observability/logger";

const TABLE = "/rest/v1/slack_journey_message";

/**
 * The furthest step reached, as a short token stored on the row. A milestone that
 * does not advance this skips the Slack call, so re-opening a report twenty times
 * costs zero chat.update calls.
 *
 * Ordered, and compared by index — never by string. The order is the price page's journey:
 * completed < paywall < checkout < paid < report_opened, so "Report unlocked" redraws as soon
 * as a payment is followed by an open. A row from before 9 Dec 2026 keeps its token, and its
 * `report_opened` now ranks last: a price page after it waits for the next detail refresh
 * (`refreshJourneyDetail`) instead of redrawing at once.
 */
// One ordered list, shared with the rail, so the stored state and what is drawn
// can never disagree about what "further along" means.
const STATES = JOURNEY_STEPS;
export type JourneyState = JourneyStep;

export function journeyStateOf(milestones: {
  reportViewedAt: string | null;
  paywallInitiatedAt: string | null;
  checkoutStartedAt: string | null;
  purchasedAt: string | null;
}): JourneyState {
  if (milestones.reportViewedAt) return "report_opened";
  if (milestones.purchasedAt) return "paid";
  if (milestones.checkoutStartedAt) return "checkout";
  if (milestones.paywallInitiatedAt) return "paywall";
  return "completed";
}

/** The furthest of the states given, in STATES' order. A token it does not know is ignored. */
function furthestState(...states: Array<string | null | undefined>): JourneyState | undefined {
  let best = -1;
  for (const s of states) best = Math.max(best, s ? STATES.indexOf(s as JourneyState) : -1);
  return best >= 0 ? STATES.at(best) : undefined;
}

function isAdvance(from: string | null | undefined, to: JourneyState): boolean {
  const fromIdx = from ? STATES.indexOf(from as JourneyState) : -1;
  return STATES.indexOf(to) > fromIdx;
}

interface StoredMessage {
  channel: string;
  message_ts: string;
  state: string | null;
  question_count: number | null;
}

async function readStored(submissionId: number): Promise<StoredMessage | null> {
  try {
    const res = await supabaseFetch(
      `${TABLE}?survey_submission_id=eq.${submissionId}&select=channel,message_ts,state,question_count&limit=1`
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as StoredMessage[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

async function storeMessage(input: {
  submissionId: number;
  channel: string;
  ts: string;
  state: JourneyState;
  questionCount: number;
}): Promise<void> {
  try {
    await supabaseFetch(TABLE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Upsert: a resubmitted survey must replace its id, not 409. No
        // `on_conflict` needed — the conflict target IS the primary key, which is
        // what PostgREST uses by default.
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({
        survey_submission_id: input.submissionId,
        channel: input.channel,
        message_ts: input.ts,
        state: input.state,
        question_count: input.questionCount,
        updated_at: new Date().toISOString(),
      }),
    });
  } catch (err) {
    // A lost id only means the message stops updating; the post already landed.
    logger.warn({ err, submissionId: input.submissionId }, "journey-message: store failed");
  }
}

async function markState(submissionId: number, state: JourneyState): Promise<boolean> {
  try {
    const res = await supabaseFetch(`${TABLE}?survey_submission_id=eq.${submissionId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ state, updated_at: new Date().toISOString() }),
    });
    return res.ok;
  } catch (err) {
    logger.warn({ err, submissionId }, "journey-message: state update failed");
    return false;
  }
}

/**
 * Try to post via the bot so the message can be edited later.
 *
 * Returns false when the bot is not configured or the call failed, and the caller
 * then posts through the existing webhook. Deliberately takes an already-built
 * message rather than building its own: `app/api/survey/route.ts` also handles the
 * unreadable-journey fallback and the send logging, and duplicating that here is
 * how two senders drift apart.
 */
export async function tryPostJourneyViaBot(input: {
  submissionId: number;
  questionCount: number;
  message: { text: string; blocks: SlackBlock[] };
  milestones: {
    reportViewedAt: string | null;
    paywallInitiatedAt: string | null;
    checkoutStartedAt: string | null;
    purchasedAt: string | null;
  };
}): Promise<boolean> {
  if (!isSlackBotConfigured()) return false;
  try {
    const posted = await postJourneyMessage({
      text: input.message.text,
      blocks: input.message.blocks,
    });
    if (!posted) return false;
    await storeMessage({
      submissionId: input.submissionId,
      channel: posted.channel,
      ts: posted.ts,
      state: journeyStateOf(input.milestones),
      questionCount: input.questionCount,
    });
    return true;
  } catch (err) {
    logger.warn({ err, submissionId: input.submissionId }, "journey-message: bot post failed");
    return false;
  }
}

/**
 * Re-render the stored message when a DETAIL changed but the journey state did not.
 *
 * `refreshJourneyMessage` below is gated on the state advancing, which is what
 * stops twenty report opens costing twenty `chat.update` calls. Report dwell has
 * no state of its own — someone who reads for ten minutes and never reaches the
 * paywall sits at `report_opened` the entire time — so under that gate the
 * "Report time" line would stay an em dash for precisely the reader it is most
 * interesting for: engaged, and not converting.
 *
 * Safe to leave ungated on the ADVANCE check because the callers dedupe instead,
 * per submission: `/api/analytics-event` one refresh per milestone an hour and one
 * for other report activity every five minutes, `/api/report-session-end` one a
 * minute. Without that it would be one edit per event — the milestones fire once
 * per PAGE LOAD, not once per submission (the client's dedupe set is rebuilt on
 * every mount), and production already has a submission carrying 27 of these rows.
 */
export async function refreshJourneyDetail(submissionId: number): Promise<void> {
  if (!isSlackBotConfigured()) return;
  // The reader's #report-reactivations post, while under a day old, shows the same report
  // time. Alongside this redraw, never ahead of it, and awaited however this one ends
  // (no stored message included). It never rejects.
  const reactivation = refreshReactivationPost(submissionId);
  try {
    const stored = await readStored(submissionId);
    if (!stored) return;

    const journey = await buildSubmissionJourney(submissionId);
    if (!journey) return;

    /**
     * Never let the rail go backwards.
     *
     * The stored state is the furthest any caller has witnessed server-side,
     * which the data a rebuild reads may not show: the browser's events are
     * best-effort. Passing it as the floor keeps dots that are already green
     * from turning red on an edit that was only ever meant to change one line.
     *
     * It is passed alone. The rail reads every derived milestone itself, and since
     * the open ranks last (9 Dec 2026), a max with the derived state would drop a
     * stored paywall or checkout behind a derived open.
     */
    /**
     * Re-read the state HERE rather than reusing the one fetched above.
     *
     * `refreshJourneyMessage` writes its `markState` last, so an advance that
     * started after our first read can land while we are rebuilding. Using the
     * stale value would render a rail one step behind and — because our write
     * goes out afterwards — overwrite the advance that had just greened it, which
     * that refresh can never undo (`isAdvance` is false once the state matches).
     * Cheap: one extra read on a path that already makes six.
     */
    const latest = (await readStored(submissionId)) ?? stored;
    const floor = furthestState(latest.state);

    const message = buildJourneyMessage(journey, {
      kind: "survey_completed",
      // Reuse the stored count — it is not derivable here, and rendering 0 would
      // silently downgrade the notification text on every dwell update.
      questionCount: stored.question_count ?? 0,
      reachedFloor: floor,
    });

    // No `markState`: the state genuinely has not moved, and writing it back
    // would be a lie the next advance check has to reason about.
    await updateJourneyMessage({
      channel: stored.channel,
      ts: stored.message_ts,
      text: message.text,
      blocks: message.blocks,
    });
  } catch (err) {
    logger.warn({ err, submissionId }, "journey-message: detail refresh failed");
  } finally {
    await reactivation;
  }
}

/**
 * Draw a stored card again, by hand (/api/cron/journey-backfill), once what a dot means has
 * changed. The stored step is the floor only for a checkout or a payment: a checkout opened at
 * the price page has no other record. The other steps are in the data (the paywall since 6 Sep
 * 2026), which tells a crawler's visit from a person's; the stored step could be either's.
 *
 * False when there is no card or no journey, or a read, Slack's edit or the stored step failed.
 */
export async function redrawJourneyMessage(submissionId: number): Promise<boolean> {
  try {
    const stored = await readStored(submissionId);
    if (!stored) return false;
    const journey = await buildSubmissionJourney(submissionId, { strict: true });
    if (!journey) return false;

    const floor = stored.state === "checkout" || stored.state === "paid" ? stored.state : undefined;
    const message = buildJourneyMessage(journey, {
      kind: "survey_completed",
      questionCount: stored.question_count ?? 0,
      reachedFloor: floor,
    });
    const ok = await updateJourneyMessage({
      channel: stored.channel,
      ts: stored.message_ts,
      text: message.text,
      blocks: message.blocks,
    });
    const derived = journeyStateOf(journey.milestones);
    return ok && (await markState(submissionId, furthestState(derived, floor) ?? derived));
  } catch (err) {
    logger.warn({ err, submissionId }, "journey-message: redraw failed");
    return false;
  }
}

/**
 * Re-render the stored message for a submission whose journey has moved on.
 *
 * No-ops when: the bot is not configured, no message was stored (posted before
 * this shipped, or posted via webhook), or the journey has not actually advanced
 * past what is already on screen.
 */
export async function refreshJourneyMessage(
  submissionId: number,
  /**
   * The step the CALLER just witnessed server-side. Required, because deriving it
   * is not reliable: `reportViewedAt` and `paywallInitiatedAt` come from
   * `analytics_event`, which is consent-gated, so a reader who declined analytics
   * looks like they never opened the report. The first version of this derived
   * the state and therefore never advanced past "completed" for those readers —
   * the update silently no-opped.
   */
  witnessed: JourneyState,
  /** Off for the one look again a payment's redraw takes (below), so it never loops. */
  recheck = true
): Promise<void> {
  if (!isSlackBotConfigured()) return;
  // The reader's #report-reactivations post carries the same rail (reactivation-post.ts):
  // redrawn alongside, awaited however this one ends. It never rejects.
  const reactivation = refreshReactivationPost(submissionId, witnessed);
  try {
    const stored = await readStored(submissionId);
    if (!stored) return;

    const journey = await buildSubmissionJourney(submissionId);
    if (!journey) return;

    // Whichever is further along: what the data shows, or what the caller saw.
    const derived = journeyStateOf(journey.milestones);
    const state = STATES.indexOf(witnessed) > STATES.indexOf(derived) ? witnessed : derived;
    // A payment always redraws: the rail may already read Paid (the EUR 1.99 unlock), but
    // the funnel line's "Paid €…" has to take the next one too. Payments are few, so this
    // costs a handful of edits, not the twenty report opens the advance check exists for.
    if (!isAdvance(stored.state, state) && witnessed !== "paid") return;
    // A payment's redraw can come behind what is drawn, since the open ranks above it: it
    // keeps the stored step, so neither the rail nor the row moves back.
    const drawn = furthestState(state, stored.state) ?? state;

    // Rebuilt from source, so the arms that were unknowable at submit time
    // (pricing needs a quote to exist) fill themselves in on the first update.
    const message = buildJourneyMessage(journey, {
      kind: "survey_completed",
      // Keep the original framing so the message stays recognisable in
      // scrollback rather than mutating into a different-looking post — and
      // reuse the STORED question count, which is not derivable here. Rendering
      // 0 would silently downgrade "59 questions in 12 min" on the first update.
      questionCount: stored.question_count ?? 0,
      // Fill the rail up to what the server witnessed, so a gap in the browser's
      // events cannot render a step hollow that we know was reached.
      reachedFloor: drawn,
    });

    const ok = await updateJourneyMessage({
      channel: stored.channel,
      ts: stored.message_ts,
      text: message.text,
      blocks: message.blocks,
    });
    if (ok) await markState(submissionId, drawn);
    if (ok && recheck && witnessed === "paid") {
      // A payment's redraw and the report's open come a few hundred milliseconds apart, and
      // this one may have read before the open existed while the report's own redraw drew it.
      // Once more from the data as it is now, so a step reached meanwhile is never drawn over.
      const now = await buildSubmissionJourney(submissionId);
      const reached = now ? journeyStateOf(now.milestones) : null;
      if (reached && isAdvance(drawn, reached)) {
        await refreshJourneyMessage(submissionId, reached, false);
      }
    }
  } catch (err) {
    logger.warn({ err, submissionId }, "journey-message: refresh failed");
  } finally {
    await reactivation;
  }
}
