-- Rollback for 20261222010000_libido_blueprint_reminder_sent.sql. Roll the code back first: it writes
-- this column with every request, and the daily job reads it. Dropping it forgets which reminders went
-- out: with the old code nothing sends them, so nobody gets one twice.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.libido_blueprint_request DROP COLUMN IF EXISTS sent_at;
COMMIT;
