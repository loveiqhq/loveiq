-- Coach studio: a save or publish from an out-of-date screen is refused at once (HTTP 409), and a
-- screen opened with no draft can no longer overwrite a draft someone saved meanwhile (the coach
-- studio's end-to-end test, 13 Dec 2026). Replaces the two functions of 20261201090000 with the
-- same signatures; CREATE OR REPLACE keeps their owner and grants (service_role only).
-- Rollback: supabase/rollbacks/20261213224500_mira_coach_studio_conflicts_down.sql
--
-- The refusal was SQLSTATE 40001 (serialization_failure). PostgREST runs a request's transaction
-- again for as long as it fails with 40001, so a stale save never came back: the app gave up after
-- 8 s with a 500, while PostgREST kept retrying on one of its pool's connections (on staging about
-- 200 rolled-back transactions a second, ended by hand). PT409 is PostgREST's own code for an HTTP
-- 409 answer (docs.postgrest.org, "Errors"), sent at once and never retried.
--
-- p_expected_saved_at is the draft's saved_at the editor's screen opened, NULL when it opened with
-- no draft. Both functions go on only while the draft is still that one: NULL no longer skips the
-- check when a draft exists, and a publish whose draft someone else has published meanwhile is
-- refused as out of date. P0002 stays for a publish with no draft from a screen that had none.

BEGIN;

SET LOCAL lock_timeout = '5s';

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
    -- NULL too: the editor opened no draft, and this one is someone else's.
    IF d.saved_at IS DISTINCT FROM p_expected_saved_at THEN
      RAISE EXCEPTION 'the draft changed since it was opened' USING ERRCODE = 'PT409';
    END IF;
    UPDATE mira_coach_config
       SET config = p_config, saved_by = p_by, saved_at = clock_timestamp()
     WHERE id = d.id
    RETURNING json_build_object('version', version, 'saved_at', saved_at) INTO out;
    RETURN out;
  END IF;
  IF p_expected_saved_at IS NOT NULL THEN
    -- The draft this editor opened was published (or replaced) by someone else meanwhile.
    RAISE EXCEPTION 'the draft changed since it was opened' USING ERRCODE = 'PT409';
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
    IF p_expected_saved_at IS NOT NULL THEN
      -- The draft this editor opened was published by someone else meanwhile.
      RAISE EXCEPTION 'the draft changed since it was opened' USING ERRCODE = 'PT409';
    END IF;
    RAISE EXCEPTION 'there is no draft to publish' USING ERRCODE = 'P0002';
  END IF;
  IF d.saved_at IS DISTINCT FROM p_expected_saved_at THEN
    RAISE EXCEPTION 'the draft changed since it was opened' USING ERRCODE = 'PT409';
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

COMMIT;
