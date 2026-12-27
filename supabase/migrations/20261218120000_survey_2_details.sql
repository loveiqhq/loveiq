-- Register the `survey_2_details` switch, seeded OFF.
--
-- When on, every fresh Survey 2.0 run draws version A or B of its last questions from its session
-- id (Mark's card "New Survey 2.0 iteration", 17 Dec 2026). Version A asks the email, the
-- newsletter and the name on screens of their own; version B the name and email on one page, then
-- the newsletter. Neither asks for country or postal code. Off: every new run gets today's last
-- page. A run keeps the version it began with. shared/experiments/detailsQuestionsArm.ts.
--
-- The code reads it with the default OFF, so a missing row changes nothing. The row is here so the
-- admin switch API (PATCH /api/admin/system-flags, ALLOWED_KEYS) can turn it on: that API only
-- updates rows that exist, and stamps `updated_at`, the minute AP-Analytics counts the test from.
--
-- Also: survey_submission.details_arm, the version a finished run was asked. Its answers can't
-- show it (today's page and both versions write the same ids, and none asks the country since
-- 19 Dec 2026), so the browser names it from the run's draft and the survey route keeps it for a
-- Survey 2.0 run. Written by the consent PATCH in features/survey/server/server.ts, which drops it
-- (and stamps consent without it) while this column is missing, as time_zone. Slack's journey
-- posts count a run out of its version's screens by it. A nullable column with no default and a
-- CHECK every NULL passes: a catalog change and one scan, no table rewrite.
--
-- Also: details_questions_arm(), the version a session draws, in SQL; and ap_survey_steps (AP's
-- survey steps) replaced whole as 20261214220000 left it, with one changed condition (below).
-- Before applying, check production's ap_survey_steps is 20261214220000's (md5 of prosrc), as that
-- migration did, so nothing applied by hand since is undone.
--
-- Apply before the app: Slack's journey posts select survey_submission.details_arm, and that read
-- fails while the column is missing.
--
-- Additive + idempotent (ON CONFLICT DO NOTHING, IF NOT EXISTS, CREATE OR REPLACE): a row added by
-- hand first is left as it is.
-- Rollback: supabase/rollbacks/20261218120000_survey_2_details_down.sql

BEGIN;

-- Gives up rather than queue behind a long transaction (infra/db/README.md): the column's catalog
-- change and the function swaps each take a brief lock.
SET LOCAL lock_timeout = '5s';

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('survey_2_details', false,
    'The test of Survey 2.0''s last questions: half of new runs get version A, half version B.')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.survey_submission ADD COLUMN IF NOT EXISTS details_arm text
  CHECK (details_arm IN ('a', 'b'));

COMMENT ON COLUMN public.survey_submission.details_arm IS
  'The version of the test of Survey 2.0''s last questions the run was asked (a or b), as its draft recorded it. NULL for today''s details page, the classic survey and runs before the test.';

-- details_questions_arm(session_id): the version of the test a session draws, computed in SQL, so
-- the test reads from the database alone (AP-Analytics' explanations, the brain): FNV-1a over
-- 'survey-2-details:' || session_id, then murmur3's finalizer, as c13_arm (20260919115842) does
-- for its own seed, matching assignDetailsQuestionsArm in shared/experiments/detailsQuestionsArm.ts.
-- Even: 'a', odd: 'b'. No session id: NULL, as the app draws none. IMMUTABLE: the same session id
-- always gives the same version.
CREATE OR REPLACE FUNCTION public.details_questions_arm(session_id text)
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
  s := 'survey-2-details:' || session_id;
  FOR i IN 1..length(s) LOOP
    h := ((h # ascii(substr(s, i, 1))) * 16777619) % 4294967296;  -- 0x01000193
  END LOOP;
  -- fmix32, its multiplies through NUMERIC as in c13_arm (bigint would overflow).
  h := h # (h >> 16);
  h := ((h::numeric * 2246822507) % 4294967296)::bigint;
  h := h # (h >> 13);
  h := ((h::numeric * 3266489909) % 4294967296)::bigint;
  h := h # (h >> 16);
  RETURN CASE WHEN h % 2 = 0 THEN 'a' ELSE 'b' END;
END;
$function$;

-- ap_survey_steps, replaced whole as 20261214220000 left it, with one change: version A of the
-- test asks the name question (00001) last, so a step on it marks a classic run only among a run's
-- first 10 screens (question_index; a step that records none counts as early, as every step did).
-- Without it, every version A run that reached its last screen would read as the classic survey's
-- time, went back and skipped. Every output key and type stays.
CREATE OR REPLACE FUNCTION public.ap_survey_steps(p_from date, p_to date)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH
  b AS (
    SELECT (p_from::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
           ((p_to + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts
  ),
  staff_sessions AS (
    SELECT s.session_id
      FROM survey_submission s
     WHERE s.user_id IN (SELECT id FROM ap_team_user) AND s.session_id IS NOT NULL
  ),
  -- The networks the team's own surveys came from: an unfinished run from one is the team
  -- testing, though it has no user (30 scripted runs on 4-5 Oct 2026), as ap_facts reads it.
  staff_ips AS (
    SELECT e.client_ip FROM survey_behavior_event e
     WHERE e.session_id IN (SELECT session_id FROM staff_sessions) AND e.client_ip IS NOT NULL
    UNION
    SELECT d.client_ip FROM survey_partial_save d
     WHERE d.session_id IN (SELECT session_id FROM staff_sessions) AND d.client_ip IS NOT NULL
  ),
  team_sessions AS (
    SELECT session_id FROM staff_sessions
    UNION
    SELECT DISTINCT e.session_id FROM survey_behavior_event e, b
     WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts AND e.session_id IS NOT NULL
       AND e.client_ip IN (SELECT client_ip FROM staff_ips)
       AND NOT EXISTS (SELECT 1 FROM survey_submission s WHERE s.session_id = e.session_id AND s.status = 'completed')
  ),
  -- Runs with steps in the range that began before it: a draft resumed in it, or a survey that
  -- ran past midnight into it. ap_facts dates a start by the run's first step, its draft's
  -- start or its submission's, so these are an earlier period's starts; counted here they
  -- reach later questions without the first ones, and a question would have more than the one
  -- before it (24 Oct 2026: three such runs in 10-23 Oct).
  earlier AS (
    SELECT w.session_id
      FROM (SELECT DISTINCT e.session_id FROM survey_behavior_event e, b
             WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts
               AND e.session_id IS NOT NULL) w, b
     WHERE EXISTS (SELECT 1 FROM survey_behavior_event e
                    WHERE e.session_id = w.session_id AND e.created_at < b.since_ts)
        OR EXISTS (SELECT 1 FROM survey_partial_save d
                    WHERE d.session_id = w.session_id AND d.started_at < b.since_ts)
        OR EXISTS (SELECT 1 FROM survey_submission s
                    WHERE s.session_id = w.session_id AND s.start_date_time < b.since_ts)
  ),
  -- Where a run began walking back out of the questions: the first of the Backs after its last
  -- forward (or complete) step. The browser's Back, pressed again and again or held, passes each
  -- question in a fraction of a second, and hiding the tab on the way records an abandon.
  walk AS (
    SELECT DISTINCT ON (e.session_id) e.session_id, e.created_at, e.id
      FROM survey_behavior_event e, b
     WHERE e.created_at >= b.since_ts AND e.direction = 'back'
       AND e.question_index IS NOT NULL AND e.session_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM survey_behavior_event o
                        WHERE o.session_id = e.session_id AND o.question_index IS NOT NULL
                          AND o.direction IN ('forward', 'complete')
                          AND (o.created_at, o.id) > (e.created_at, e.id))
     ORDER BY e.session_id, e.created_at, e.id
  ),
  -- From a walk's first Back on, the run was leaving: none of its Backs is Went back, and after
  -- that first Back (its stay on the question it had got to) no step is a time on a question.
  ev AS (
    SELECT e.session_id, e.q_id, e.direction, e.answered,
           CASE WHEN e.time_spent_ms >= 0 AND e.time_spent_ms < 1800000 THEN e.time_spent_ms END AS ms,
           coalesce((e.created_at, e.id) >= (w.created_at, w.id), false) AS walking_out,
           coalesce((e.created_at, e.id) > (w.created_at, w.id), false) AS after_walk
      FROM survey_behavior_event e
      LEFT JOIN walk w ON w.session_id = e.session_id
      CROSS JOIN b
     WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts
       AND e.session_id IS NOT NULL AND e.q_id IS NOT NULL
       AND e.session_id NOT IN (SELECT session_id FROM team_sessions)
       AND e.session_id NOT IN (SELECT session_id FROM earlier)
  ),
  steps AS (
    SELECT q_id,
           count(DISTINCT session_id) FILTER (WHERE direction = 'back' AND NOT walking_out) AS went_back,
           count(DISTINCT session_id) FILTER (WHERE answered IS FALSE AND direction = 'forward') AS skipped,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) FILTER (WHERE ms IS NOT NULL AND NOT after_walk) AS median_ms,
           count(ms) FILTER (WHERE NOT after_walk) AS timed
      FROM ev
     GROUP BY q_id
  ),
  -- Each run's version, so each version's funnel on the Survey page reads its own time, went back
  -- and skipped (the Survey 2.0 test, registry #14). A Survey 2.0 run began from its switch-on
  -- (28 Nov 2026, 18:01:45 Berlin) and has no step on the name question, 00001, among its first
  -- 10 screens: a classic run opens on it, and 2.0 asks the name on its last page (00010), or last
  -- of all (version A of the test of its last questions, 17 Dec 2026). Every other run is the classic
  -- survey's, both its orders together (a step doesn't record which). A classic run begun from
  -- the switch-on, and not a pay to start buyer's, is also the Survey 2.0 test's Control. This
  -- splits the 585 runs begun from the switch-on to 13 Dec 2026 as the page's reading of their
  -- first questions does, every one.
  runs_v AS (
    SELECT r.session_id,
           CASE WHEN r.began < TIMESTAMPTZ '2026-11-28 17:01:45+00' THEN ARRAY['classic']
                WHEN NOT r.named THEN ARRAY['survey2']
                WHEN EXISTS (SELECT 1 FROM prepaid_report_access p
                              WHERE p.survey_session_id = r.session_id AND p.paid_at IS NOT NULL)
                THEN ARRAY['classic']
                ELSE ARRAY['classic', 'control2'] END AS versions
      FROM (SELECT e.session_id, min(e.created_at) AS began, bool_or(e.q_id = '00001' AND coalesce(e.question_index, 0) < 10) AS named
              FROM survey_behavior_event e
             WHERE e.session_id IN (SELECT DISTINCT session_id FROM ev)
             GROUP BY 1) r
  ),
  steps_v AS (
    SELECT v.version, ev.q_id,
           count(DISTINCT ev.session_id) FILTER (WHERE ev.direction = 'back' AND NOT ev.walking_out) AS went_back,
           count(DISTINCT ev.session_id) FILTER (WHERE ev.answered IS FALSE AND ev.direction = 'forward') AS skipped,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY ev.ms) FILTER (WHERE ev.ms IS NOT NULL AND NOT ev.after_walk) AS median_ms,
           count(ev.ms) FILTER (WHERE NOT ev.after_walk) AS timed
      FROM ev
      JOIN runs_v r ON r.session_id = ev.session_id
     CROSS JOIN LATERAL unnest(r.versions) AS v(version)
     GROUP BY 1, 2
  ),
  last_step AS (
    SELECT DISTINCT ON (e.session_id) e.session_id, e.q_id, e.created_at
      FROM survey_behavior_event e
     WHERE e.session_id IN (SELECT DISTINCT session_id FROM ev) AND e.q_id IS NOT NULL
     ORDER BY e.session_id, e.created_at DESC, e.id DESC
  ),
  done AS (
    SELECT DISTINCT e.session_id
      FROM survey_behavior_event e
     WHERE e.direction = 'complete' AND e.session_id IN (SELECT DISTINCT session_id FROM ev)
  ),
  -- The order each run was asked in, for runs begun once the opening-order test (C13) went
  -- live (6 Oct 2026, 20:46 Berlin; earlier ones were all asked the survey's order): its first
  -- six questions, by the place each had on its screen (question_index). Steps are saved in
  -- batches with one timestamp, so the time alone can't order them. The page tells the test's
  -- order from the survey's by them, so each order's funnel falls from one question to the next.
  orders AS (
    SELECT f.session_id, (array_agg(f.q_id ORDER BY f.first_idx, f.first_at, f.q_id))[1:6] AS qs
      FROM (SELECT e.session_id, e.q_id, min(e.question_index) AS first_idx,
                   min(e.created_at) AS first_at
              FROM survey_behavior_event e
             WHERE e.session_id IN (SELECT DISTINCT session_id FROM ev)
               AND e.q_id IS NOT NULL AND e.question_index IS NOT NULL
             GROUP BY 1, 2) f
     GROUP BY f.session_id
    HAVING min(f.first_at) >= TIMESTAMPTZ '2026-10-06 18:40:00+00'
  ),
  exits AS (
    SELECT l.q_id, (l.created_at AT TIME ZONE 'Europe/Berlin')::date AS day, count(*) AS n
      FROM last_step l, b
     WHERE l.created_at >= b.since_ts AND l.created_at < b.until_ts
       AND l.session_id NOT IN (SELECT session_id FROM done)
     GROUP BY 1, 2
  ),
  -- When each question was first asked, by anyone but the team: its first step, or its first
  -- answer in a finished survey (answers go back to the first survey, steps not as far). The
  -- page marks a question first asked during the range, and leaves out one first asked after
  -- it. The team tries a question before release (16016-16018: two team surveys on 18 Sep
  -- 2026, everyone else from 6 Oct), so its own runs and surveys are left out.
  first_asked AS (
    SELECT x.q_id, min(x.at) AS at
      FROM (SELECT e.q_id, min(e.created_at) AS at
              FROM survey_behavior_event e
             WHERE e.q_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM staff_sessions t WHERE t.session_id = e.session_id)
               AND NOT (coalesce(e.client_ip IN (SELECT client_ip FROM staff_ips), false)
                        AND NOT EXISTS (SELECT 1 FROM survey_submission s
                                         WHERE s.session_id = e.session_id AND s.status = 'completed'))
             GROUP BY 1
            UNION ALL
            SELECT sq.frontend_qid, min(coalesce(a.answered_at, a.created_date_time))
              FROM survey_submission_answer a
              JOIN survey_question sq ON sq.id = a.survey_question_id
              JOIN survey_submission s ON s.id = a.survey_submission_id
             WHERE sq.frontend_qid IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM ap_team_user t WHERE t.id = s.user_id)
             GROUP BY 1) x
     GROUP BY 1
  )
  SELECT json_build_object(
    'steps', (SELECT coalesce(json_agg(json_build_object(
                'q_id', s.q_id, 'went_back', s.went_back, 'skipped', s.skipped,
                'median_ms', round(s.median_ms), 'timed', s.timed)), '[]'::json) FROM steps s),
    'exits', (SELECT coalesce(json_agg(json_build_object('q_id', x.q_id, 'day', x.day, 'n', x.n)), '[]'::json) FROM exits x),
    -- Our own test runs, for the question table to leave out (get_survey_dropoff_runs keeps
    -- everyone, as the weekly drop-off report counts them).
    'staff', (SELECT coalesce(json_agg(DISTINCT x.session_id), '[]'::json) FROM team_sessions x),
    -- Runs begun before the range, for the question table to leave out likewise.
    'earlier', (SELECT coalesce(json_agg(DISTINCT x.session_id), '[]'::json) FROM earlier x),
    'orders', (SELECT coalesce(json_agg(json_build_object('s', o.session_id, 'q', o.qs)), '[]'::json) FROM orders o),
    'first_asked', (SELECT coalesce(json_object_agg(f.q_id, f.at), '{}'::json) FROM first_asked f),
    -- Each question's time, went back and skipped per version (runs_v): 'survey2', 'classic' and
    -- 'control2', the Survey 2.0 test's Control. 'steps' above stays every version's together.
    'versions', (SELECT coalesce(json_agg(json_build_object(
                   'v', s.version, 'q_id', s.q_id, 'went_back', s.went_back, 'skipped', s.skipped,
                   'median_ms', round(s.median_ms), 'timed', s.timed)), '[]'::json) FROM steps_v s)
  );
$function$;

REVOKE ALL ON FUNCTION public.ap_survey_steps(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ap_survey_steps(date, date) TO service_role;

COMMIT;
