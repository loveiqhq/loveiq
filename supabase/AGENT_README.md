# supabase/

SQL migration files (the migration source for the RDS databases) and the `brain-embed` function.

## Key Conventions

- Migration files are versioned with timestamps (e.g., `20260307100000_normalized_schema.sql`). Always use a new timestamped file for schema changes -- never modify existing migrations.
- Migrations are applied by hand over an SSM port forward to RDS (as `postgres`, with a lock timeout, plus a ledger row), not by the application. See `infra/db/README.md`, "Migrations".
- The application accesses the database exclusively through the REST API (PostgREST, with Supabase Auth) -- there is no direct database client. Required env vars: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (server-only).
- **Rollback procedure**: see [`ROLLBACK.md`](./ROLLBACK.md). There are no `*.down.sql` files. Rollback is a compensating timestamped migration (branch reset is gone with Supabase).

## Migrations

Foundational anchors only — there are **130+** migrations. Run `npm run check:migrations` to verify
state, or browse `supabase/migrations/` for the full, authoritative list.

| Migration                                                     | Purpose                               |
| ------------------------------------------------------------- | ------------------------------------- |
| `20260307100000_normalized_schema.sql`                        | Normalized survey schema              |
| `20260307100001_seed_survey_data.sql`                         | Seed survey question data             |
| `20260307100002_submit_survey_rpc.sql`                        | Survey submission RPC function        |
| `20260308094839_add_duration_ms_and_update_submit_survey.sql` | Survey duration tracking + RPC update |
| `20260310164528_scoring_result.sql`                           | Scoring result storage                |
| `20260327205826_scoring_result_v5_columns.sql`                | V5 scoring columns                    |
| _… see `supabase/migrations/` for the complete list_          |                                       |
