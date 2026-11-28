-- Rollback of 20261128220000_funding_radar.sql: drops the Funding Radar's three tables.
-- Ajna's statuses and notes live in the Sheet and in Notion too, so nothing is lost that the
-- next run cannot rebuild from them.
BEGIN;
DROP TABLE IF EXISTS public.funding_run;
DROP TABLE IF EXISTS public.funding_watch;
DROP TABLE IF EXISTS public.funding_opportunity;
COMMIT;
