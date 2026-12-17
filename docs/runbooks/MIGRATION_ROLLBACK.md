# Migration Rollback — LoveIQ Web

> Owner: Eman. The "I just ran a migration and want it gone" playbook.

This is **not** the same as a code rollback (`deploy.sh rollback` on the host, which only
swaps the application image; `docs/runbooks/DISASTER_RECOVERY.md` §2). DB schema changes need their own reverse SQL or restore from PITR.

## Convention

For every non-trivial migration (data rewrites, column adds with backfill, table
renames, FK changes) write a paired rollback SQL **outside** `supabase/migrations/`
under `supabase/rollbacks/`. The standard migration runner never auto-applies these;
they're invoked manually only when needed.

File naming: same timestamp as the forward migration, suffixed `_down`.
Example: forward `20260521194442_v9_archetype_renames.sql` → rollback
`supabase/rollbacks/20260521194442_v9_archetype_renames_down.sql`.

## Decision tree

```text
Did the migration commit?
├── No → Stop the `psql` run / abort the GitHub Action. No rollback needed.
└── Yes
    ├── Pure data rewrite (UPDATE statements only)?
    │   └── Run the paired _down.sql. Verify row counts.
    ├── Schema change (ADD COLUMN, CREATE INDEX, etc.)?
    │   ├── New column with NULL default → Run DROP COLUMN in _down.sql
    │   ├── New table → DROP TABLE
    │   └── Modified constraint → ALTER TABLE ... DROP/RECREATE the prior version
    └── Destructive (DROP COLUMN, DROP TABLE) with data loss?
        └── Restore from PITR. There is no SQL undo for lost rows.
```

## Apply a rollback

```bash
# 1. Verify the file exists and matches the migration you intend to revert.
ls supabase/rollbacks/

# 2. Dry-run by reading the SQL aloud. Confirm BEGIN/COMMIT is in place.

# 3. Apply against the live DB (over the SSM tunnel, as `postgres`, with a lock timeout:
#    infra/db/README.md, "Migrations").
psql "$DATABASE_URL" -f supabase/rollbacks/<timestamp>_<name>_down.sql

# 4. Verify (run the migration's "WHERE" clauses as SELECT first).

# 5. Communicate: post outcome to ops Slack.
```

## Current rollback files

All paired files live in `supabase/rollbacks/` and share the forward migration's
timestamp with a `_down` suffix. CONCURRENTLY index drops run outside a
transaction (no `BEGIN/COMMIT`); everything else is wrapped.

| Forward migration                                             | Reverts                                           | Data loss on rollback?                                  |
| ------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------- |
| `20260521194442_v9_archetype_renames.sql`                     | 3 archetype display-name renames (data rewrite)   | No (idempotent reverse UPDATE)                          |
| `20260531131756_data_subject_request_log.sql`                 | DROP TABLE (DSAR audit trail)                     | **Yes** — compliance trail; export first                |
| `20260531131852_system_flags.sql`                             | DROP TABLE (kill switches)                        | Flag state only; features fail-open to enabled          |
| `20260531131902_scoring_result_config_sha.sql`                | DROP COLUMN + index (config SHA)                  | **Yes** — per-row config hash                           |
| `20260528143534_report_access_token_expires_at.sql`           | DROP COLUMN (token expiry)                        | Any ops-minted expiries become permanent                |
| `20260531131913_resend_webhook_event.sql`                     | DROP TABLE (Resend idempotency)                   | Dedup history only; webhook fails-open                  |
| `20260531131925_payment_unique_constraints.sql`               | DROP 2 partial UNIQUE indexes (CONCURRENTLY)      | No (re-opens duplicate-row race)                        |
| `20260531131935_marketing_opt_in_terms_version.sql`           | DROP COLUMN (consent version)                     | **Yes** — Art. 7(1) consent evidence; export            |
| `20260531131947_app_user_processing_restricted_at.sql`        | DROP COLUMN + partial index (Art. 18 restriction) | **Yes** — restriction markers; export first             |
| `20260531132041_payment_personal_report_fk_set_null.sql`      | FK SET NULL → RESTRICT                            | No (existing NULLs not restored)                        |
| `20260531132053_pg_trgm_admin_search.sql`                     | DROP trgm index (CONCURRENTLY; extension left)    | No (search falls back to seq scan)                      |
| `20260531132142_dsar_cascade_fks.sql`                         | 18 FKs CASCADE → RESTRICT                         | No (cascade-deleted rows not restored)                  |
| `20260531132156_slack_dead_letter.sql`                        | DROP TABLE (Slack DLQ)                            | Replay trail only; delivery unaffected                  |
| `20260911193327_survey_submission_option_order.sql`           | DROP COLUMN (shown option order)                  | **Yes** — recorded display orders, unrecoverable        |
| `20260911193337_answer_option_16011_paid_for.sql`             | DELETE 3 added answer options                     | No — refuses if any answer references them              |
| `20260911193349_survey_question_16009_priced_choice.sql`      | DELETE question 16009 + options + mapping         | No — refuses if 16009 has answers                       |
| `20260911193419_clear_fantasy_derived_pricing_signals.sql`    | Nothing — **PITR restore only**                   | **Yes, by design** — Article 9-derived values           |
| `20260911193434_survey_question_16011_paid_for_text.sql`      | 16011 question + subinfo back to prior copy       | No (exact prior strings captured)                       |
| `20260911193447_retire_survey_questions_03014_16008.sql`      | status 'retired' → 'active'                       | No (flag only)                                          |
| `20260911215422_recover_lost_marketing_opt_in_answers.sql`    | Restored 16015 answers + opt-in flags             | **Yes** — removes restored consent; scoped by audit log |
| `20261016170000_report_price_quote_arm_history.sql`           | DROP trigger + table; readouts back on the stamp  | **Yes** — changes since; the backfill is in metadata    |
| `20261017120000_brain_chunk_exact_terms.sql`                  | DROP trgm index, trigger, 4 functions, column     | No — derived from title + body; the backfill rebuilds   |
| `20261018120000_pay_to_start_entitlement.sql`                 | DROP 7 columns, the flag, `expired`; after 130000 | **Yes** — offer, price, buyer email, times, attribution |
| `20261018130000_pay_to_start_out_of_free_funnel_readouts.sql` | 7 readouts back to 2026-10-18; DROP the helper    | No — readouts only                                      |
| `20261020090000_initial_unlock_gate.sql`                      | DROP 4 columns, the 2 flags, the index            | **Yes** — gate cohort, first views, E07 arms and sends  |

## Writing a new rollback

Mandatory elements:

1. Header comment: forward migration filename + purpose.
2. `BEGIN; ... COMMIT;` envelope.
3. Idempotent WHERE clauses (re-running the rollback on already-reverted rows must be a no-op).
4. Apply instructions in the header (`psql "$DATABASE_URL" -f ...`).

If the rollback can't be written (truly destructive forward migration), state so
explicitly in the forward migration's comment block: "ROLLBACK PATH: PITR restore only."

## Deploy ordering — migrations first, always

Nothing applies migrations automatically. Not CI, not a deploy. They are applied by
hand over the SSM tunnel (`infra/db/README.md`, "Migrations"), which means the order relative to a deploy is a decision someone
makes, and getting it wrong fails **silently**.

**Run migrations, confirm, then deploy the application.** Never the other way round.

Why it is silent rather than loud, in both directions:

- **A question or option the database does not know about.** `submit_survey` resolves a
  pick by exact `option_text` and branches on the DB's `type`. A label with no matching
  row does not error — it stores raw text with a NULL `answer_option_id` and the pick stops
  joining to anything. This is what dropped multi-select answers from 2026-05-19 to
  2026-06-14. `scripts/check-survey-db-sync.js` exists to catch exactly this and now runs
  on a schedule (`.github/workflows/survey-db-sync.yml`).
- **A column the database does not have yet.** PostgREST rejects the _entire_ PATCH body
  when one key is missing from its schema cache — verified: HTTP 400 `PGRST204`, versus 204
  for the same body without that key. The survey's consent PATCH carries `consent_at` and
  `terms_version` (the GDPR Art. 5(2) record) alongside newer fields, and `fetch` does not
  throw on a 4xx, so the failure reached no log. `submitSurveyOnce` now retries without the
  offending field and logs, so the consent record survives a mis-ordered deploy — but the
  newer field is still lost for every submission in the window.

After pushing migrations, confirm before deploying:

```bash
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/check-survey-db-sync.js
```

Exit 0 means every option label and question type the client can send exists in the
database. Any CRITICAL line means answers would be silently unlinked — do not deploy.

## Migration safety pre-checks

Before running any forward migration on prod, confirm:

- [ ] CREATE INDEX uses `CONCURRENTLY` (or table is < 1M rows).
- [ ] `ADD COLUMN NOT NULL` includes `DEFAULT <value>` or is preceded by a backfill.
- [ ] Long-running UPDATE statements are batched (`UPDATE ... WHERE id BETWEEN ...`).
- [ ] No `DROP COLUMN` on a column still read by deployed code.
- [ ] PR is reviewed by a second engineer (branch protection rule for
      `supabase/migrations/**` — see DR runbook section 7).

## Tested-against-prod-snapshot drill

Before merging a high-risk migration (data rewrite or FK change), run it against a
recent prod snapshot in a throwaway RDS instance:

1. Restore production point-in-time to a new instance as of "yesterday" (`infra/db/README.md`, "A new instance").
2. Apply the forward migration. Capture row counts before and after.
3. Apply the rollback. Confirm row counts return to step-1 values.
4. Delete the instance. Attach the row-count diff to the PR description.

This is the loop the V9 migration **should have** run before being marked
"ready for staging." Future migrations of similar risk class must run it.
