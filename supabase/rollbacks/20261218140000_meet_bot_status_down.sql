-- Rollback of 20261218140000_meet_bot_status.sql: AP's Meet bot page then shows no live state,
-- and the bot's reports fail quietly.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS public.meet_bot_status;

COMMIT;
