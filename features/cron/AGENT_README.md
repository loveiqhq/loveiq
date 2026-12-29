# features/cron

**Purpose:** Scheduled background jobs. Run on the AWS host (supercronic) with bearer-token auth (`CRON_SECRET`).

**Entry:** Routes inline at `app/api/cron/<job>/route.ts`. Tests in `tests/`.

**`vercel.json` and `brain-daily.yml` are the source of truth for WHICH of them run** — a
route on disk is not a scheduled job, and the difference has hidden a dead job before. 53
routes exist: 36 are scheduled in `vercel.json`, 8 run in GitHub Actions, 1 is started on demand
by Jarvis, and 8 do not run at all (a test in `tests/cron-stall.test.ts` keeps these lists true):

- _Product & ops_ — invite-reminders, survey-paused, nurture-sequence, unlock-feedback, initial-unlock-gift,
  email-journeys, newsletter, payment-fulfillment-sweep, anomaly-watcher, security-storm-detector,
  file-invoices, journey-backfill, ux-review, start-github-jobs, kpi-dropoff,
  kpi-weekly, mira-nudges, mira-memory, funding-sync (the Funding Radar's Sheet, Notion and emails),
  mira-session-reminders, libido-reminders (the Libido Blueprint's retake reminders), libido-emails
  (its follow-up emails)
- _Company brain_ — brain-fast, brain-ingest, brain-drive, brain-meeting-notes, brain-gmail,
  brain-notion, brain-calendar, brain-clarity, brain-crm, brain-evidence, brain-papers,
  brain-reconcile, brain-notion-reach, brain-ga4-backfill (once a year, else by hand with the
  cron bearer token: GA4's whole history after a change to its day chunks)
- _Company brain, in GitHub Actions_ (`brain-daily.yml` runs them through
  `scripts/brain-cron.ts`, because they need the `claude` binary) — brain-brief,
  brain-mine, brain-radar, brain-night-shift, brain-health, brain-slack-media, brain-funding
  (the Funding Radar's nightly scout, `features/funding`), brain-funding-audit (its monthly recall audit)
- _Started on demand by Jarvis_ (its `export_all_data` tool calls the route) — team-export

**The routes that do not run are not faults**: `purge-old-data` is deliberately off (see
CLAUDE.md, "Postponed / TODO"), and `chapter-nudge`, `deep-engagement-alert`,
`product-digest`, `tech-digest` and `table-size-digest` were retired without deleting the
code. Check `vercel.json` before assuming one of these runs; `cron_run` shows their last
real execution was July 2026. `conversion-digest` (daily) and `funnel-digest` (Mondays) stopped
on 29 Nov 2026: the team reads those numbers in AP-Analytics, so #prod-alerts keeps only alerts.

**GitHub Actions jobs are started by the AWS host's cron, and watched.** GitHub's own schedule
starts this repo's jobs 4.5 to 5.5 hours late and drops the slots that fall due meanwhile
(since its 2026-08-26 incident; an hourly cron still ran four times a day), so
`/api/cron/start-github-jobs` starts the UX verifier and the brain's embedding catch-up every
hour, probe guard, survey DB sync, health monitor and the digest audit in their morning
hours, the brain's daily jobs (`brain-daily.yml`) at theirs, and the database backup
(`db-backup.yml`) on Sundays at 03:41, through
`workflow_dispatch` with `GITHUB_DISPATCH_TOKEN` (`server/github-jobs.ts` says when). Those
workflows have no `schedule:`, so GitHub cannot start late duplicates. The verifier and the
audit record the clock's runs with `scripts/record-cron-run.mjs <name>` (their `on_time`
input), the backup records every run of main, and `server/cron-stall.ts` alerts #ops when one
goes quiet: 3 h, 26 h and 8 days, plus 3 h for the clock itself. A start GitHub refuses is an error log, which reaches #prod-alerts.
The stall test counts a GitHub job only if it is scheduled (by GitHub or the clock) and
records under that name. For a job in GitHub Actions the alert names its workflow
(`GITHUB_WORKFLOW`), because the fix is usually to start it by hand, not to debug it. Every
watched GitHub job is on the clock, and a test fails if one is left on GitHub's schedule. A brain
job skipped to save the Claude seat (`scripts/brain-budget.ts`) records `success` with a message
starting "skipped:", so the stall watcher stays quiet; the clock doesn't start it again that day.

**Belongs:** cron job handlers + their tests.

**Does NOT belong:**

- Email templates (invite reminders → `features/invite/emails/`; report-related → `features/report/server/emails/`).
- Stripe webhook (that's event-driven, not cron — `features/checkout/server/`).

## Which platform runs the crons (AWS since 3 Dec 2026)

Crons run on the AWS host (supercronic, from the schedule list in `vercel.json`). Vercel was deleted on
6 Dec 2026, so only the AWS side of the gate matters: `proxy.ts` lets a scheduled `/api/cron/*` request
through unless the `crons_on_aws` system flag is off (a pause switch, default on, so an unreadable flag
never skips a run); while it is off it answers
`200 {"skipped": true, "reason": "cron-platform-inactive"}`. `crons_on_vercel` no longer has any effect.
On-demand jobs (`/api/cron/team-export`) are never gated. A flag change takes effect within
the flags' 30 s cache. Locally they run through the server by default. See
`shared/http/cron-platform.ts`.
