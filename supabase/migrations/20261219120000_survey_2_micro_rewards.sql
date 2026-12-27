-- Register the `survey_2_micro_rewards` switch, seeded OFF.
--
-- When on, every fresh Survey 2.0 run draws a half from its session id (Mark's card "Six
-- micro-rewards in survey", 17 Dec 2026): half see, after six questions, how others answered
-- them, with three of those questions later in the survey; the other half get Survey 2.0 as it
-- is. Off: no new run gets them. A run keeps the half it began with.
-- shared/experiments/microRewardsArm.ts.
--
-- The code reads it with the default OFF, so a missing row changes nothing. The row is here so the
-- admin switch API (PATCH /api/admin/system-flags, ALLOWED_KEYS) can turn it on: that API only
-- updates rows that exist, and its audit log keeps the minute AP-Analytics counts the test from.
--
-- Additive + idempotent (ON CONFLICT DO NOTHING): a row added by hand first is left as it is.
--
-- Also: micro_rewards_arm(), the half a session draws, in SQL. Nothing else changes, so this can
-- go before or after the app.
-- Rollback: supabase/rollbacks/20261219120000_survey_2_micro_rewards_down.sql

BEGIN;

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('survey_2_micro_rewards', false,
    'The six micro-rewards in Survey 2.0: half of new runs see how others answered six questions.')
ON CONFLICT (key) DO NOTHING;

-- micro_rewards_arm(session_id): the half of the test a session draws, computed in SQL, so the
-- test reads from the database alone (AP-Analytics' explanations, the brain): FNV-1a over
-- 'survey-2-micro-rewards:' || session_id, then murmur3's finalizer, as details_questions_arm
-- (20261218120000) does for its own seed, matching assignMicroRewardsArm in
-- shared/experiments/microRewardsArm.ts. Even: 'on', odd: 'off'. No session id: NULL, as the app
-- draws none. IMMUTABLE: the same session id always gives the same half.
CREATE OR REPLACE FUNCTION public.micro_rewards_arm(session_id text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public'
AS $function$
DECLARE
  s TEXT;
  h BIGINT := 2166136261;  -- 0x811c9dc5
  i INT;
BEGIN
  IF session_id IS NULL OR btrim(session_id) = '' THEN
    RETURN NULL;
  END IF;
  s := 'survey-2-micro-rewards:' || session_id;
  FOR i IN 1..length(s) LOOP
    h := ((h # ascii(substr(s, i, 1))) * 16777619) % 4294967296;  -- 0x01000193
  END LOOP;
  -- fmix32, its multiplies through NUMERIC as in c13_arm (bigint would overflow).
  h := h # (h >> 16);
  h := ((h::numeric * 2246822507) % 4294967296)::bigint;
  h := h # (h >> 13);
  h := ((h::numeric * 3266489909) % 4294967296)::bigint;
  h := h # (h >> 16);
  RETURN CASE WHEN h % 2 = 0 THEN 'on' ELSE 'off' END;
END;
$function$;

COMMIT;
