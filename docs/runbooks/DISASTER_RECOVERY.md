# Disaster Recovery — LoveIQ Web

<!-- cspell:ignore pooler pgdump bypassrls sqzxwvwbsdgyxrlvvtye awfmcvpezgimfvaylcpp GOTRUE -->

> Owner: Eman + on-call. Source of truth for "the database is broken, what now."

This document covers database recovery (AWS RDS since 4 Dec 2026), production rollback, and the
quarterly restore drill. For per-migration backout SQL, see [MIGRATION_ROLLBACK.md](./MIGRATION_ROLLBACK.md).

## Quick reference

| Scenario                    | First action                                                   | Time-to-recover (target) |
| --------------------------- | -------------------------------------------------------------- | ------------------------ |
| Bad migration in prod       | Apply matching `supabase/rollbacks/*.sql`                      | < 15 min                 |
| Bad code deploy             | Roll back to the previous release (§2)                         | < 5 min                  |
| Data corruption (1 table)   | Point-in-time restore to a new instance, copy the table back   | < 60 min                 |
| Catastrophic loss (full DB) | Point-in-time restore; RDS gone: weekly copy (§1)              | < 4 h                    |
| Wrong nurture email sent    | `PATCH /api/admin/system-flags` set `nurture_sequence=false`   | < 1 min                  |
| Survey contamination        | `PATCH /api/admin/system-flags` set `survey_submissions=false` | < 1 min                  |

## 1. Where backups live

There are two, and they fail in different ways.

### RDS point-in-time restore (inside AWS)

Each stage's database is an RDS PostgreSQL 17 instance (`infra/lib/data-stack.ts`). RDS keeps
point-in-time restore for 14 days on prod and 7 on staging. A point-in-time restore always makes
a **new instance**; the running one is not touched. The app's services (PostgREST, GoTrue) reach
the database by an endpoint kept in the stage's app secret (see "Use the new instance" below), so
using the new instance means changing that endpoint there.

- Prod has deletion protection and leaves a snapshot if the instance is removed (`infra/README.md`).
- They live in the same AWS account as the instance, so they are lost with it. The weekly copy
  below is the one kept apart.
- A point-in-time restore carries the old instance's roles, schemas and data. Only a new
  instance built from a dump needs `infra/db/bootstrap.sql` first (below).

### The weekly copy outside the database

`.github/workflows/db-backup.yml`, since 2026-10-29.

- **What:** `pg_dump --format=custom` of the `public` schema (every table, row, function,
  view and policy), `supabase_migrations` (which migrations are applied) and `auth` (sign-in accounts). Beside each copy,
  a small `.cron.sql` file holds the live pg_cron jobs as `cron.schedule(...)` statements:
  the restored migration history would otherwise stop the migrations from recreating them.
- **Sign-in accounts:** `auth` is in the copy since the move to RDS: staff (the team account
  `ap-team@loveiq.org`, signed in with the team password through GoTrue), Jarvis and Mira's users.
  `mira_user.id` IS the sign-in id (`mira_user_id_fkey` → `auth.users`), so load `auth` before
  GoTrue starts and never truncate `auth.users` (see the restore below).
- **When:** Sundays at 03:41 UTC, started by `/api/cron/start-github-jobs`. Every dump is first restored into
  an empty Postgres 17 with pgvector, and the run fails if a table or its rows are missing.
- **Where:** the Vercel Blob store `loveiq-db-backups` (`store_su8rg2sP8Aia8d5P`): private,
  Frankfurt (fra1), connected to no Vercel project. Vercel is retired on 17 Dec 2026, so the
  copies must move to S3 before then (below). Each copy is
  `db/<UTC time>_run-<GitHub run id>.pgdump.age`, about 126 MB.
- **Locked:** encrypted with [age](https://age-encryption.org) to the public key in the
  workflow. **The private key is only in Eman's macOS Keychain ("LoveIQ DB backup key (age)")
  and his password manager. Without it no copy can be opened.**
- **Second copy in AWS S3 (planned before 17 Dec 2026):** when the GitHub repository **variables**
  `AWS_BACKUP_ROLE_ARN` (IAM role the workflow assumes through GitHub OIDC, PutObject only) and
  `AWS_BACKUP_BUCKET` (bucket in the AWS backup account, eu-central-1, Object Lock) are set, each
  run also uploads the same `.pgdump.age` and `.cron.sql` to `s3://<bucket>/db/` with a SHA-256
  checksum. Unset, the step is skipped. Once set, a failed upload fails the run. Nothing is pruned
  by the workflow: the bucket's lifecycle rule expires copies (30 days, same reason as below).
  Fetch one with `aws s3 cp s3://<bucket>/db/<name> .` instead of step 1's curl; the key is the same.
- **Kept 30 days** (four or five copies), because the privacy policy (§9) keeps a deleted
  account's data for at most 30 days. So a copy is at most a week old, and the oldest is a
  month old.
- **Watched:** a failed run posts to the brain channel. A week and a day without a run alerts
  the ops channel (the stall watchdog). Each run checks that the copy of every successful run
  in the last 28 days is still stored, because the token that stores a copy can also delete one.
- **Access:** the login `loveiq_backup` (read-only through `pg_read_all_data`, `BYPASSRLS` so
  pg_dump sees every row) reaches RDS through an SSM port forward: role `loveiq-prod-db-backup`
  may start only the session document `LoveIQ-DbTunnel-prod`, which reaches the RDS endpoint on
  port 5432 and nothing else. GitHub variables `AWS_DB_BACKUP_ROLE_ARN` and `AWS_DB_BACKUP_HOST_ID`
  name the role and the prod host. GitHub secrets: `BACKUP_DATABASE_URL` (`loveiq_backup` at
  `127.0.0.1:15432`) and `BACKUP_BLOB_READ_WRITE_TOKEN`; the store token is also in the
  Keychain ("LoveIQ DB backup Blob token"). Rotation: `docs/runbooks/SECURITY.md`.

### Restore after losing the database

**1. Point-in-time restore first.** If the data was good at some moment inside the window (prod
14 days, staging 7), restore RDS to that moment. It makes a new instance (above). Take the
instance's endpoint, then follow "Use the new instance" below.

**2. Otherwise, the weekly copy into a new RDS instance.** Only if point-in-time restore cannot
help: the instance and its snapshot are gone, or the bad data is older than the window. The drill
of 29 Oct 2026 (§6) proved a restore against Supabase. On RDS the steps below follow
`infra/db/README.md`, "A new instance", and have not been drilled yet.

You need [age](https://github.com/FiloSottile/age/releases), the PostgreSQL 17 client tools
(Postgres.app has them) and AWS access to the stage's host (for the SSM port forward).

```bash
# 1. Pick a copy, then download it. Use curl: `vercel blob get` once saved a truncated file
#    and still printed "Success!". age refuses a damaged file, so a bad download cannot slip by.
export BLOB_READ_WRITE_TOKEN="$(security find-generic-password -s 'LoveIQ DB backup Blob token' -w)"
vercel blob list --prefix db/
COPY=db/<UTC time>_run-<id>
for f in pgdump.age cron.sql; do
  curl -fsS -H "Authorization: Bearer $BLOB_READ_WRITE_TOKEN" -o "copy.$f" \
    "https://su8rg2sp8aia8d5p.private.blob.vercel-storage.com/$COPY.$f"
done

# 2. Decrypt with the private key, straight from the Keychain (no key file on disk).
security find-generic-password -s 'LoveIQ DB backup key (age)' -w \
  | age -d -i - -o copy.pgdump copy.pgdump.age
```

Then:

1. Create the new RDS instance with the CDK Data stack (`infra/README.md`; read `cdk diff` first,
   a replaced database shows as `[-]` plus `[+]`). Reach it with the SSM port forward in
   `infra/db/README.md`, "Connect".
2. Run `infra/db/bootstrap.sql` as `loveiq_admin` (roles, extensions, the schema-reload trigger).
   It sets no login passwords. Setting them from Parameter Store is not written down in the repo:
   not set up yet as a runbook step.
3. Restore the schema from `copy.pgdump` (`public`, `auth`, `supabase_migrations`) with
   `pg_restore`. One error, `schema "public" already exists`, is expected.
4. Load the `auth` data **before GoTrue ever starts**, with
   `PGOPTIONS="-c session_replication_role=replica"`. GoTrue on an auth schema whose
   `schema_migrations` is empty re-runs old migrations and damages it. Then load the other data.
5. Recreate the pg_cron jobs from `copy.cron.sql` (three jobs, as before).

Never `TRUNCATE auth.users … CASCADE`: `mira_user.id` references it, so the cascade empties every
`mira_*` table. The exact `pg_restore` options for RDS are not written down yet: not set up yet.

**3. Use the new instance.** The stage's app parameters (`/loveiq/<stage>/app/`, AWS SSM Parameter Store) hold the
database addresses in keys starting `HOST_`, which configure the host: `HOST_PGRST_DB_URI`
(PostgREST), `HOST_GOTRUE_DB_DATABASE_URL` (GoTrue) and, on prod, `HOST_POSTHOG_RELAY_DB_HOST`.
Point them at the new endpoint, then run "Deploy (AWS)" so the host renders them again
(`infra/host/README.md`). Check the stage's `/api/health`. Also:

- The backup tunnel document `LoveIQ-DbTunnel-prod` reaches the endpoint the CDK stack knows. A
  new instance made outside CDK is not reached by it: check `infra/lib/ci-stack.ts` before the next
  Sunday.
- `bootstrap.sql` creates the role `loveiq_backup`. Set its password and update the GitHub secret
  `BACKUP_DATABASE_URL`, or next Sunday's backup fails (rotation: `docs/runbooks/SECURITY.md`).
- Re-apply deletion requests that came in after the copy was taken (hello@ inbox): the restored
  `data_subject_request_log` only knows the earlier ones.
- `bootstrap.sql` also creates `posthog_readonly` and `claude_readonly`; their passwords need
  setting again if PostHog or Claude needs them.
- Delete `copy.pgdump` when done: it is every customer's data, unencrypted.

**Not on Eman's Mac** (the Keychain is only there): take the private key from his password
manager into a file and decrypt with `age -d -i key.txt -o copy.pgdump copy.pgdump.age`, then
delete `key.txt`. Take the store token from Vercel (Storage → `loveiq-db-backups`) while Vercel
still exists. After 17 Dec 2026 the copies come from S3 (`aws s3 cp s3://<bucket>/db/<name> .`).

## 2. Production rollback

Production runs on AWS. Vercel's projects `loveiq-web` and `loveiq-staging` are paused and are
**not** a fallback: do not point DNS back at them.

The host keeps the previous release (`/opt/loveiq/state/previous`). Roll back to it by running
`deploy.sh rollback` on the host through the stage's SSM deploy document `LoveIQ-Deploy-<stage>`
(parameter `Action=rollback`; `infra/host/README.md`, "Deploy / rollback"). The same blue/green
switch as a deploy runs, with no rebuild. There is no GitHub button for it: not set up yet.

To go further back than the previous release, revert the bad change on `main` and run "Deploy (AWS)"
(Actions → Deploy (AWS) → stage `production`; it needs `aws-production` approval). Production
always builds the commit of `main` that the workflow runs from, so it cannot be pointed at an old commit.

DB schema is **not** rolled back by any code rollback — for that, see [MIGRATION_ROLLBACK.md](./MIGRATION_ROLLBACK.md).

## 3. Kill switches (instant feature disable)

Four flags in `system_flags` table. Toggle with curl (there is no screen for them):

```bash
curl -X PATCH https://loveiq.org/api/admin/system-flags \
  -H "Cookie: <admin-session>" \
  -H "X-CSRF-Token: <csrf>" \
  -H "Content-Type: application/json" \
  -d '{"key":"survey_submissions","enabled":false}'
```

| Flag                      | Effect when disabled                                                                                                                                                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `survey_submissions`      | `/api/survey` and `/api/survey-partial` return 503                                                                                                                                                                                                          |
| `nurture_sequence`        | `/api/cron/nurture-sequence` exits early                                                                                                                                                                                                                    |
| `report_paywall_enforced` | `/api/report` serves every owner report as `all_reports` (fully unlocked) — emergency comp-everyone switch (e.g. Stripe outage). Share-link viewers keep their gift view. Fail-secure: stays enforced if the flag row is absent or Supabase is unreachable. |
| `pay_to_start_checkout`   | Pay to start retired: `/api/stripe/pay-to-start` sells nothing and `proxy.ts` sends both offer pages to `/survey` (307, query kept); buyers keep the status page, continue link and `?continue=` pages. An open Stripe checkout is honoured. Fails open.    |

Propagation: up to 30 s across all app instances (in-process cache TTL).

## 4. Data corruption — single table

1. Get the known-good rows from before the corruption: use point-in-time restore to a moment
   before it, as a **new RDS instance** (§1; the running one is untouched), or, if it is older
   than the window (prod 14 days, staging 7), decrypt a weekly copy (§1) and restore just that
   table into a scratch database: `pg_restore --data-only --table=<table> -d <scratch> copy.pgdump`.
2. From the live DB, take a temporary dump of the affected table:
   `pg_dump --table=<table> --data-only > affected.sql`
3. From the restored copy, dump the known-good rows:
   `pg_dump --table=<table> --data-only > recovered.sql`
4. Diff, decide which rows to replace, apply via psql.
5. Delete the restored instance or scratch database, and any decrypted copy.

## 5. Catastrophic loss — full DB

If the RDS instance is destroyed or unreachable for an extended outage:

1. **Communicate**: post incident to ops Slack.
2. **Flip kill switches**: set `survey_submissions=false` (via admin) **only** if a
   read-replica is responsive. If write path is dead, skip — site already 5xxing.
3. **Restore with point-in-time restore** (new instance), or, if that is gone, **the weekly copy**
   (§1) into a new RDS instance, following `infra/db/README.md`, "A new instance".
4. **Point the stage at the new instance**: change the `HOST_` database keys in Parameter Store
   `/loveiq/<stage>/app/` (§1, "Use the new instance").
5. **Redeploy** ("Deploy (AWS)") so the host picks them up.
6. **Reconfigure Stripe webhook URL** only if the site's address changed (it does not for a
   database restore).
7. **Reconfigure the SES events subscription** (the `loveiq-ses-events` topic's HTTPS subscription
   to `/api/ses/webhook`) likewise.

Target RTO: 4 hours. Target RPO: the last restorable moment of point-in-time restore (14 days
back on prod), up to 7 days from the weekly copy alone.

## 6. Quarterly restore drill

Schedule: **first Friday of every calendar quarter**, owner Eman.

Goal: prove the restore path works under low-stakes conditions before a real incident.

Drill steps (alternate between the two kinds of backup in §1):

1. Restore the newest weekly copy (§1, "Restore after losing the database") or a point-in-time
   restore into a new, temporary RDS instance, reached over the SSM port forward.
2. Compare it with live: the count of tables, functions, policies, indexes and constraints,
   and every table's rows. Live may only be ahead by rows written since the backup.
3. The data API check of the Supabase days (service-role key sees the counts, anon key sees no
   rows) needs a gateway in front of the temporary instance. Not set up yet: compare in SQL.
4. Record the outcome in the drill log below (date, what was restored, timings, anomalies).
5. Delete the temporary instance and every decrypted file.

The log below begins before the move to AWS. Entries up to 2026-10-29 restored into Supabase
projects. No drill has run on RDS yet.

### Drill log

| Date       | Branch                                                                                                          | Outcome    | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-09-04 | _not run_                                                                                                       | _skipped_  | First scheduled drill (first Friday of Q3 2026). Not run; the 2026-10-29 drill below is the first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-10-29 | weekly copy `db/2026-10-29T2108Z_run-40954830931` into temporary project `sqzxwvwbsdgyxrlvvtye` (deleted after) | **passed** | Download 126 MB with curl in 30 s (the Vercel CLI once truncated it; age refused the file), decrypt from the Keychain in under a second, restore from a laptop in 7 min. Identical to live: 97 tables, 98 functions, 86 policies, 314 indexes, 300 constraints, 7 triggers; 92 tables with identical rows, 5 ahead in live by 71 rows written after the copy. Data API counts matched, the anon key saw no rows, two functions returned the same rows as live. Found and fixed: grants to `posthog_readonly`/`claude_readonly` need those roles first; the pg_cron jobs were in no backup. Then the commands of §1 "Restore the weekly copy", run word for word on a second temporary project (`awfmcvpezgimfvaylcpp`, deleted after) with `db/2026-10-29T2132Z_run-40958302873`: 7.5 min, exactly the 3 expected errors, the decrypted dump's SHA-256 equal to the one the backup run logged, the 3 pg_cron jobs identical to live, every object count identical. |

## 7. Branch protection — required GitHub rule

Set in **GitHub → Settings → Branches → Branch protection rules** for `main`:

- Require **2 approving reviews** for changes touching:
  - `proxy.ts`
  - `features/scoring/**`
  - `supabase/migrations/**`
  - `app/api/admin/**`
- Require status checks: `ci`, `security`, `codeql`
- Require linear history
- Restrict force pushes
- Restrict deletion

(This rule is GitHub-side and cannot be enforced via code in this repo.
F-19 from the audit lives here as a documented operational requirement.)

## 8. Escalation contacts

- AWS support: AWS console → Support (the plan is not recorded in this repo)
- Stripe support: dashboard → Get help (24/7 chat for live-mode issues)
- Email (Amazon SES): the AWS Health Dashboard, then AWS support as above

## 9. Retention policy — audit trails

These tables grow forever **by design**:

| Table                      | Why retained                                                                                     | Notes                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `data_subject_request_log` | GDPR Art. 17(3)(b) — compliance retention. Survives DSR-delete of the same email.                | F‑01. Anon read-blocked via RLS.                                   |
| `admin_action_log`         | Forensic trail of every admin action. Required when investigating a destructive op months later. | R‑19. Manual purge only if database storage cost becomes material. |
| `cron_run`                 | Operational forensics — answers "when did this cron last succeed?" for incident triage.          | Cleanup script can be added if rows exceed ~10M.                   |

These tables are explicitly EXCLUDED from the `/api/cron/purge-old-data` cron (F‑02).
If a retention horizon ever becomes necessary (e.g., 7-year SOX requirement somewhere),
add a separate purge cron that operates on tier-defined cutoffs rather than the
fast 30/180/365-day tiers in F‑02.

## 10. The company brain — what comes back, and the 14 rows that do not

The brain is 28,087 rows in `brain_chunk` in the same database, so both kinds of backup in §1 cover it
and sections 4 and 5 apply unchanged. What a restore does not tell you is which of it would
have come back on its own, and under pressure that is the only part worth deciding.

**Almost all of it rebuilds itself.** Every source but one is a copy of something
upstream — Drive, Gmail, Slack, WhatsApp, Notion, the calendar, GA4, Search Console,
Clarity, the shipped report copy, the glossary, the repo docs. Delete the lot and the
hourly crons put it back within a day for the price of some API calls. Do not spend
restore time on those rows.

**The exception is `source = 'decision'`,** and only part of it:

| decision rows                                            | count | if the table is lost                                                                    |
| -------------------------------------------------------- | ----- | --------------------------------------------------------------------------------------- |
| mined from transcripts (`meta.origin = 'mined'`)         | 91    | re-derivable — re-run `brain-mine`; costs model quota and some days of its daily budget |
| written by hand via `record_decision` (no `meta.origin`) | 14    | **gone.** No upstream holds them                                                        |

Those 14 are the ones a person deliberately wrote down, which is why they are the best
evidence about what they decide, and why they are the only brain rows needing thought.
Small enough to export in one request — this exact command was run on 2026-09-22 and
returned 14:

```bash
curl -s "$SUPABASE_URL/rest/v1/brain_chunk?source=eq.decision&meta->>origin=is.null&select=source_id,title,body,meta,first_seen_at" \
  -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" > decisions.json
```

`is.null` is load-bearing and the obvious spelling is wrong: the hand-written rows carry
no `origin` key at all, so `not.eq.mined` matches none of them — SQL drops NULLs from a
negated comparison. The first version of this runbook entry shipped with that filter and
returned zero rows, which reads exactly like "there is nothing to back up".

**Nothing deletes them in normal operation** — checked 2026-09-22: `decision` is the one
source with no ingest module, and therefore no sweep. The exposure is a bad restore or
corruption older than the backups in §1 reach (14 days of point-in-time restore on prod, 30 days of weekly
copies), not a runaway cron.

## 11. Known gaps (TODO)

- **One person holds the key to the weekly copies**: the age private key is only with Eman
  (Keychain and password manager). If both are lost, the copies cannot be opened. A second
  key, held by someone else, would be a second `-r` recipient in `db-backup.yml`.
- **No incident comms template**: status-page integration would help during long
  outages. Currently incident updates are ad-hoc on Slack.
