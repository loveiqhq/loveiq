-- Funding Radar, part 5 (Eman, 29 Nov 2026): funders' replies. Each night the radar reads the
-- team's mail Jarvis indexes for replies about the programmes we work on (received, approved,
-- rejected, asking for more), moves Ajna's status forward and logs the email as the reason; her
-- next email tells her. status_alerted_at keeps her from hearing about the same reply twice.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.funding_opportunity ADD COLUMN IF NOT EXISTS status_alerted_at timestamptz;

COMMENT ON COLUMN public.funding_opportunity.status_alerted_at IS
  'Funding Radar: the last funder reply (a change made from an email) her email told her about.';

COMMIT;
