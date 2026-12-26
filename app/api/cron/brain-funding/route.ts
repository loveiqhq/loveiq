import { NextResponse } from "next/server";
import { cliBinary } from "@features/brain/server/llm";
import { runScout, SCOUT_BUDGET_SEC } from "@features/funding/server/scout";
import { isProdCronHost } from "@shared/http/is-prod-cron-host";
import {
  recordCronRun,
  startCronTimer,
  verifyCronAuth,
} from "@shared/observability/slack-alert-dedup";
import logger from "@shared/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Only ever answers 503 on Vercel; the real ceiling is SCOUT_BUDGET_SEC, in GitHub Actions.
export const maxDuration = 60;

/**
 * This job's log is public (GitHub Actions of a public repository), and what this route hands back
 * is printed there. Our plans, the grid's lines and the errors' texts stay in the run's row.
 */
const numbersOnly = (counts: Record<string, unknown>): Record<string, unknown> =>
  JSON.parse(
    JSON.stringify(counts, (_key, v) => (typeof v === "string" || Array.isArray(v) ? undefined : v))
  );

/**
 * GET /api/cron/brain-funding
 *
 * The Funding Radar's nightly scout (features/funding/server/scout.ts): leads from the EU portal
 * and the Förderdatenbank, changed programme pages, the weekly write-up of what we are building,
 * and three research passes on the Team seat. Runs ONLY in GitHub Actions (`brain-daily.yml`,
 * 03:41 UTC, through scripts/brain-cron.ts), like the Night Shift. It writes funding_opportunity;
 * the hourly funding-sync publishes it to the Sheet and Notion and sends Ajna's emails.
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
        error: "BRAIN_LLM_CLI is not set: the funding scout runs in GitHub Actions only.",
      },
      { status: 503 }
    );
  }

  const startedAtMs = Date.now();
  const checkSlow = startCronTimer("brain-funding", SCOUT_BUDGET_SEC);
  let status: "success" | "error" = "success";
  let detail: string | undefined;
  try {
    const run = await runScout();
    const result = { ...run, counts: numbersOnly(run.counts) };
    if (!result.ok) status = "error";
    detail =
      JSON.stringify(result.counts).slice(0, 900) +
      (result.error ? ` error=${result.error.slice(0, 200)}` : "");
    logger.info({ ...result }, "brain-funding: done");
    return NextResponse.json({ ...result }, { status: result.ok ? 200 : 502 });
  } catch (err) {
    status = "error";
    detail = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "brain-funding failed");
    return NextResponse.json({ ok: false, error: "Internal" }, { status: 500 });
  } finally {
    await checkSlow();
    await recordCronRun("brain-funding", startedAtMs, status, detail);
  }
}
