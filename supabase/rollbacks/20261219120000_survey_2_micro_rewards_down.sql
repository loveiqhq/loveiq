-- Rollback: remove the `survey_2_micro_rewards` switch's row and the SQL draw.
-- The code reads the switch with the default OFF, so without the row no new run gets the
-- micro-rewards. To stop the test without removing the row, set enabled = false.
BEGIN;
SET LOCAL lock_timeout = '5s';
DELETE FROM public.system_flags WHERE key = 'survey_2_micro_rewards';
DROP FUNCTION IF EXISTS public.micro_rewards_arm(text);
COMMIT;
