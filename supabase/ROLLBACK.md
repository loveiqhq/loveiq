# Supabase Migration Rollback Strategy

> Reference doc for reverting a bad migration. There are **no `*.down.sql`
> files** in this repo — Supabase's forward-only migration model is the
> source of truth. Since 4 Dec 2026 the database is AWS RDS and Supabase's
> branches are gone, so rollback is a hand-rolled compensating migration
> applied over the SSM tunnel (see `infra/db/README.md`, "Migrations").
> The branch-reset path below is kept as history only.

## When you need this

You've applied a migration to production (or staging) and discovered a
defect — a wrong column type, a constraint that breaks live writes, an
RPC that returns the wrong shape. Symptoms typically surface in:

- Failing requests in `npm run check` or the smoke-test step of CI
- 500s on routes that touch the affected tables
- Schema-drift contract tests starting to fail (`__tests__/contracts/`)
- A Slack ops alert or `/api/health` going red after the migration

## Former path: branch reset (Supabase Pro, no longer available)

Not available on AWS: RDS has no branches, and Supabase is frozen (deleted on
18 Dec 2026). Use the compensating migration below. The old flow, for the record:

1. **Confirm the bad migration**: in the Supabase dashboard, identify the
   timestamped migration file that introduced the regression. On AWS, read the
   ledger instead: `select version, name from supabase_migrations.schema_migrations
order by version desc limit 5;` over the tunnel.
2. **Reset the branch to before that timestamp** using the MCP:

   ```text
   mcp__plugin_supabase_supabase__reset_branch
   ```

   This rolls the branch back to the previous migration head and discards
   all rows written after that point. Coordinate with the team — any
   manual rows added between the bad migration and the reset are lost.

3. **Re-create the migration correctly** with a new (later) timestamp.
   Never edit the file you reverted from; that breaks every developer
   who already applied it locally.
4. **Apply the new migration** with `mcp__plugin_supabase_supabase__apply_migration`.
5. **Verify** by running `mcp__plugin_supabase_supabase__list_migrations`
   and confirming the head is the new file.

## Fallback path — compensating migration

The path to use on AWS (no branches, and prod where you can't afford to
lose data written since the bad migration):

1. **Write a new timestamped migration** that undoes the bad change.
   Examples:
   - Bad `ALTER TABLE ... ADD COLUMN x` → new migration with
     `ALTER TABLE ... DROP COLUMN x`
   - Bad `CREATE INDEX ix` → `DROP INDEX ix`
   - Bad `CREATE OR REPLACE FUNCTION f()` → revert by re-creating the
     previous version (you'll need the prior body from git history)
2. **Wrap in a transaction**: `BEGIN; … COMMIT;`. Test locally against a
   scratch Postgres before applying.
3. **Apply** over the SSM tunnel as `postgres` with a lock timeout, then add the
   ledger row, exactly as in `infra/db/README.md`, "Migrations".
4. **Document in the migration's leading comment** that this is a
   compensating rollback and reference the bad migration timestamp.

## Hard never-do

- **Never edit a migration file** that has already been applied to any
  environment. The migration timestamp is the unique identifier; mutating
  the contents creates divergence that Supabase can't reconcile.
- **Never delete a migration file** for the same reason. If you must
  unapply it, write a compensating migration instead.
- **Never run `DROP TABLE` without first confirming production has no
  dependent foreign keys** — Supabase's CASCADE will silently take
  associated tables with it.

## Disaster recovery (full restore)

If the schema is corrupted past recovery via migrations:

1. Restore RDS to a point in time before the damage (prod keeps 14 days, staging 7).
   It makes a new instance; see `docs/runbooks/DISASTER_RECOVERY.md` §1 and §5.
2. Re-apply migrations from the snapshot's timestamp forward.
3. Validate with the smoke-test job (`/api/build-info` + Supabase
   health check at `/api/health`).

Point-in-time restore is on for both stages' RDS instances (`infra/lib/data-stack.ts`).
There is no dashboard step in this repo to check it: not set up yet.

## Validation after rollback

After any rollback action:

- `npm run typecheck` — catches schema-derived type drift in
  `features/admin/server/strategy/types.ts` and similar.
- `npm test` + `npm run test:integration` — exercises the affected
  RPC + REST paths.
- `__tests__/contracts/supabase-contracts.test.ts` — catches response
  shape drift before it reaches production.
- Hit `/api/health` and confirm Supabase + Resend + KV all report green.
