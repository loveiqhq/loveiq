/**
 * GET /api/cron/anomaly-watcher
 *
 * Hourly: pulls the current anomaly snapshot (admin_alert_rule breaches +
 * health/strategy guardrails). For each RISK-severity finding, fires a single
 * Slack alert to ops, deduped per (target_key, UTC day) via slack_alert_sent.
 *
 * Watch-severity stays in the daily digest's *Alerts* section — only risk
 * earns a real-time ping.
 *
 * Also, from 07:00 Berlin: a post when ChatGPT has sent no tagged visits for longer than
 * chance explains at its usual volume (never before day 3), a weekly reminder for up
 * to 8 weeks, and one when they are back on two days, as one can be a stray link
 * (`chatgpt-gap.ts`).
 *
 * Protected by `Authorization: Bearer ${CRON_SECRET}`. Skipped on staging
 * (shares prod DB; `isProdCronHost()` gate).
 */

import { NextResponse } from "next/server";
import logger from "@shared/observability/logger";
import { describeStall, findStalledCrons } from "@features/cron/server/cron-stall";
import { notifySlack, escapeSlack } from "@shared/observability/slack";
import { isProdCronHost } from "@shared/http/is-prod-cron-host";
import {
  markSlackAlertDelivered,
  recordCronRun,
  startCronTimer,
  tryClaimSlackAlert,
  verifyCronAuth,
} from "@shared/observability/slack-alert-dedup";
import { buildAnomalySnapshot } from "@features/admin/server/alerts";
import { meetBotAlert, readLive } from "@features/admin/server/ap/meet-bot";
import { readFeatureFlag } from "@shared/flags/system-flags";
import { describeBrainHealth, readBrainHealth } from "@features/brain/server/health";
import { recordNotice } from "@features/brain/server/notice";
import { noticeJumps } from "@features/brain/server/jumps";
import { addDays } from "@features/admin/server/ap/days";
import {
  CHATGPT_LOOKBACK_DAYS,
  chatgptGap,
  chatgptGapText,
  chatgptReadFrom,
  readChatgptVisits,
  type ChatgptGap,
} from "@features/cron/server/chatgpt-gap";
import { reportingDay, reportingHour } from "@shared/time/reporting-day";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isProdCronHost()) {
    return NextResponse.json({ skipped: true, reason: "non-prod-cron-host" });
  }

  const trackDuration = startCronTimer("anomaly-watcher", 60);
  const startMs = Date.now();
  let cronError: string | undefined;

  try {
    // 7-day window matches the snapshot builder's lower clamp; the items
    // returned represent CURRENT breach state regardless of window length.
    const snapshot = await buildAnomalySnapshot(7);
    const dayKey = new Date().toISOString().slice(0, 10);

    const risks = snapshot.items.filter((item) => item.severity === "risk");
    // Cap per-run firings to avoid a Slack storm if many rules trip at once.
    // Excess are silently deferred — the next hourly run will pick them up
    // (subject to per-day dedup). Daily digest *Alerts* section still shows
    // all breaches even beyond the cap.
    const MAX_FIRINGS_PER_RUN = 10;
    const considered = risks.slice(0, MAX_FIRINGS_PER_RUN);
    const deferred = risks.length - considered.length;
    let fired = 0;
    let suppressed = 0;

    for (const item of considered) {
      const claimed = await tryClaimSlackAlert(`anomaly_realtime:${item.targetKey}`, "day", dayKey);
      if (!claimed) {
        suppressed += 1;
        continue;
      }

      const ruleSuffix =
        item.matchedRules.length > 0 ? ` (rule: ${escapeSlack(item.matchedRules[0]!.label)})` : "";
      await notifySlack({
        channel: "ops",
        kind: "anomaly_realtime",
        username: "ops_alerts",
        text: `:rotating_light: *Anomaly — ${escapeSlack(item.title)}*\n${escapeSlack(item.detail)}${ruleSuffix}\nValue: ${item.value} | Owner: ${item.ownerEmail ?? "unassigned"}`,
        context: { targetKey: item.targetKey, severity: item.severity },
      });
      /**
       * THE SAME FINDING, WRITTEN WHERE THE TEAM ACTUALLY READS.
       *
       * This alert has always gone to Slack, which does not reach anyone working in
       * claude.ai. A second SINK beside the post, never a second computation: two jobs
       * deciding independently what moved would be two sources of truth about one week.
       * Never allowed to fail the alert — `recordNotice` swallows its own errors.
       */
      await recordNotice({
        headline: `Anomaly: ${item.title}`,
        detail: `${item.detail}\nValue: ${item.value}. Owner: ${item.ownerEmail ?? "unassigned"}.`,
        kind: "anomaly-watcher",
        evidence: item.matchedRules.length
          ? `Matched rule: ${item.matchedRules[0]!.label}`
          : undefined,
      });
      await markSlackAlertDelivered(`anomaly_realtime:${item.targetKey}`, "day", dayKey);
      fired += 1;
    }

    /**
     * Watch the OTHER crons from out here. A cron that is never invoked writes no
     * `cron_run` row and alerts from inside its own route body, so it cannot
     * report its own absence — only a job that is definitely running can.
     */
    let stalled = 0;
    try {
      stalled = await alertOnStalledCrons(dayKey);
    } catch (err) {
      // The watchdog is SECONDARY to this cron's real job. If it throws, the
      // anomaly alerts must still go out — a monitoring add-on that can take down
      // the thing it was bolted onto is worse than no monitoring.
      logger.error({ err }, "anomaly-watcher: cron stall check failed");
    }

    // Jarvis, the Meet bot, from outside the Mac Studio it runs on (20 Dec): once a day each
    try {
      await alertOnMeetBot(dayKey);
    } catch (err) {
      logger.error({ err }, "anomaly-watcher: Meet bot check failed");
    }

    /**
     * Yesterday's unusual numbers, explained, as a notice Jarvis serves in Claude. No Slack
     * post: `noticeJumps` is the Claude-side half, and it only writes between 07:00 and 11:00
     * UTC. Secondary to this cron's real job, like the watchdogs around it.
     */
    let jumps = 0;
    try {
      jumps = await noticeJumps(new Date(), recordNotice);
    } catch (err) {
      logger.error({ err }, "anomaly-watcher: the number-jump scan failed");
    }

    /**
     * And watch the brain from out here too, for the same reason.
     *
     * MCP on claude.ai and in the terminal is the surface people use, and every call
     * it serves has been recorded in `brain_query` since 2026-09-06 while nothing read
     * the table. This is that read: an outage, a tool throwing, or searches coming
     * back empty. Silent otherwise -- see `describeBrainHealth`.
     */
    let brain: string | null = null;
    try {
      const health = await readBrainHealth();
      brain = health && describeBrainHealth(health);
      if (brain && (await tryClaimSlackAlert("brain_health", "day", dayKey))) {
        await notifySlack({
          channel: "ops",
          kind: "brain_health",
          username: "ops_alerts",
          text: `:brain: *Brain* — ${escapeSlack(brain)}`,
          context: { ...health },
        });
        await recordNotice({
          headline: `The brain's own health: ${brain.slice(0, 160)}`,
          detail: brain,
          kind: "anomaly-watcher",
        });
        await markSlackAlertDelivered("brain_health", "day", dayKey);
      }
    } catch (err) {
      logger.error({ err }, "anomaly-watcher: brain health check failed");
    }

    /**
     * ChatGPT going quiet, from our own visit log. From 7 to 14 Oct 2026 its links carried no
     * tag for eight days, and we only found out a week later. Secondary, like the watchdogs above.
     */
    let chatgpt: ChatgptGap | null = null;
    try {
      chatgpt = await alertOnChatgptGap(new Date());
    } catch (err) {
      logger.error({ err }, "anomaly-watcher: the ChatGPT visit check failed");
    }

    return NextResponse.json({
      ok: true,
      day: dayKey,
      riskItems: risks.length,
      fired,
      suppressed,
      deferred,
      stalled,
      jumps,
      brain,
      chatgpt,
    });
  } catch (err) {
    logger.error({ err }, "anomaly-watcher cron failed");
    cronError = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: "Internal" }, { status: 500 });
  } finally {
    await trackDuration();
    await recordCronRun("anomaly-watcher", startMs, cronError ? "error" : "success", cronError);
  }
}

/** From this hour in Berlin, so the post lands when the team starts work. */
const CHATGPT_FROM_HOUR = 7;

/**
 * Judges yesterday (Berlin), the last whole day. Each step of a quiet run (the first post,
 * each weekly reminder, the comeback) is claimed once by its own key, so a post a run missed
 * (a failed read, a run that never got this far) goes out on a later run instead. A Slack post
 * that fails is kept for a manual replay (notifySlack) and not retried.
 */
async function alertOnChatgptGap(now: Date): Promise<ChatgptGap | null> {
  if (reportingHour(now) < CHATGPT_FROM_HOUR) return null;
  const day = addDays(reportingDay(now), -1);
  const since = addDays(day, 1 - CHATGPT_LOOKBACK_DAYS);
  const gap = chatgptGap(await readChatgptVisits(chatgptReadFrom(since), day), day, since);
  logger.info({ ...gap }, "anomaly-watcher: ChatGPT visits judged");

  const text = chatgptGapText(gap);
  if (!text || !gap.key || !(await tryClaimSlackAlert("chatgpt_gap", "quiet_run", gap.key)))
    return gap;
  await notifySlack({
    channel: "ops",
    kind: "chatgpt_gap",
    username: "ops_alerts",
    text: `:robot_face: *${text.headline}*${text.body ? `\n${text.body}` : ""}`,
    context: { ...gap },
  });
  await recordNotice({ headline: text.headline, detail: text.body, kind: "anomaly-watcher" });
  await markSlackAlertDelivered("chatgpt_gap", "quiet_run", gap.key);
  return gap;
}

/** #ops hears once a day when the Meet bot has gone quiet or reports it is stuck. */
async function alertOnMeetBot(dayKey: string): Promise<void> {
  const alert = meetBotAlert(await readLive(new Date()), await readFeatureFlag("meet_bot", true));
  if (!alert || !(await tryClaimSlackAlert(`meet_bot:${alert.kind}`, "day", dayKey))) return;
  await notifySlack({
    channel: "ops",
    kind: "meet_bot",
    username: "ops_alerts",
    text: `:robot_face: ${escapeSlack(alert.text)}`,
    context: { kind: alert.kind },
  });
  await markSlackAlertDelivered(`meet_bot:${alert.kind}`, "day", dayKey);
}

/** Alerts once per cron per day for anything that has stopped firing. */
async function alertOnStalledCrons(dayKey: string): Promise<number> {
  let stalled = 0;
  for (const s of await findStalledCrons()) {
    const claimed = await tryClaimSlackAlert(`cron_stalled:${s.cron}`, "day", dayKey);
    if (!claimed) continue;
    await notifySlack({
      channel: "ops",
      kind: "cron_stalled",
      username: "ops_alerts",
      text: `:alarm_clock: *Cron not firing* — ${escapeSlack(describeStall(s))}`,
      context: { cron: s.cron, lastRunAt: s.lastRunAt, ageMs: s.ageMs },
    });
    await markSlackAlertDelivered(`cron_stalled:${s.cron}`, "day", dayKey);
    stalled += 1;
  }
  return stalled;
}
