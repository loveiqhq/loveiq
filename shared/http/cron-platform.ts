/**
 * Which hosting platform may run scheduled crons right now (Azure move, 30 Nov 2026).
 *
 * While both Vercel and Azure serve the same database, every scheduled cron must run on exactly
 * ONE of them: `isProdCronHost()` cannot tell them apart (both bake the production site URL),
 * and some crons have no other guard against a second run (start-github-jobs dispatches every
 * workflow again, invite-reminders resends without Redis). Two system flags decide it:
 *
 *   crons_on_vercel — default ON  (no row needed: today's behaviour)
 *   crons_on_azure  — default OFF (no row needed: Azure stays quiet until the cutover)
 *   crons_on_aws    — the old name for crons_on_azure, still honoured until the flag is flipped;
 *                     delete it after cutover. The flags are free-text keys in system_flags
 *                     (no CHECK constraint), so no migration is needed.
 *
 * Cutover is one SQL statement, effective everywhere within the flags' 30 s cache:
 *   UPDATE system_flags SET enabled = (key = 'crons_on_azure') WHERE key IN ('crons_on_vercel', 'crons_on_azure');
 * (insert the two rows first, ON CONFLICT DO NOTHING if they are missing). Rollback flips them back.
 *
 * When the flags can't be read, each platform falls back to its default, so only Vercel runs:
 * never both, never neither, until the defaults change at decommission.
 *
 * Enforced once, in `proxy.ts`, for every `/api/cron/*` request, so no route needs to change.
 * Routes that GitHub Actions runs in-process (scripts/brain-cron.ts) never pass the proxy and
 * are unaffected: they only run when start-github-jobs dispatches them, which this does gate.
 */
import { isFeatureEnabled } from "@shared/flags/system-flags";

/** Vercel sets VERCEL=1 at build and run time; everywhere else (Azure, a laptop, CI) is "azure". */
export function cronPlatform(): "vercel" | "azure" {
  return process.env.VERCEL === "1" ? "vercel" : "azure";
}

/** Under /api/cron/ but started by a person, not the scheduler: never gated. */
const ON_DEMAND = new Set(["/api/cron/team-export"]);

export async function cronsAllowedHere(pathname: string): Promise<boolean> {
  if (!pathname.startsWith("/api/cron/") || ON_DEMAND.has(pathname)) return true;
  return cronPlatform() === "vercel"
    ? isFeatureEnabled("crons_on_vercel", true)
    : (await isFeatureEnabled("crons_on_azure", false)) ||
        (await isFeatureEnabled("crons_on_aws", false));
}
