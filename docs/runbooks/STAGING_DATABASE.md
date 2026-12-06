# Staging database

**Status: on AWS since 4 Dec 2026.** `staging.loveiq.org` (and `main-staging.loveiq.org`) run on
AWS staging with their own RDS PostgreSQL 17 instance, separate from production. Before 20 Sep 2026
both sites pointed at one Supabase project, so everything staging wrote landed in real
production data. From 20 Sep to 4 Dec staging had its own Supabase project.

|                       | production                         | staging                                         |
| --------------------- | ---------------------------------- | ----------------------------------------------- |
| Database              | RDS instance of `LoveIQ-prod-Data` | RDS instance of `LoveIQ-staging-Data`           |
| Point-in-time restore | 14 days                            | 7 days                                          |
| Hosts                 | `www.loveiq.org`                   | `staging.loveiq.org`, `main-staging.loveiq.org` |
| Region                | eu-central-1 (Frankfurt)           | eu-central-1 (Frankfurt)                        |
| Real data             | yes                                | **none**                                        |

Both Supabase projects (production `pveqkhdpypfzxggwjsnk`, staging `slgljpyszkmdieuvhkto`) were
frozen on 4 Dec 2026 and deleted on 6 Dec 2026. The Vercel projects `loveiq-web`
and `loveiq-staging` were deleted on 6 Dec 2026 too. Neither is a fallback. How the database runs: `infra/db/README.md`.

## What staging has, and what it deliberately does not

Verified on creation — schema parity against production:

|             |           |
| ----------- | --------- |
| Functions   | 81 / 81   |
| Tables      | 87 / 87   |
| Columns     | 913 / 913 |
| Constraints | 254 / 254 |
| Indexes     | 289 / 289 |

It carries the reference data the migrations seed — 66 questions, 259 answer
options, the survey row, system flags, the admin allowlist — so the app works.
It carries **no** submissions, reports, payments, users, sessions or events, and
should not: copying real survey answers into a second environment doubles the
GDPR footprint of intimate data for no benefit.

**It still sends real email (Amazon SES, in production's AWS account) and shares
production's Slack credentials.** Accepted, not an oversight. A survey submitted on staging writes to the staging database but sends
a REAL email and posts to the REAL Slack channel. Stripe IS separate — staging is
on `sk_test` / `pk_test`.

So **verify staging with `/api/health`**, which is ungated and whose `supabaseOk`
probe proves the database link, rather than by submitting a test survey.

## Getting the credentials

Staging's app secrets live in AWS SSM Parameter Store, one SecureString per key under
`/loveiq/staging/app/` (keys starting `HOST_` configure the host; `infra/host/README.md`). The database
login `loveiq_admin` has its password in `/loveiq/staging/db/master-password`. There is no public database endpoint: connect with the SSM port
forward in `infra/db/README.md`, "Connect", through staging's host.

## Keeping it in step after merging migrations

Nothing applies migrations by itself. Apply each new file over the tunnel as `postgres`, with a
lock timeout, then add its ledger row, exactly as in `infra/db/README.md`, "Migrations". The old
`scripts/setup-staging-db.mjs` pushes to a Supabase project (`db.<ref>.supabase.co`) and no
longer applies. A parity check against production over the tunnel is not set up yet.

Env changes only reach NEW deployments. Staging deploys on every push to the `staging` branch
(`deploy-staging-on-push.yml`), or run "Deploy (AWS)" with stage `staging`.

## Three differences from production that are PRODUCTION's

Found by the first rebuild, and worth keeping in view:

- `email_suppression.id` exists in staging and **not** in production — production's
  table was never built from its own migration.
- 6 `answer_option` rows (Q01003, Q16011, Q16012) exist in production and in no
  migration.
- The `admin_users` allowlist has been hand-edited in production — two added, two
  offboarded removed — never through a migration.

## Why this was hard

`supabase db push` into an empty database had never been attempted, and it
**failed**. Six separate problems, none of which production could notice because
production applied each migration as it was written. See
`20260307095959_objects_that_predate_the_migration_history.sql` and the
`check:migration-order` / `check:migration-drift` CI jobs, which now guard both
directions.
