-- Rollback of 20261201090000_mira_coach_config.sql: the coach studio's versions and the message stamp.
-- Mira then reads the settings in code again (coach-config.ts falls back when the table is gone).

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.mira_publish_coach_config(text, text, text, timestamptz);
DROP FUNCTION IF EXISTS public.mira_save_coach_draft(text, jsonb, text, timestamptz);
DROP TABLE IF EXISTS public.mira_coach_config;
ALTER TABLE public.mira_message DROP COLUMN IF EXISTS config_version;

COMMIT;
