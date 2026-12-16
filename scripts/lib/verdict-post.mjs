/**
 * Where the verifier's verdicts go: #prod-alerts, through its webhook, beside the UX
 * review's daily summary and Monday's scorecard.
 *
 * They used to be replies in the reader's thread in #incoming-surveys, and the people
 * who read that channel found them noise (Marcus, 11 Dec 2026). The summary left for
 * #prod-alerts on 12 Dec and the verdicts followed on 14 Dec. A verdict no longer sits
 * under the reader's message, so it carries a link back to it: the survey entry is
 * where the device, the funnel and the recording are.
 *
 * Kept out of verify-ux-findings.mjs, which runs on import, so it can be tested.
 */

/** Long enough for Slack on a bad day, short enough not to hold up the run. */
const PERMALINK_TIMEOUT_MS = 5000;

/** The verdict, then which reader it is about. */
export function verdictWithEntry(verdict, { id, permalink }) {
  const entry = permalink ? `<${permalink}|#${id}>` : `#${id}`;
  return `${verdict}\nUX review · survey submission ${entry}`;
}

/**
 * Posts as "ux_review", the name the daily summary posts under, so the channel shows the
 * whole UX review as one sender.
 *
 * Throws when Slack refuses (a webhook answers "ok" with 200, and a reason such as
 * `no_service` or `invalid_payload` otherwise), so the caller leaves the claim open and the
 * next run retries: the verdict still has to reach a person.
 */
export async function postVerdict(webhookUrl, text) {
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // No link previews: Slack unfurls an app's links by default, and this one is the reader's
    // message in #incoming-surveys, which a preview would copy into #prod-alerts. The other posts
    // that link it (shared/observability/slack-bot.ts) turn them off too.
    body: JSON.stringify({ text, username: "ux_review", unfurl_links: false, unfurl_media: false }),
  });
  if (!res.ok) {
    throw new Error(`slack: ${res.status} ${(await res.text()).slice(0, 100)}`);
  }
}

/**
 * The reader's message in #incoming-surveys, as a link, or null.
 *
 * `channel` is the one the message was posted in (`slack_journey_message.channel`),
 * whatever the setting says now, as the journey's other callers do: chat.getPermalink
 * needs that channel's id.
 *
 * Null rather than a throw: a missing link must not stop the verdict itself from reaching
 * #prod-alerts, which still names the submission. Logged, so verdicts arriving without links
 * say why. A GET with the arguments in the query, because chat.getPermalink reads form
 * arguments only and ignores a JSON body (shared/observability/slack-bot.ts does the same),
 * and a timeout, so a slow Slack cannot hold up the run.
 */
export async function entryPermalink({ token, channel, ts, timeoutMs = PERMALINK_TIMEOUT_MS }) {
  try {
    const query = new URLSearchParams({ channel, message_ts: ts });
    const res = await fetch(`https://slack.com/api/chat.getPermalink?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = await res.json().catch(() => null);
    if (json?.ok === true && typeof json.permalink === "string") return json.permalink;
    console.log(`  (no link to the survey entry: ${json?.error ?? `HTTP ${res.status}`})`);
    return null;
  } catch (err) {
    const why = err?.name === "TimeoutError" ? "timed out" : String(err?.message ?? err);
    console.log(`  (no link to the survey entry: ${why})`);
    return null;
  }
}
