# Database on AWS (RDS), replacing Supabase

Since the Supabase exit (December 2026) each stage's data lives in its own RDS PostgreSQL 17 instance (`infra/lib/data-stack.ts`), private to the app host. What Supabase ran around the database now runs on the host (`infra/host/docker-compose.yml`, profile `db`):

| Service     | Image                      | Replaces                     |
| ----------- | -------------------------- | ---------------------------- |
| `gateway`   | Caddy 2.11.9               | Supabase's API gateway       |
| `postgrest` | PostgREST v14.18           | `/rest/v1`                   |
| `gotrue`    | Supabase Auth v2.199.0     | `/auth/v1` (incl. OAuth 2.1) |
| `embed`     | Supabase edge runtime 1.80 | `/functions/v1/brain-embed`  |

The app calls `http://gateway:8000` (`SUPABASE_URL`, `SUPABASE_REST_URL`, `SUPABASE_AUTH_URL` and the build-time `NEXT_PUBLIC_SUPABASE_URL`), so its code is unchanged. The public host (`api.loveiq.org`, `api-staging.loveiq.org`) serves only what outside callers need: the data API and the embedder (keys required), Auth's OAuth server and metadata for Jarvis, health and the admin API. `SUPABASE_AUTH_ISSUER` is the public issuer Jarvis checks.

`HOST_DB_UPSTREAM=local` in the app secret runs the gateway in front of the services above (its `supabase` pass-through mode went with the Supabase projects, deleted 6 Dec 2026). `deploy.sh` refuses any other value, and refuses `local` unless every key the gateway matches on is present and well-formed.

`HOST_PGRST_DB_POOL` sets PostgREST's pool size (default 10; staging 3). A full pool stays full, so on a small instance keep it small: 10 idle connections took staging's 1 GiB database under its memory alarm (5 Dec 2026).

## Connect

There is no public endpoint. Port-forward through the stage's host with SSM, then use `psql` as `loveiq_admin` (password in Parameter Store, `/loveiq/<stage>/db/master-password`):

```bash
aws ssm start-session --target <host instance id> --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["<rds endpoint>"],"portNumber":["5432"],"localPortNumber":["15432"]}'
psql "host=127.0.0.1 port=15432 user=loveiq_admin dbname=postgres sslmode=require"
```

Objects stay owned by `postgres`, as on Supabase: run DDL after `SET ROLE postgres;` so the default privileges (grants to `anon`, `authenticated`, `service_role`, `posthog_readonly`) apply to new tables.

## Migrations

Apply a migration file over the tunnel, as `postgres`, with a lock timeout, then record it in the ledger the drift check reads:

```bash
psql "…" -v ON_ERROR_STOP=1 -c "set lock_timeout = '5s'" -c 'set role postgres' -f supabase/migrations/<version>_<name>.sql
psql "…" -c "insert into supabase_migrations.schema_migrations (version, name) values ('<version>', '<name>')"
```

Always set the lock timeout. A DDL statement waiting for a table's lock makes every later query on that table wait behind it, and the weekly backup's `pg_dump` (Sundays 03:41 UTC, about 15 minutes) holds a share lock on every table while it runs. With the timeout, a busy table makes the migration fail in 5 seconds instead of stalling the site: run it again.

PostgREST reloads its schema by itself after a schema change (`pgrst_ddl_watch` and `pgrst_drop_watch`, Supabase's event triggers, from `bootstrap.sql`).

## A new instance (rebuild or a new stage)

1. `bootstrap.sql` as `loveiq_admin` (roles, extensions, the reload trigger).
2. Restore the schema (`pg_restore` of `public`, `auth`, `supabase_migrations`) from a dump. One error, `schema "public" already exists`, is expected.
3. Load `auth` data before GoTrue ever starts (`PGOPTIONS="-c session_replication_role=replica"`). GoTrue on an auth schema whose `schema_migrations` is empty re-runs old migrations and damages it (it dropped `auth.identities`' primary key in the rehearsal).
4. Data, then the pg_cron jobs (three, as on Supabase).

Never `TRUNCATE auth.users … CASCADE`: `mira_user.id` references it, so the cascade empties every `mira_*` table.

## PostHog's data warehouse (prod)

PostHog Cloud (EU) syncs prod's tables as `posthog_readonly` (read-only, its own password in Parameter Store `/loveiq/prod/db/posthog-warehouse`) through `posthog-relay` on the app host: port 5433 of the host's public address, open only to PostHog's three EU egress addresses (security group and the relay's own check, `POSTHOG_EU_EGRESS` in `infra/lib/host-stack.ts`). The relay passes the Postgres connection through untouched, so TLS runs from PostHog to RDS (`rds.force_ssl = 1`). It runs where the app secret has `HOST_POSTHOG_RELAY_DB_HOST` (the RDS endpoint). If PostHog's documented addresses change, change both places and PostHog's source settings.

## Backups

RDS keeps point-in-time restore (prod 14 days, staging 7). The weekly encrypted `pg_dump` (`.github/workflows/db-backup.yml`, schemas `public`, `supabase_migrations` and `auth`) reaches prod's RDS through an SSM port forward: role `loveiq-prod-db-backup` may start only the `LoveIQ-DbTunnel-prod` session document, which reaches the RDS endpoint on port 5432 and nothing else. Repository variables `AWS_DB_BACKUP_ROLE_ARN` and `AWS_DB_BACKUP_HOST_ID` name the role and the prod host; secret `BACKUP_DATABASE_URL` is `loveiq_backup` at `127.0.0.1:15432`. The copies go to the S3 bucket `loveiq-db-backups-445224746181` in the management account (Object Lock 28 days, deleted after 30; `infra/lib/backup-stack.ts`).
