-- Rollback of 20261213224500_mira_coach_studio_conflicts.sql: mira_save_coach_draft and mira_publish_coach_config as
-- 20261201090000 wrote them. Those raise 40001 on an out-of-date screen, which PostgREST retries
-- without end (one pool connection held per clash): prefer fixing forward.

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

COMMIT;
