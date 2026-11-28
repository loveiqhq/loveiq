import { NextResponse } from "next/server";
import { runSync } from "@features/funding/server/sync";
import { readVercelOidcToken } from "@shared/http/google-oauth";
import { isProdCronHost } from "@shared/http/is-prod-cron-host";
import {
  recordCronRun,
  startCronTimer,
  verifyCronAuth,
} from "@shared/observability/slack-alert-dedup";
import logger from "@shared/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Notion writes stop starting here; the rest waits for the next hour. */
const BUDGET_MS = 240_000;

/**
 * GET /api/cron/funding-sync (hourly, vercel.json)
 *
 * The Funding Radar's publish step (features/funding/server/sync.ts): Ajna's edits from the
 * Sheet and Notion in, both rewritten from funding_opportunity, then her emails (the daily one
 * between 08:00 and 20:00 Berlin, the 24-hour last calls any hour) and the Jarvis notice.
 */
export async function GET(request: Request) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!isProdCronHost()) {
    return NextResponse.json({ skipped: true, reason: "non-prod-cron-host" });
  }

  const startedAtMs = Date.now();
  const checkSlow = startCronTimer("funding-sync", 240);
  let status: "success" | "error" = "success";
  let detail: string | undefined;
  try {
    const result = await runSync({
      oidcToken: readVercelOidcToken(request),
      deadline: startedAtMs + BUDGET_MS,
    });
    if (!result.ok) status = "error";
    detail = (
      JSON.stringify(result.counts) +
      (result.errors.length ? ` errors=${result.errors.join(" | ")}` : "")
    ).slice(0, 1000);
    return NextResponse.json({ ok: result.ok, ...result.counts, errors: result.errors.length });
  } catch (err) {
    status = "error";
    detail = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "funding-sync failed");
    return NextResponse.json({ ok: false, error: "Internal" }, { status: 500 });
  } finally {
    await checkSlow();
    await recordCronRun("funding-sync", startedAtMs, status, detail);
  }
}
