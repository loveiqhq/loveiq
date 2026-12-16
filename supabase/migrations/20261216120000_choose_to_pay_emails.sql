-- Mark's Choose to Pay journey (canvas FyCZBkAZcRG3QrPonPkDy3, 7 Dec 2026): one switch for each of
-- its five new emails, all OFF until its trial send is approved. Rollback:
-- supabase/rollbacks/20261216120000_choose_to_pay_emails_down.sql
--
-- The hourly email-journeys job sends them (features/email-journeys/server/journeys.ts) and
-- claims each in email_journey_send, as every journey email. No table changes.
--
-- email_i3_price is also read by the day-1 gift job (app/api/cron/initial-unlock-gift): while it
-- is on, nobody is gifted, whatever initial_unlock_gift_email says.

BEGIN;

SET LOCAL lock_timeout = '5s';

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('email_i3_price', false,
    'I3, "You choose the price": a day after the survey, to a reader the price page stopped who holds nothing. On: it replaces the day-1 gift, and the gift job stands down. Needs Choose your price on.'),
  ('email_i4_price', false,
    'I4, "Price reminder": a day after I3, to a reader who still holds nothing. Needs Choose your price on.'),
  ('email_u2', false,
    'U2, "The rest of your report": 3 hours after the Core Archetype opened, at any price chosen (EUR 0 included). Not after the full report.'),
  ('email_u3', false,
    'U3, "A chapter from your full report": a day after the Core Archetype opened; quotes the reader''s own Accelerators & Brakes. Not after the full report.'),
  ('email_u5', false,
    'U5, "Your EUR 10 credit": five days after the Core Archetype opened. Not after the full report.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
