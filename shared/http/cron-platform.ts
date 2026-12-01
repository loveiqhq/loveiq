/**
 * Which hosting platform may run scheduled crons right now (AWS move, 29 Nov 2026).
 *
 * While both Vercel and AWS serve the same database, every scheduled cron must run on exactly
 * ONE of them: `isProdCronHost()` cannot tell them apart (both bake the production site URL),
 * and some crons have no other guard against a second run (start-github-jobs dispatches every
 * workflow again, invite-reminders resends without Redis). Two system flags decide it:
 *
 *   crons_on_vercel — default ON  (no row needed: today's behaviour)
 *   crons_on_aws    — default OFF (no row needed: AWS stays quiet until the cutover)
 *
 * Cutover is one SQL statement, effective everywhere within the flags' 30 s cache:
 *   UPDATE system_flags SET enabled = (key = 'crons_on_aws') WHERE key IN ('crons_on_vercel', 'crons_on_aws');
 * (insert the two rows first if they are missing). Rollback flips them back.
 *
 * When the flags can't be read, each platform falls back to its default, so only Vercel runs:
 * never both, never neither, until the defaults change at decommission.
 *
 * Enforced once, in `proxy.ts`, for every `/api/cron/*` request, so no route needs to change.
 * Routes that GitHub Actions runs in-process (scripts/brain-cron.ts) never pass the proxy and
 * are unaffected: they only run when start-github-jobs dispatches them, which this does gate.
 */
import { isFeatureEnabled } from "@shared/flags/system-flags";

/** Vercel sets VERCEL=1 at build and run time; everywhere else (AWS, a laptop, CI) is "aws". */
export function cronPlatform(): "vercel" | "aws" {
  return process.env.VERCEL === "1" ? "vercel" : "aws";
}

/** Under /api/cron/ but started by a person, not the scheduler: never gated. */
const ON_DEMAND = new Set(["/api/cron/team-export"]);

export async function cronsAllowedHere(pathname: string): Promise<boolean> {
  if (!pathname.startsWith("/api/cron/") || ON_DEMAND.has(pathname)) return true;
  return cronPlatform() === "vercel"
    ? isFeatureEnabled("crons_on_vercel", true)
    : isFeatureEnabled("crons_on_aws", false);
}
