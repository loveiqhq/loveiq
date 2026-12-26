-- Rollback for 20261218150000_libido_blueprint_report.sql
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS public.libido_blueprint_payment;
DROP TABLE IF EXISTS public.libido_blueprint_contact;
DROP INDEX IF EXISTS public.libido_blueprint_response_report_token_hash_key;
ALTER TABLE public.libido_blueprint_response
  DROP COLUMN IF EXISTS ai,
  DROP COLUMN IF EXISTS previous_response_id,
  DROP COLUMN IF EXISTS unlocked_at,
  DROP COLUMN IF EXISTS report_version,
  DROP COLUMN IF EXISTS report_token_hash;
COMMIT;
