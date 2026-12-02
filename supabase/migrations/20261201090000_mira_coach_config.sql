-- Coach studio (board 09, "Coach config · Mira (admin)", Marcus and Sanjin; Eman 1 Dec 2026: "lets do
-- 2. do evrtyhing is done that needs to be done"): every coach's settings, kept as versions. The
-- team edits a draft in AP › AI coach › Coach studio and publishes it; Mira reads the published
-- version (features/mira/server/coach-config.ts) and falls back to the settings in code when there
-- is none. Additive only. Follows 20261124010000.
-- Rollback: supabase/rollbacks/20261201090000_mira_coach_config_down.sql
-- migration-lint: ignore (the two unique indexes are built on a new, empty table in the same
--   transaction as the table: CREATE INDEX CONCURRENTLY cannot run in a transaction and would
--   spare no lock here)
--
-- mira_coach_config: one row per saved version of one coach's settings (config, the shape in
--   coach-config.ts). status: draft (at most one per coach, what the studio edits), published (at
--   most one per coach, what the app uses) or archived (an older published version, kept for the
--   history and for restoring). version counts per coach; a draft carries the number it will be
--   published under.
-- mira_save_coach_draft: writes the coach's draft, creating it (the next number) when there is
--   none. p_expected_saved_at is the draft the editor started from: when someone saved or published
--   in between, it refuses with 40001 instead of overwriting their work (NULL skips the check).
-- mira_publish_coach_config: archives the published version and publishes the draft, in one
--   transaction, under the same check; P0002 when there is no draft.
-- mira_message.config_version: the published version that wrote an assistant message; NULL for
--   messages written from the settings in code (all of them before this file).
--
-- Service role only, like every other Mira object.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.mira_coach_config (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  coach        text NOT NULL CHECK (coach ~ '^[a-z][a-z0-9-]{1,31}$'),
  version      integer NOT NULL CHECK (version > 0),
  status       text NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
  config       jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  note         text CHECK (char_length(note) <= 500),
  saved_by     text NOT NULL CHECK (char_length(saved_by) <= 320),
  saved_at     timestamptz NOT NULL DEFAULT now(),
  published_by text CHECK (char_length(published_by) <= 320),
  published_at timestamptz,
  UNIQUE (coach, version)
);

CREATE UNIQUE INDEX IF NOT EXISTS mira_coach_config_one_draft
  ON public.mira_coach_config (coach) WHERE status = 'draft';
CREATE UNIQUE INDEX IF NOT EXISTS mira_coach_config_one_published
  ON public.mira_coach_config (coach) WHERE status = 'published';

ALTER TABLE public.mira_coach_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mira_coach_config FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.mira_coach_config IS
  'Coach studio (AP › AI coach): each coach''s settings as versions. One draft and one published per coach; Mira reads the published one.';

CREATE OR REPLACE FUNCTION public.mira_save_coach_draft(
  p_coach text,
  p_config jsonb,
  p_by text,
  p_expected_saved_at timestamptz
)
RETURNS json
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  d record;
  next_version integer;
  out json;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('mira_coach_config:' || p_coach));
  SELECT id, saved_at INTO d
    FROM mira_coach_config
   WHERE coach = p_coach AND status = 'draft'
   FOR UPDATE;
  IF FOUND THEN
    IF p_expected_saved_at IS NOT NULL AND d.saved_at <> p_expected_saved_at THEN
      RAISE EXCEPTION 'the draft changed since it was opened' USING ERRCODE = '40001';
    END IF;
    UPDATE mira_coach_config
       SET config = p_config, saved_by = p_by, saved_at = clock_timestamp()
     WHERE id = d.id
    RETURNING json_build_object('version', version, 'saved_at', saved_at) INTO out;
    RETURN out;
  END IF;
  IF p_expected_saved_at IS NOT NULL THEN
    -- The draft this editor opened was published (or replaced) by someone else meanwhile.
    RAISE EXCEPTION 'the draft changed since it was opened' USING ERRCODE = '40001';
  END IF;
  SELECT coalesce(max(version), 0) + 1 INTO next_version FROM mira_coach_config WHERE coach = p_coach;
  INSERT INTO mira_coach_config (coach, version, status, config, saved_by, saved_at)
  VALUES (p_coach, next_version, 'draft', p_config, p_by, clock_timestamp())
  RETURNING json_build_object('version', version, 'saved_at', saved_at) INTO out;
  RETURN out;
END
$$;

CREATE OR REPLACE FUNCTION public.mira_publish_coach_config(
  p_coach text,
  p_by text,
  p_note text,
  p_expected_saved_at timestamptz
)
RETURNS json
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  d record;
  out json;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('mira_coach_config:' || p_coach));
  SELECT id, saved_at INTO d
    FROM mira_coach_config
   WHERE coach = p_coach AND status = 'draft'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'there is no draft to publish' USING ERRCODE = 'P0002';
  END IF;
  IF p_expected_saved_at IS NOT NULL AND d.saved_at <> p_expected_saved_at THEN
    RAISE EXCEPTION 'the draft changed since it was opened' USING ERRCODE = '40001';
  END IF;
  UPDATE mira_coach_config SET status = 'archived' WHERE coach = p_coach AND status = 'published';
  UPDATE mira_coach_config
     SET status = 'published',
         published_by = p_by,
         published_at = clock_timestamp(),
         note = nullif(left(btrim(coalesce(p_note, '')), 500), '')
   WHERE id = d.id
  RETURNING json_build_object('version', version, 'published_at', published_at) INTO out;
  RETURN out;
END
$$;

REVOKE ALL ON FUNCTION public.mira_save_coach_draft(text, jsonb, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mira_publish_coach_config(text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mira_save_coach_draft(text, jsonb, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.mira_publish_coach_config(text, text, text, timestamptz) TO service_role;

ALTER TABLE public.mira_message
  ADD COLUMN IF NOT EXISTS config_version integer CHECK (config_version > 0);

COMMENT ON COLUMN public.mira_message.config_version IS
  'The published coach-studio version (mira_coach_config.version, coach mira) that wrote this assistant message; NULL when the settings in code did.';

COMMIT;
