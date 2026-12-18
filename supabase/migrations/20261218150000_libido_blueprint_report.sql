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

-- One checkout per row; paid opens the report (unlocked_at on the response).
CREATE TABLE IF NOT EXISTS public.libido_blueprint_payment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  response_id uuid NOT NULL REFERENCES public.libido_blueprint_response (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  stripe_session_id text UNIQUE,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL DEFAULT 'eur',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'failed')),
  paid_at timestamptz
);

CREATE INDEX IF NOT EXISTS libido_blueprint_payment_response_idx
  ON public.libido_blueprint_payment (response_id);

COMMENT ON TABLE public.libido_blueprint_payment IS
  'Libido Blueprint: one Stripe checkout per row, its chosen amount and whether it was paid.';

ALTER TABLE public.libido_blueprint_contact ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.libido_blueprint_payment ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.libido_blueprint_contact FROM anon, authenticated;
REVOKE ALL ON public.libido_blueprint_payment FROM anon, authenticated;

COMMIT;
