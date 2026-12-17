-- Register the `survey_sheet_upsell` switch, seeded OFF.
--
-- When on, the survey offers a premium survey halfway through: after question 31 of 62 (11001 in
-- the classic order, 14021 in Survey 2.0) a screen asks "Want a deeper survey and a more complete
-- report?", with "Upgrade to premium survey" (EUR 1.99) or "Continue with standard" (free,
-- preselected). Nothing is sold and nobody is charged: either choice carries on to the same next
-- question. Picking premium is counted as the sheet's click-through on AP (Mark's card "Upsell
-- Survey Instruments", 9 Dec 2026). features/survey/surveySheets.ts, sheet 7.
--
-- The code reads it with the default OFF, so a missing row changes nothing. The row is here so the
-- admin switch API (PATCH /api/admin/system-flags, ALLOWED_KEYS) can turn it on: that API only
-- updates rows that exist.
--
-- Additive + idempotent (ON CONFLICT DO NOTHING): a row added by hand first is left as it is.
-- Rollback: supabase/rollbacks/20261213010000_survey_sheet_upsell_flag_down.sql

BEGIN;

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('survey_sheet_upsell', false,
    'The premium survey offer at question 31. Nothing is sold: both choices carry on the same.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
