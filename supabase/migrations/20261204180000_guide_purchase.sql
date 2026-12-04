-- Paid guides (sync 4 Dec 2026; Fatih: "Let's implement A on staging"): one row per checkout of a
-- guide, from the click on "Unlock" until the money is in, and after (features/guide-purchase). A
-- guide's buyer has no survey, report or account, and payment.user_id is NOT NULL, so the purchase
-- lives here, as pay to start's does in prepaid_report_access. The bearer token in an httpOnly
-- cookie, and in the private link the confirmation email carries, is what ties a browser to it; it
-- never goes into Stripe. Additive only. Follows 20261204020000.
-- Rollback: supabase/rollbacks/20261204180000_guide_purchase_down.sql
-- migration-lint: ignore (the three indexes are built on a new, empty table in the same
--   transaction as the table: CREATE INDEX CONCURRENTLY cannot run in a transaction and would
--   spare no lock here)
--
-- status: pending (a checkout is open) → paid (Stripe settled it: the session paid and its
--   PaymentIntent succeeded) or expired (the session ran out unpaid; a new session may reuse the
--   row). A full refund or an opened dispute turns a paid row to refunded; a won dispute turns it
--   back to paid. A refund before the payment was confirmed also ends in refunded.
-- guide: which guide was bought. body_confidence is the only one today.
-- list_price_cents: the price the page showed; amount_cents: what Stripe charged (a promotion code
--   can make it lower).
-- is_test: bought from a staff address (shared/env/staff-email.ts), left out of the numbers.
-- utm_tracker: the page's attribution snapshot at checkout (shared/url/utm.ts).
--
-- Service role only.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.guide_purchase (
  id                       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token                    text NOT NULL CHECK (token ~ '^gde_[A-Za-z0-9]{32}$'),
  guide                    text NOT NULL CHECK (guide ~ '^[a-z][a-z0-9_]{1,63}$'),
  status                   text NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'paid', 'refunded', 'expired')),
  stripe_session_id        text,
  stripe_payment_intent_id text,
  amount_cents             integer CHECK (amount_cents >= 0),
  list_price_cents         integer NOT NULL CHECK (list_price_cents > 0),
  currency                 text NOT NULL DEFAULT 'EUR' CHECK (currency ~ '^[A-Z]{3}$'),
  customer_email           text CHECK (char_length(customer_email) <= 320),
  is_test                  boolean NOT NULL DEFAULT false,
  utm_tracker              text CHECK (char_length(utm_tracker) <= 1000),
  paid_at                  timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS guide_purchase_token_key
  ON public.guide_purchase (token);
CREATE UNIQUE INDEX IF NOT EXISTS guide_purchase_session_key
  ON public.guide_purchase (stripe_session_id) WHERE stripe_session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS guide_purchase_payment_intent_idx
  ON public.guide_purchase (stripe_payment_intent_id) WHERE stripe_payment_intent_id IS NOT NULL;

ALTER TABLE public.guide_purchase ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.guide_purchase FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.guide_purchase TO service_role;
REVOKE ALL ON SEQUENCE public.guide_purchase_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.guide_purchase_id_seq TO service_role;

COMMENT ON TABLE public.guide_purchase IS
  'Paid guides (features/guide-purchase): one row per checkout, tied to the buyer''s browser by a bearer token. Service role only.';

COMMIT;
