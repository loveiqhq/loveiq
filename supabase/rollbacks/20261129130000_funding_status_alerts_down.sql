-- Rollback for 20261129130000_funding_status_alerts.sql
BEGIN;
ALTER TABLE public.funding_opportunity DROP COLUMN IF EXISTS status_alerted_at;
COMMIT;
