-- Rollback: remove the `survey_guide_all` switch's row.
-- The code reads the switch with the default OFF, so without the row the guide is Survey 2.0's
-- alone again. To stop the guide for everyone without removing the row, set enabled = false.
BEGIN;
DELETE FROM public.system_flags WHERE key = 'survey_guide_all';
COMMIT;
