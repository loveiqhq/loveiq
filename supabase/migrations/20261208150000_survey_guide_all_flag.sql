-- Register the `survey_guide_all` switch, seeded OFF.
--
-- When on, every run of /survey opens on the short guide (Mark's Pre Survey Wizard: three cards
-- under "Short guide / before you start") instead of the old intro and its four slides, not only
-- Survey 2.0's runs (Mark, 8 Dec 2026: "Ideally it is rolled out 100% to gather data faster").
-- Each run keeps its own version's consent words, questions and minutes: the switch changes only
-- the cards before the consent (features/survey/server/guideSwitch.ts, SurveyPage).
--
-- The code reads it with the default OFF, so a missing row changes nothing. The row is here so the
-- admin switch API (PATCH /api/admin/system-flags, ALLOWED_KEYS) can turn it on: that API only
-- updates rows that exist.
--
-- Additive + idempotent (ON CONFLICT DO NOTHING): a row added by hand first is left as it is.
-- Rollback: supabase/rollbacks/20261208150000_survey_guide_all_flag_down.sql

BEGIN;

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('survey_guide_all', false,
    'The short guide for every survey run, not only Survey 2.0''s. Each run keeps its own consent and questions.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
