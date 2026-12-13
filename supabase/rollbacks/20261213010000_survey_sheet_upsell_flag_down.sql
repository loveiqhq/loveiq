-- Rollback: remove the `survey_sheet_upsell` switch's row.
-- The code reads the switch with the default OFF, so without the row no reader meets the premium
-- survey offer. To stop it without removing the row, set enabled = false.
BEGIN;
DELETE FROM public.system_flags WHERE key = 'survey_sheet_upsell';
COMMIT;
