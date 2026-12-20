-- Undo 20261217190000_survey_sheet_event.sql: the table and every sheet event in it (PostHog keeps
-- its own copy of the same events).
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS public.survey_sheet_event;
COMMIT;
