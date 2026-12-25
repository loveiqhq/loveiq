-- Libido Blueprint: how far people get, and which ad brings the tests that are finished and paid.
--
-- On the company's site Google Analytics and PostHog wait for the visitor's yes to cookies, and most
-- visitors never give one. So what the team steers by comes from our own tables, for everyone:
--
--   libido_blueprint_step       the start page opened, a survey started, each part of it reached, and on
--                               a report not paid for yet its opening, its paywall and its prices
--                               (features/libido-blueprint/logic/steps.ts), posted to /api/funnel-event.
--                               A table of its own, because PostHog copies funnel_event from production
--                               and the privacy policy says none of the tools gets these (§7.4).
--   libido_blueprint_response   utm_source, utm_medium and utm_campaign of the visit that finished the
--                               survey, cleaned as the steps' are. Its payments follow from the row.
--
-- APPLY BEFORE THE DEPLOY: the route writes the steps, the save writes the columns, a payment reads them.
-- Rollback: supabase/rollbacks/20261225230000_libido_blueprint_own_counts_down.sql

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.libido_blueprint_step (
  event_type TEXT NOT NULL CHECK (event_type IN (
    'libido_view', 'libido_start',
    'libido_part_1', 'libido_part_2', 'libido_part_3', 'libido_part_4', 'libido_part_5',
    'libido_closing', 'libido_details',
    'libido_report', 'libido_paywall', 'libido_prices'
  )),
  day DATE NOT NULL,
  visitor_id UUID NOT NULL,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  -- In the order it is read: one step over some days.
  PRIMARY KEY (event_type, day, visitor_id)
);

COMMENT ON TABLE public.libido_blueprint_step IS
  'Libido Blueprint: how far people get, one row per visitor, Berlin day and step.';
COMMENT ON COLUMN public.libido_blueprint_step.day IS
  'The Berlin day. A report''s steps carry the day its survey was finished.';
COMMENT ON COLUMN public.libido_blueprint_step.visitor_id IS
  'The browser''s id, or without a yes to cookies one that lasts as long as the page. A report''s steps: an id made from its link.';

ALTER TABLE public.libido_blueprint_step ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.libido_blueprint_step FROM anon, authenticated;

-- As with the other Libido tables: production's default privileges would give it to PostHog's copy.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'posthog_readonly') THEN
    REVOKE ALL ON public.libido_blueprint_step FROM posthog_readonly;
  END IF;
END
$$;

ALTER TABLE public.libido_blueprint_response
  ADD COLUMN IF NOT EXISTS utm_source TEXT,
  ADD COLUMN IF NOT EXISTS utm_medium TEXT,
  ADD COLUMN IF NOT EXISTS utm_campaign TEXT;

COMMENT ON COLUMN public.libido_blueprint_response.utm_source IS
  'The ad, email or site that brought the visit which finished the survey: its link''s utm_source, else the site the link was on. NULL: neither.';

-- The save of 20261225100000, with the three columns.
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
