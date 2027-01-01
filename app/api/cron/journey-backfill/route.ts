/**
 * Redraws survey cards in #incoming-surveys, by hand: `?ids=2827,2859`, the survey numbers on
 * them. What a dot means can change after a card was drawn, and a card is otherwise only drawn
 * again when its reader does something (first use: the gift's green "Paywall paid", Mark, 23 Dec
 * 2026). Safe to run twice. Its yearly schedule is there only so the platform knows the path: it
 * names no card, so it edits none.
 */

import { NextResponse } from "next/server";
import { redrawJourneyMessage } from "@features/attribution/server/journey-message";
import { isProdCronHost } from "@shared/http/is-prod-cron-host";
import { recordCronRun, verifyCronAuth } from "@shared/observability/slack-alert-dedup";
import { isSlackBotConfigured } from "@shared/observability/slack-bot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** About 2 s a card, so 120 cards or so in one run. */
export const maxDuration = 300;

/** Slack takes about 50 edits a minute. */
const PACE_MS = 1200;

export async function GET(request: Request) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!isProdCronHost()) {
    return NextResponse.json({ skipped: true, reason: "non-prod-cron-host" });
  }
  if (!isSlackBotConfigured()) {
    return NextResponse.json({ skipped: true, reason: "slack-bot-not-configured" });
  }
  const list = new URL(request.url).searchParams.get("ids");
  if (!list) return NextResponse.json({ skipped: true, reason: "no-ids" });
  const ids = list.split(",").map(Number);
  if (!ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
    return NextResponse.json({ error: "ids: survey numbers with commas." }, { status: 400 });
  }

  const startedAtMs = Date.now();
  const failed: number[] = [];
  for (const id of ids) {
    if (!(await redrawJourneyMessage(id))) failed.push(id);
    await new Promise((resolve) => setTimeout(resolve, PACE_MS));
  }
  await recordCronRun(
    "journey-backfill",
    startedAtMs,
    failed.length > 0 ? "error" : "success",
    failed.length > 0 ? `not redrawn: ${failed.join(",")}` : undefined
  );
  return NextResponse.json({ redrawn: ids.length - failed.length, failed });
}
