-- Rollback of 20261205171500_email_template_tracking. The webhook keeps working without the two
-- columns: it writes each claim again without them (a warning each time), and AP-Analytics shows
-- "All emails by template" as unavailable until the code goes too.
--
-- Apply: psql "…" -v ON_ERROR_STOP=1 -c "set lock_timeout = '5s'" -f supabase/rollbacks/20261205171500_email_template_tracking_down.sql

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.ap_email_templates(date, date);

ALTER TABLE public.resend_webhook_event
  DROP COLUMN IF EXISTS message_id,
  DROP COLUMN IF EXISTS template;

NOTIFY pgrst, 'reload schema';

COMMIT;
