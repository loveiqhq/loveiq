-- Rollback for 20261225100000_libido_blueprint_save.sql. Roll the code back first: the submit calls this
-- function. It holds no data.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.libido_blueprint_save(jsonb, jsonb);
COMMIT;
