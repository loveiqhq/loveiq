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
-- Additive + idempotent (ON CONFLICT DO NOTHING): a row added by hand first is left as it is.
-- Rollback: supabase/rollbacks/20261218120000_survey_2_details_down.sql

BEGIN;

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('survey_2_details', false,
    'The test of Survey 2.0''s last questions: half of new runs get version A, half version B.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
