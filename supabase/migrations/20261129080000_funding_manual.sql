-- Funding Radar, part 3 (Eman, 29 Nov 2026): what the radar cannot read itself (a captcha, a
-- block on robots, a page that needs a browser, a site that is down) goes on a "Check by hand"
-- list for a person. This table keeps that person's own columns for each item, by address:
-- the day they last checked it and their note. The list itself is rebuilt from funding_source
-- and funding_watch every hour.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.funding_manual (
  url text PRIMARY KEY,
  checked_on date,
  note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.funding_manual IS
  'Funding Radar "Check by hand": the person''s own columns (checked_on, note) for each page the radar cannot read, by address.';

ALTER TABLE public.funding_manual ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.funding_manual FROM anon, authenticated;

COMMIT;
