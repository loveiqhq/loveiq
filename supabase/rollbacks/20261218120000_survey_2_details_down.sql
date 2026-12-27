-- Rollback: remove the `survey_2_details` switch's row, the SQL draw, ap_survey_steps' change and
-- survey_submission.details_arm.
-- The code reads the switch with the default OFF, so without the row every new run gets today's
-- last page. To stop the test without removing the row, set enabled = false.
-- ap_survey_steps goes back to 20261214220000's body: version A's runs that reached its last
-- screen then read as the classic survey's time, went back and skipped again.
-- Dropping the column loses the versions runs were asked. Roll the app back first: its journey
-- posts select the column (the survey route alone stamps consent without it).
BEGIN;
SET LOCAL lock_timeout = '5s';
DELETE FROM public.system_flags WHERE key = 'survey_2_details';
ALTER TABLE public.survey_submission DROP COLUMN IF EXISTS details_arm;
DROP FUNCTION IF EXISTS public.details_questions_arm(text);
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
  -- (28 Nov 2026, 18:01:45 Berlin) and has no step on the name question, 00001: a classic run
  -- opens on it, and 2.0 asks the name on its last page (00010). Every other run is the classic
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
      FROM (SELECT e.session_id, min(e.created_at) AS began, bool_or(e.q_id = '00001') AS named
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
