-- Rollback for 20261129120000_funding_review.sql
BEGIN;
ALTER TABLE public.funding_opportunity DROP COLUMN IF EXISTS reviewed_at;
COMMIT;
