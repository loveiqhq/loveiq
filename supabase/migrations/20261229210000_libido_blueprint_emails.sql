-- Libido Blueprint: Mark's emails (29 Dec 2026).
--
--   libido_blueprint_save   takes the survey's id. A report's private link is made from it before it is
--                           saved (reportLink, features/libido-blueprint/server/store.ts), so that a later
--                           email can carry the link again, although only its hash is kept.
--
-- APPLY BEFORE THE DEPLOY: without it a survey is saved under another id than its link was made from.
-- Its link still opens it, but no later email can carry it.
-- Rollback: supabase/rollbacks/20261229210000_libido_blueprint_emails_down.sql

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

COMMIT;
