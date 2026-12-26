-- Libido Blueprint: a finished survey is saved in one step (code review, 25 Dec 2026). Its answers and the
-- details screen's email are rows of two tables. Written one after the other, a failure in between left
-- answers about someone's sex life with no email: no request to see or erase them could ever find them.
--
-- Apply before the deploy: the submit calls this function, and fails without it.
-- Rollback: supabase/rollbacks/20261225100000_libido_blueprint_save_down.sql

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.libido_blueprint_save(p_response jsonb, p_contact jsonb)
RETURNS uuid
LANGUAGE sql
SET search_path = ''
AS $$
  WITH saved AS (
    INSERT INTO public.libido_blueprint_response
      (spec_version, consent_version, consent_at, answers, result, report_token_hash, report_version,
       previous_response_id)
    SELECT r.spec_version, r.consent_version, r.consent_at, r.answers, r.result, r.report_token_hash,
           r.report_version, r.previous_response_id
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

COMMENT ON FUNCTION public.libido_blueprint_save(jsonb, jsonb) IS
  'Saves one finished Libido Blueprint survey, its answers and its details screen, or neither; returns the response id.';

REVOKE ALL ON FUNCTION public.libido_blueprint_save(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.libido_blueprint_save(jsonb, jsonb) TO service_role;

COMMIT;
