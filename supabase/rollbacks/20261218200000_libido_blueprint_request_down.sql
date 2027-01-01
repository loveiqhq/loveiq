-- Rollback for 20261218200000_libido_blueprint_request.sql
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS public.libido_blueprint_request;
COMMIT;
