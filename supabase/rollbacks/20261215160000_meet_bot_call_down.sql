-- Undo 20261215160000_meet_bot_call.sql: the Meet bot's call log and its off switch.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS public.meet_bot_call;
DELETE FROM public.system_flags WHERE key = 'meet_bot';
COMMIT;
