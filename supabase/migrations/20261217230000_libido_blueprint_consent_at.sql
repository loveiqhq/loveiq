-- Libido Blueprint, Survey Spec v1.4 (16 Dec 2026): store when consent was given, next to the
-- consent wording's version (Logic L14, Data sheet "consent_at, consent_terms_version"). Staging only
-- until launch: the table is not on production yet.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.libido_blueprint_response ADD COLUMN IF NOT EXISTS consent_at timestamptz;

COMMENT ON COLUMN public.libido_blueprint_response.consent_at IS
  'When the person pressed "I agree" on the consent screen (L14); consent_version names its wording.';

COMMIT;
