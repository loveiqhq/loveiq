-- Rollback: remove the `landing_skip_test` switch's row.
-- The code reads the switch with the default OFF, so without the row everyone gets the landing
-- page. To stop the test without removing the row, set enabled = false.
BEGIN;
SET LOCAL lock_timeout = '5s';
DELETE FROM public.system_flags WHERE key = 'landing_skip_test';
COMMIT;
