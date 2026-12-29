-- Register the `landing_skip_test` switch, seeded OFF.
--
-- When on, half of the people who arrive at / go straight to the survey's wizard, and the other
-- half see the landing page as it is (Mark's card "Skip the Landing Page", 18 Dec 2026). A browser
-- keeps its half in the landing cookie. Off: everyone gets the landing page. Crawlers always do.
-- proxy.ts, shared/experiments/landingVariant.ts.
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
    'Skip the landing page: half of the people who arrive at / go straight to the survey.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
