-- Register the `survey_2_details` switch, seeded OFF.
--
-- When on, every fresh Survey 2.0 run draws version A or B of its last questions from its session
-- id (Mark's card "New Survey 2.0 iteration", 17 Dec 2026). Version A asks the email, the
-- newsletter and the name on screens of their own; version B the name and email on one page, then
-- the newsletter. Neither asks for country or postal code. Off: every new run gets today's last
-- page. A run keeps the version it began with. shared/experiments/detailsQuestionsArm.ts.
--
-- The code reads it with the default OFF, so a missing row changes nothing. The row is here so the
-- admin switch API (PATCH /api/admin/system-flags, ALLOWED_KEYS) can turn it on: that API only
-- updates rows that exist, and stamps `updated_at`, the minute AP-Analytics counts the test from.
--
-- Also: survey_submission.details_arm, the version a finished run was asked. Its answers can't
-- show it (today's page and both versions write the same ids, and none asks the country since
-- 19 Dec 2026), so the browser names it from the run's draft and the survey route keeps it for a
-- Survey 2.0 run. Written by the consent PATCH in features/survey/server/server.ts, which drops it
-- (and stamps consent without it) while this column is missing, as time_zone. Slack's journey
-- posts count a run out of its version's screens by it. A nullable column with no default and a
-- CHECK every NULL passes: a catalog change and one scan, no table rewrite. Apply with
-- SET lock_timeout = '5s' (infra/db/README.md).
--
-- Additive + idempotent (ON CONFLICT DO NOTHING, IF NOT EXISTS): a row added by hand first is left
-- as it is.
-- Rollback: supabase/rollbacks/20261218120000_survey_2_details_down.sql

BEGIN;

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('survey_2_details', false,
    'The test of Survey 2.0''s last questions: half of new runs get version A, half version B.')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.survey_submission ADD COLUMN IF NOT EXISTS details_arm text
  CHECK (details_arm IN ('a', 'b'));

COMMENT ON COLUMN public.survey_submission.details_arm IS
  'The version of the test of Survey 2.0''s last questions the run was asked (a or b), as its draft recorded it. NULL for today''s details page, the classic survey and runs before the test.';

COMMIT;
