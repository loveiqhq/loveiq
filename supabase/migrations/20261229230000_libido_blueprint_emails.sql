-- Libido Blueprint: Mark's emails (29 Dec 2026).
--
--   libido_blueprint_save   takes the survey's id. A report's private link is made from it before it is
--                           saved (reportLink, features/libido-blueprint/server/store.ts), so that a later
--                           email can carry the link again, although only its hash is kept.
--   email_journey_send      takes these emails too: 'libido:<report id>', and 'libido:<report id>-payer'
--                           for the receipt's copy to a buyer who isn't the reader. The rule's name is the
--                           one Postgres gave the inline CHECK of 20261108230000: if production's differs,
--                           the DROP fails and nothing here changes.
--   libido_blueprint_request
--                           keeps one more kind, held_back: the answer to our last email, "What held you
--                           back?". Its codes are UNLOCK_REASONS (features/unlock-feedback/logic/reasons.ts).
--   system_flags            a switch for each follow-up, all OFF (features/libido-blueprint/logic/journey.ts).
--
-- APPLY BEFORE THE DEPLOY: without it a survey is saved under another id than its link was made from.
-- Its link still opens it, but no later email can carry it. AP's Libido Blueprint page can't be read
-- either: it asks for the new column.
-- Rollback: supabase/rollbacks/20261229230000_libido_blueprint_emails_down.sql

BEGIN;
SET LOCAL lock_timeout = '5s';

-- The save of 20261225230000, with the id.
CREATE OR REPLACE FUNCTION public.libido_blueprint_save(p_response jsonb, p_contact jsonb)
RETURNS uuid
LANGUAGE sql
SET search_path = ''
AS $$
  WITH saved AS (
    INSERT INTO public.libido_blueprint_response
      (id, spec_version, consent_version, consent_at, answers, result, report_token_hash, report_version,
       previous_response_id, utm_source, utm_medium, utm_campaign)
    SELECT COALESCE(r.id, gen_random_uuid()), r.spec_version, r.consent_version, r.consent_at, r.answers,
           r.result, r.report_token_hash, r.report_version, r.previous_response_id, r.utm_source,
           r.utm_medium, r.utm_campaign
      FROM jsonb_populate_record(NULL::public.libido_blueprint_response, p_response) r
    RETURNING id
  )
  INSERT INTO public.libido_blueprint_contact
    (response_id, email, name, newsletter_optin, optin_terms_version, state_of_desire_opt_in_at,
     state_of_desire_opt_in_version)
  SELECT saved.id, c.email, c.name, c.newsletter_optin, c.optin_terms_version, c.state_of_desire_opt_in_at,
         c.state_of_desire_opt_in_version
    FROM saved, jsonb_populate_record(NULL::public.libido_blueprint_contact, p_contact) c
  RETURNING response_id;
$$;

ALTER TABLE public.email_journey_send DROP CONSTRAINT email_journey_send_target_check;
ALTER TABLE public.email_journey_send ADD CONSTRAINT email_journey_send_target_check
  CHECK (target ~ '^(session|sub|prepaid|libido):[A-Za-z0-9-]{1,64}$');

ALTER TABLE public.libido_blueprint_request
  ADD COLUMN IF NOT EXISTS answer text,
  DROP CONSTRAINT libido_blueprint_request_kind_check,
  ADD CONSTRAINT libido_blueprint_request_kind_check
    CHECK (kind IN ('retake_reminder', 'stress_guide', 'therapist', 'novelty_guide', 'held_back')),
  DROP CONSTRAINT IF EXISTS libido_blueprint_request_answer_check,
  ADD CONSTRAINT libido_blueprint_request_answer_check
    CHECK (CASE WHEN kind = 'held_back'
                THEN answer IS NOT NULL
                     AND answer IN ('too_expensive', 'low_value', 'free_enough', 'unclear_content',
                                    'result_off', 'privacy', 'time_commitment', 'other')
                ELSE answer IS NULL END);
COMMENT ON COLUMN public.libido_blueprint_request.answer IS
  'held_back only: the reader''s last answer to our email "What held you back?".';

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('email_libido_i2', false,
    'Libido Blueprint, I2 "What the full report opens": 3 hours after the survey, while the report is locked. 2 in 10 held out.'),
  ('email_libido_i3', false,
    'Libido Blueprint, I3 "You choose the price": a day after the survey, while the report is locked. Nobody held out.'),
  ('email_libido_i4', false,
    'Libido Blueprint, I4 "The rest is still waiting": a day after I3 went, while the report is locked. 2 in 10 held out.'),
  ('email_libido_u2', false,
    'Libido Blueprint, U2 "The rest of your report": three days after the survey, while the report is locked. 2 in 10 held out.'),
  ('email_libido_u3', false,
    'Libido Blueprint, U3 "A chapter from a sample report": four days after the survey, while the report is locked. 2 in 10 held out.'),
  ('email_libido_u4', false,
    'Libido Blueprint, U4 "A call with Mark and Marcus": five days after the survey, while the report is locked, 20 invitations a week. Needs the booking page (LIBIDO_FOUNDER_CALL_URL) and somebody who sends the free code after each call. 2 in 10 held out.'),
  ('email_libido_u5', false,
    'Libido Blueprint, U5 "Still your price": six days after the survey, while the report is locked. 2 in 10 held out.'),
  ('email_libido_u6', false,
    'Libido Blueprint, U6 "What held you back?": a week after the survey, while the report is locked. The last one. 2 in 10 held out.'),
  ('email_libido_c2', false,
    'Libido Blueprint, C2 "Back into your report": a day after the full report was bought. 2 in 10 held out.'),
  ('email_libido_c3', false,
    'Libido Blueprint, C3 "Could this help a friend?": day 3 after the purchase. An invitation to take the test, never the report''s link. 2 in 10 held out.'),
  ('email_libido_c4', false,
    'Libido Blueprint, C4 "Why keep this to yourself?": day 5 after the purchase, the last one. 2 in 10 held out.'),
  ('email_libido_sd', false,
    'Libido Blueprint, SD "State of Desire code": €5 off by email for whoever ticked for it, instead of the Slack line to Mark. Needs the report''s page and its Stripe coupon.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
