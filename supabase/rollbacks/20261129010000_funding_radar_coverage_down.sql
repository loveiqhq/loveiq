-- Rollback for 20261129010000_funding_radar_coverage.sql
BEGIN;
DROP TABLE IF EXISTS public.funding_source;
DROP TABLE IF EXISTS public.funding_cell;
ALTER TABLE public.funding_opportunity DROP COLUMN IF EXISTS nudged_at, DROP COLUMN IF EXISTS target_alert_for;
DELETE FROM public.funding_run WHERE kind = 'audit';
ALTER TABLE public.funding_run DROP CONSTRAINT IF EXISTS funding_run_kind_check;
ALTER TABLE public.funding_run ADD CONSTRAINT funding_run_kind_check CHECK (kind IN ('scout', 'sync'));
COMMIT;
