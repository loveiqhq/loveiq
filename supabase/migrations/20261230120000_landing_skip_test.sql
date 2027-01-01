-- Register the `landing_skip_test` switch, seeded OFF.
--
-- When on, of the people who arrive at / a third see the landing page as it is, a third go straight
-- to the survey's wizard and a third straight to its first question (Mark's card "Skip the Landing
-- Page", 18 Dec 2026; the last third, 30 Dec). A browser keeps its version in the landing cookie.
-- Off: everyone gets the landing page. Crawlers always do. proxy.ts,
-- shared/experiments/landingVariant.ts.
--
-- The code reads it with the default OFF, so a missing row changes nothing. The row is here so the
-- admin switch API (PATCH /api/admin/system-flags, ALLOWED_KEYS) can turn it on: that API only
-- updates rows that exist.
--
-- Additive + idempotent (ON CONFLICT DO NOTHING): a row added by hand first is left as it is.
-- Nothing else changes, so this can go before or after the app.
-- Rollback: supabase/rollbacks/20261230120000_landing_skip_test_down.sql

BEGIN;

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('landing_skip_test', false,
    'Skip the landing page: a third of arrivals see it, a third go straight to the survey and a third to its first question.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
