-- Register the `email_nl_7` switch, seeded OFF: the Novelty and Play guide's email (Mark, 28 Dec
-- 2026). On, /api/cron/newsletter sends it once to each person whose newest test said yes to our
-- emails and picked "More excitement, freshness, or playfulness" (features/newsletter/server/
-- one-off.ts). Without its row the code reads it as off, and no admin could switch it on.
--
-- Also: `guide_paywall` now closes both guides, so its description says so. Its value stays.
--
-- Additive + idempotent. Rollback: supabase/rollbacks/20261229200000_novelty_guide_email_flag_down.sql

BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('email_nl_7', false,
    'Newsletter email 4 for the Novelty and Play guide: on once that guide is sold and Mark approved its trial')
ON CONFLICT (key) DO NOTHING;

UPDATE public.system_flags
   SET description = 'The guides are sold: only buyers read them (/mira/guide, /guides/novelty-and-play/read), everyone else gets their landing pages. Off makes both free.'
 WHERE key = 'guide_paywall';

COMMIT;
