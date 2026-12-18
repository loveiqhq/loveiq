-- Rollback: remove the `survey_2_details` switch's row and survey_submission.details_arm.
-- The code reads the switch with the default OFF, so without the row every new run gets today's
-- last page. To stop the test without removing the row, set enabled = false. Dropping the column
-- loses the versions runs were asked; the survey route then stamps consent without it.
BEGIN;
DELETE FROM public.system_flags WHERE key = 'survey_2_details';
ALTER TABLE public.survey_submission DROP COLUMN IF EXISTS details_arm;
COMMIT;
