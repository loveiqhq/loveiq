/**
 * Whether a scheduled cron may run now.
 *
 * Built for the AWS move (29 Nov 2026), while Vercel and AWS served the same database and every
 * cron had to run on exactly one of them. Vercel was deleted on 6 Dec 2026, so the only flag left
 * is `crons_on_aws`, a pause switch for every scheduled cron. It defaults to ON: when the flags
 * can't be read the crons run (and fail loudly if the database is down) instead of skipping
 * silently. `crons_on_vercel` is ignored. Pause with one SQL statement, effective within the
 * flags' 30 s cache: UPDATE system_flags SET enabled = false WHERE key = 'crons_on_aws';
 *
 * Enforced once, in `proxy.ts`, for every `/api/cron/*` request, so no route needs to change.
 * Routes that GitHub Actions runs in-process (scripts/brain-cron.ts) never pass the proxy and
 * are unaffected: they only run when start-github-jobs dispatches them, which this does gate.
 */
import { isFeatureEnabled } from "@shared/flags/system-flags";

/** Under /api/cron/ but started by a person, not the scheduler: never gated. */
const ON_DEMAND = new Set(["/api/cron/team-export"]);

export async function cronsAllowedHere(pathname: string): Promise<boolean> {
  if (!pathname.startsWith("/api/cron/") || ON_DEMAND.has(pathname)) return true;
  return isFeatureEnabled("crons_on_aws", true);
}
