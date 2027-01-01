-- Rollback for 20261202190000_libido_blueprint.sql
BEGIN;
DROP TABLE IF EXISTS public.libido_blueprint_response;
DROP TABLE IF EXISTS public.libido_blueprint_text;
COMMIT;
