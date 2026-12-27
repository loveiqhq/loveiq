-- Libido Blueprint, the State of Desire offer after C7 (Survey Spec v1.5, Flow "Short screens": a
-- fact with an offer): "I am interested in the study. Email me a 5€ off code." A tick is consent, kept
-- with the details apart from the answers: when the survey carrying it was submitted, and the version
-- of the box's words (DESIRE_SHEET_COPY_VERSION: the survey shows the main survey's sheet). Nothing
-- sends the code by itself; Mark sends it by hand. Staging only until launch.
--
-- Apply before the deploy: the submit writes these columns for a ticked box, and its insert fails
-- without them. Rollback: supabase/rollbacks/20261219100000_libido_blueprint_state_of_desire_down.sql

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.libido_blueprint_contact
  ADD COLUMN IF NOT EXISTS state_of_desire_opt_in_at timestamptz,
  ADD COLUMN IF NOT EXISTS state_of_desire_opt_in_version text;

COMMENT ON COLUMN public.libido_blueprint_contact.state_of_desire_opt_in_at IS
  'When the survey with a ticked State of Desire box (email me a 5€ off code) was submitted. Null: not ticked.';
COMMENT ON COLUMN public.libido_blueprint_contact.state_of_desire_opt_in_version IS
  'The version of the box''s words the tick was given under (DESIRE_SHEET_COPY_VERSION).';

-- PostHog's copy of the database gets the details without the name: the screen says of it "Only used
-- in our emails", and the privacy policy says it stays out (§7.4). Here, not in PostHog's settings
-- alone: with a column missing, a copy of the whole table fails. A database without the role skips this.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'posthog_readonly') THEN
    REVOKE ALL ON public.libido_blueprint_contact FROM posthog_readonly;
    GRANT SELECT (response_id, created_at, email, country, newsletter_optin, optin_terms_version,
        state_of_desire_opt_in_at, state_of_desire_opt_in_version)
      ON public.libido_blueprint_contact TO posthog_readonly;
  END IF;
END
$$;

COMMIT;
