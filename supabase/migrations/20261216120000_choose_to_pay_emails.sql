-- Mark's Choose to Pay journey (canvas FyCZBkAZcRG3QrPonPkDy3, 7 Dec 2026): one switch for each of
-- its five new emails, all OFF until its trial send is approved. Rollback:
-- supabase/rollbacks/20261216120000_choose_to_pay_emails_down.sql
--
-- The hourly email-journeys job sends them (features/email-journeys/server/journeys.ts) and
-- claims each in email_journey_send, as every journey email. One table change: a row there may
-- also read 'held', a reader Mark's holdout kept the email from (2 in 10 of the readers of I4,
-- U2, U3 and U5; features/email-journeys/logic/holdout.ts). The row is what a readout compares
-- against, and it stops that email ever going to them. Widening a CHECK accepts every existing
-- row. The rule's name is the one Postgres gave the inline CHECK of
-- 20261108230000_email_journeys: if production's differs, the DROP fails and the whole
-- migration with it, before anything changes.
--
-- email_i3_price is also read by the day-1 gift job (app/api/cron/initial-unlock-gift): while it
-- is on, nobody is gifted, whatever initial_unlock_gift_email says.

BEGIN;

SET LOCAL lock_timeout = '5s';

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('email_i3_price', false,
    'I3, "You choose the price": a day after the survey, to a reader the price page stopped who holds nothing. On: it replaces the day-1 gift, and the gift job stands down. Needs Choose your price on.'),
  ('email_i4_price', false,
    'I4, "Price reminder": a day after I3, to a reader who still holds nothing. Needs Choose your price on. 2 in 10 held out.'),
  ('email_u2', false,
    'U2, "The rest of your report": 3 hours after the Core Archetype opened, at any price chosen (EUR 0 included). Not after the full report. 2 in 10 held out.'),
  ('email_u3', false,
    'U3, "A chapter from your full report": a day after the Core Archetype opened; quotes the reader''s own Accelerators & Brakes. Not after the full report. 2 in 10 held out.'),
  ('email_u5', false,
    'U5, "Your EUR 10 credit": five days after the Core Archetype opened. Not after the full report. 2 in 10 held out.')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.email_journey_send DROP CONSTRAINT email_journey_send_status_check;
ALTER TABLE public.email_journey_send ADD CONSTRAINT email_journey_send_status_check
  CHECK (status IN ('claimed', 'sent', 'failed', 'held'));

COMMIT;
