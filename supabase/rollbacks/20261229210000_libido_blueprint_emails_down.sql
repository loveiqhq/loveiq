-- Rollback for 20261229210000_libido_blueprint_emails. Roll the code back first: it saves a survey under
-- the id its link was made from.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The save as 20261225230000 wrote it.
CREATE OR REPLACE FUNCTION public.libido_blueprint_save(p_response jsonb, p_contact jsonb)
RETURNS uuid
LANGUAGE sql
SET search_path = ''
AS $$
  WITH saved AS (
    INSERT INTO public.libido_blueprint_response
      (spec_version, consent_version, consent_at, answers, result, report_token_hash, report_version,
       previous_response_id, utm_source, utm_medium, utm_campaign)
    SELECT r.spec_version, r.consent_version, r.consent_at, r.answers, r.result, r.report_token_hash,
           r.report_version, r.previous_response_id, r.utm_source, r.utm_medium, r.utm_campaign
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
