import { NextResponse } from "next/server";
import { cliBinary } from "@features/brain/server/llm";
import { runAudit, AUDIT_BUDGET_SEC } from "@features/funding/server/scout";
import { isProdCronHost } from "@shared/http/is-prod-cron-host";
import {
  recordCronRun,
  startCronTimer,
  verifyCronAuth,
} from "@shared/observability/slack-alert-dedup";
import logger from "@shared/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Only ever answers 503 on Vercel; the real ceiling is AUDIT_BUDGET_SEC, in GitHub Actions.
export const maxDuration = 60;

/**
 * GET /api/cron/brain-funding-audit
 *
 * The Funding Radar's monthly recall audit (features/funding/server/scout.ts runAudit): every
 * broad area searched from scratch, WITHOUT the radar's list, then compared with it. What the
 * radar lacked becomes a row (and is announced to Ajna as new), and the funder pages it came
 * from join the sources read every night. Runs ONLY in GitHub Actions (`brain-daily.yml`, on the
 * 1st of the month at 04:41 UTC, through scripts/brain-cron.ts), on Sonnet.
 */
export async function GET(request: Request) {
  if (!verifyCronAuth(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!isProdCronHost()) {
    return NextResponse.json({ skipped: true, reason: "non-prod-cron-host" });
  }
  if (!cliBinary()) {
    return NextResponse.json(
      {
        ok: false,
        error: "BRAIN_LLM_CLI is not set: the funding audit runs in GitHub Actions only.",
      },
      { status: 503 }
    );
  }

  const startedAtMs = Date.now();
  const checkSlow = startCronTimer("brain-funding-audit", AUDIT_BUDGET_SEC);
  let status: "success" | "error" = "success";
  let detail: string | undefined;
  try {
    const result = await runAudit();
    if (!result.ok) status = "error";
    detail =
      JSON.stringify(result.counts).slice(0, 900) +
      (result.error ? ` error=${result.error.slice(0, 200)}` : "");
    logger.info({ ...result }, "brain-funding-audit: done");
    return NextResponse.json({ ...result }, { status: result.ok ? 200 : 502 });
  } catch (err) {
    status = "error";
    detail = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "brain-funding-audit failed");
    return NextResponse.json({ ok: false, error: "Internal" }, { status: 500 });
  } finally {
    await checkSlow();
    await recordCronRun("brain-funding-audit", startedAtMs, status, detail);
  }
}
