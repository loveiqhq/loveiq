-- Libido Blueprint: what a reader asks for on the report's last pages, so the promise on screen can
-- be kept: "Reminder set for {date}" (Track your change), "Notify me when this guide is ready" and the
-- therapist card (coming soon), and the Novelty and Play guide, which is not written yet (with the
-- price they chose). One row per report and kind; turning it off stamps cancelled_at.
-- The emails that keep these promises come later, behind LIBIDO_BLUEPRINT_EMAILS.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.libido_blueprint_request (
  response_id uuid NOT NULL REFERENCES public.libido_blueprint_response (id) ON DELETE CASCADE,
  kind text NOT NULL
    CHECK (kind IN ('retake_reminder', 'stress_guide', 'therapist', 'novelty_guide')),
  remind_on date,
  price text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  PRIMARY KEY (response_id, kind)
);

COMMENT ON TABLE public.libido_blueprint_request IS
  'Libido Blueprint: a reader''s reminder and notify-me requests from the report, one per kind.';
COMMENT ON COLUMN public.libido_blueprint_request.remind_on IS
  'retake_reminder only: the day the reader asked to be reminded to retake the test.';
COMMENT ON COLUMN public.libido_blueprint_request.price IS
  'novelty_guide only: the price the reader chose for the guide that is not written yet.';

ALTER TABLE public.libido_blueprint_request ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.libido_blueprint_request FROM anon, authenticated;

-- As with the other Libido tables: nothing about a reader goes to PostHog's data warehouse.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'posthog_readonly') THEN
    REVOKE ALL ON public.libido_blueprint_request FROM posthog_readonly;
  END IF;
END
$$;

COMMIT;
