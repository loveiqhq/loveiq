-- Libido Blueprint (Desire Blueprint on the board), 2 Dec 2026: the survey's licensed wording and its
-- finished responses (features/libido-blueprint, Sanjin's spec v1.1).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- The SESII-W/M and SDI-2 wording is licensed and confidential and the repo is public, so it lives here,
-- filled from Sanjin's sheet by scripts/libido-blueprint/load-licensed-text.ts. One row per item id, or
-- "intro.sesii" / "intro.sdi2": the question, then its answer labels in value order (a scale: its two ends).
CREATE TABLE IF NOT EXISTS public.libido_blueprint_text (
  key text PRIMARY KEY,
  text text NOT NULL,
  labels text[],
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.libido_blueprint_text IS
  'Libido Blueprint: licensed SESII-W/M and SDI-2 wording by item id (never in the public repo).';

-- One finished survey: the answers as given (spec sheet Data), the result computed on the server, and the
-- versions of the spec and of the consent the person agreed to.
CREATE TABLE IF NOT EXISTS public.libido_blueprint_response (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  spec_version text NOT NULL,
  consent_version text NOT NULL,
  answers jsonb NOT NULL,
  result jsonb NOT NULL
);

COMMENT ON TABLE public.libido_blueprint_response IS
  'Libido Blueprint: one finished survey (answers, server-computed result, spec and consent versions).';

ALTER TABLE public.libido_blueprint_text ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.libido_blueprint_response ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.libido_blueprint_text FROM anon, authenticated;
REVOKE ALL ON public.libido_blueprint_response FROM anon, authenticated;

COMMIT;
