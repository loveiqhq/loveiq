-- Rollback for 20261217230000_libido_blueprint_consent_at.sql
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.libido_blueprint_response DROP COLUMN IF EXISTS consent_at;
COMMIT;
