-- Libido Blueprint, the report (18 Dec 2026): the private link, the details kept apart from the answers,
-- the payment that opens the full report, and the AI paragraphs written for it (Fatih's "What happens
-- when" table: answers, scores and reasons in one record, name and email in a separate one). Staging
-- only until launch: the tables are not on production yet.

-- migration-lint: ignore. Plain indexes, not CONCURRENTLY (which can't run in a transaction): two of
-- the tables are created empty here, and libido_blueprint_response holds only a few staging test rows.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.libido_blueprint_response
  ADD COLUMN IF NOT EXISTS report_token_hash text,
  ADD COLUMN IF NOT EXISTS report_version text,
  ADD COLUMN IF NOT EXISTS unlocked_at timestamptz,
  ADD COLUMN IF NOT EXISTS previous_response_id uuid
    REFERENCES public.libido_blueprint_response (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ai jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS libido_blueprint_response_report_token_hash_key
  ON public.libido_blueprint_response (report_token_hash);

COMMENT ON COLUMN public.libido_blueprint_response.report_token_hash IS
  'sha256 of the private report link''s token; the token itself is only in the link.';
COMMENT ON COLUMN public.libido_blueprint_response.report_version IS
  'The rules and texts the report was built with (spec version and text library date).';
COMMENT ON COLUMN public.libido_blueprint_response.unlocked_at IS
  'When a payment opened the full report; null while only the free part shows.';
COMMENT ON COLUMN public.libido_blueprint_response.previous_response_id IS
  'A retake: the earlier report of the same person, which stays next to this one.';
COMMENT ON COLUMN public.libido_blueprint_response.ai IS
  'The AI paragraph per reason page once written: { D1: { text, source, attempts, model, at } }.';

-- The details screen, apart from the answers: deleting a person deletes this with their response.
CREATE TABLE IF NOT EXISTS public.libido_blueprint_contact (
  response_id uuid PRIMARY KEY REFERENCES public.libido_blueprint_response (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  email text NOT NULL,
  name text,
  country text,
  newsletter_optin boolean NOT NULL DEFAULT false,
  optin_terms_version text
);

CREATE INDEX IF NOT EXISTS libido_blueprint_contact_email_idx
  ON public.libido_blueprint_contact (lower(email));

COMMENT ON TABLE public.libido_blueprint_contact IS
  'Libido Blueprint: name, email, country and newsletter opt-in from the details screen, one per response.';

-- One checkout per row; paid opens the report (unlocked_at on the response). A full refund or an
-- opened dispute makes it refunded and locks the report again, unless another paid row still opens it
-- (features/libido-blueprint/server/payment.ts).
CREATE TABLE IF NOT EXISTS public.libido_blueprint_payment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  response_id uuid NOT NULL REFERENCES public.libido_blueprint_response (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  stripe_session_id text UNIQUE,
  stripe_payment_intent_id text,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  amount_paid_cents integer CHECK (amount_paid_cents >= 0),
  currency text NOT NULL DEFAULT 'eur',
  price_option text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'expired', 'failed', 'refunded')),
  is_test boolean NOT NULL DEFAULT false,
  paid_at timestamptz
);

CREATE INDEX IF NOT EXISTS libido_blueprint_payment_response_idx
  ON public.libido_blueprint_payment (response_id);
CREATE INDEX IF NOT EXISTS libido_blueprint_payment_intent_idx
  ON public.libido_blueprint_payment (stripe_payment_intent_id);

COMMENT ON TABLE public.libido_blueprint_payment IS
  'Libido Blueprint: one Stripe checkout per row, its chosen amount and whether it was paid.';
COMMENT ON COLUMN public.libido_blueprint_payment.amount_cents IS
  'The price the reader chose (a tile or their own amount), tax included; never 0.';
COMMENT ON COLUMN public.libido_blueprint_payment.amount_paid_cents IS
  'What Stripe settled, after any promotion code; null until paid. Revenue reads this.';
COMMENT ON COLUMN public.libido_blueprint_payment.price_option IS
  'The pick on the price sheet: a tile (fair, tight399, support) or custom.';
COMMENT ON COLUMN public.libido_blueprint_payment.stripe_payment_intent_id IS
  'Stamped when the payment is confirmed: refunds and disputes find the row by it.';
COMMENT ON COLUMN public.libido_blueprint_payment.is_test IS
  'A staff payer (ADMIN_TEST_EMAIL_REGEX on Stripe''s email): left out of revenue and purchase events.';

ALTER TABLE public.libido_blueprint_contact ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.libido_blueprint_payment ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.libido_blueprint_contact FROM anon, authenticated;
REVOKE ALL ON public.libido_blueprint_payment FROM anon, authenticated;

-- Production's default privileges give posthog_readonly SELECT on every new table, and PostHog's
-- data warehouse syncs what it can read. These four hold the licensed wording, answers about a
-- person's sex life and mood, their email and their payments: none of it goes to PostHog (as with
-- the newsletter's tables). The role exists on production only, hence the guard.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'posthog_readonly') THEN
    REVOKE ALL ON public.libido_blueprint_text, public.libido_blueprint_response,
      public.libido_blueprint_contact, public.libido_blueprint_payment FROM posthog_readonly;
  END IF;
END
$$;

COMMIT;
