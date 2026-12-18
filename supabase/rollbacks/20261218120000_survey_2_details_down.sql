-- Rollback: remove the `survey_2_details` switch's row.
-- The code reads the switch with the default OFF, so without the row every new run gets today's
-- last page. To stop the test without removing the row, set enabled = false.
BEGIN;
DELETE FROM public.system_flags WHERE key = 'survey_2_details';
COMMIT;
