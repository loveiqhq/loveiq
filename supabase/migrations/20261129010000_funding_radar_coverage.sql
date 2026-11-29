-- Funding Radar, part 2 (Eman, 29 Nov 2026): cover every area, read funders' own feeds, and
-- measure what the radar misses.
--
-- funding_cell: the coverage grid. One row per (line of business, place); the nightly scout
--   searches the cells searched longest ago first, so every cell comes round within two weeks.
-- funding_source: every official place where calls are announced that the scout re-reads each
--   night: RSS/Atom feeds, listing pages (their links are compared night to night) and the
--   funder newsletters that reach hr@. Seeded by hand, grown by the scout and the monthly
--   recall audit (added_by).
-- funding_run.kind gains 'audit': the monthly recall audit, a fresh search compared with the
--   radar, whose misses become rows and new sources.
-- funding_opportunity gains target_alert_for (Ajna's own target date last reminded) and
--   nudged_at (the last nudge for an item waiting on a gate).

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.funding_run DROP CONSTRAINT IF EXISTS funding_run_kind_check;
ALTER TABLE public.funding_run
  ADD CONSTRAINT funding_run_kind_check CHECK (kind IN ('scout', 'sync', 'audit'));

ALTER TABLE public.funding_opportunity
  ADD COLUMN IF NOT EXISTS target_alert_for date,
  ADD COLUMN IF NOT EXISTS nudged_at timestamptz;

CREATE TABLE IF NOT EXISTS public.funding_cell (
  key text PRIMARY KEY,
  line text NOT NULL,
  geo text NOT NULL,
  last_searched_at timestamptz,
  searches integer NOT NULL DEFAULT 0,
  found integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.funding_cell IS
  'Funding Radar coverage grid: one row per line of business and place (key "<line>|<geo>"); the scout searches the stalest first.';

CREATE TABLE IF NOT EXISTS public.funding_source (
  url text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('rss', 'listing', 'newsletter')),
  geo text,
  area text,
  language text,
  sender text,
  added_by text NOT NULL DEFAULT 'seed',
  active boolean NOT NULL DEFAULT true,
  seen jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_fetched_at timestamptz,
  last_status integer,
  last_error text,
  items_found integer NOT NULL DEFAULT 0,
  last_found_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.funding_source IS
  'Funding Radar: official feeds, listing pages and newsletters re-read every night; seen holds the links already read.';

ALTER TABLE public.funding_cell ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.funding_source ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.funding_cell, public.funding_source FROM anon, authenticated;

COMMIT;
