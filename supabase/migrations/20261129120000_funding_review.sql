-- Funding Radar, part 4 (Eman, 29 Nov 2026): the relevance review. Every row is re-judged
-- against the company facts without the web, a slice each night, oldest review first; what none
-- of us can apply to moves to the Sheet's "Ruled out" tab. reviewed_at orders the slices.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.funding_opportunity ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

COMMENT ON COLUMN public.funding_opportunity.reviewed_at IS
  'Funding Radar: when the relevance review last re-judged this row against the company facts.';

COMMIT;
