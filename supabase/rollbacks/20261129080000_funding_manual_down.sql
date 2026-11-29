-- Rollback for 20261129080000_funding_manual.sql
BEGIN;
DROP TABLE IF EXISTS public.funding_manual;
COMMIT;
