-- Register the `guide_paywall` switch, seeded ON.
--
-- When on, production sells the body confidence guide (/mira/guide, EUR 3.99): only a buyer reads
-- it, and anyone else who opens it is sent to its landing page (/guides/body-confidence), which
-- sells it (Mark, 8 Dec 2026: no part of the guide is readable without paying). Non-production
-- deploys always sell it (features/guide-purchase/server/paywall.ts).
--
-- The code reads it with the default OFF, and OFF means the guide is free and whole. Seeding it ON
-- keeps the guide closed from the first request of the deploy that ships it. Code older than that
-- deploy never reads the switch, so applying this first changes nothing on its own.
--
-- Order: after 20261204180000_guide_purchase.sql, before the deploy. Additive + idempotent
-- (ON CONFLICT DO NOTHING): a row added by hand first is left as it is.
-- Rollback: supabase/rollbacks/20261210200000_guide_paywall_flag_down.sql

BEGIN;

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('guide_paywall', true,
    'The body confidence guide is sold: only buyers read /mira/guide, everyone else gets its landing page. Off makes it free.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
