-- Rollback of 20261216120000_choose_to_pay_emails.sql: the five switches and the 'held' status.
-- A missing switch reads as off, so the emails stop and the day-1 gift job runs again as
-- initial_unlock_gift_email says. Their sends stay in email_journey_send. The holdout's held rows
-- go, since the old rule refuses them: export them first if a readout still needs them.

BEGIN;

SET LOCAL lock_timeout = '5s';

DELETE FROM public.system_flags
 WHERE key IN ('email_i3_price', 'email_i4_price', 'email_u2', 'email_u3', 'email_u5');

DELETE FROM public.email_journey_send WHERE status = 'held';

ALTER TABLE public.email_journey_send DROP CONSTRAINT email_journey_send_status_check;
ALTER TABLE public.email_journey_send ADD CONSTRAINT email_journey_send_status_check
  CHECK (status IN ('claimed', 'sent', 'failed'));

COMMIT;
