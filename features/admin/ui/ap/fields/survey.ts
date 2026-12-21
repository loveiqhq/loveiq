/**
 * The Survey page's fields (Assessment A · Survey): its tiles, the question funnel, the question
 * detail, the core demographics and the intro wizard. Every query here was run read-only on
 * production for 21 Sep – 20 Oct 2026 and gave the page's own figures for "Last 30 days"
 * (the intro's skip, back and exit columns, recorded from 17 Oct 2026, for 17 – 20 Oct).
 */
import { GATE_PICKER_COUNT_FROM_AT, GATE_PICKER_START_AT } from "@shared/experiments/gatePriceArm";
import {
  QUESTION_ORDER_TEST_END,
  SURVEY_2_TEST_END,
  SURVEY_2_TEST_START,
} from "@shared/experiments/questionOrderArm";
import { SURVEY_2_ORDER } from "@features/survey/survey2/order";
import { reportingDay } from "@shared/time/reporting-day";
import { TODAY_DETAILS_SINCE } from "@features/survey/survey2/details";

import type { FieldDef, FieldRegistry, FieldTable } from "./types";

/**
 * The orders the questions are asked in (the survey code's; stored nowhere else): C13's two, and
 * Survey 2.0's screens (Mark's survey review, everyone's survey since its test ended), with its own
 * 16016a (the areas) and 00010 (the details page). ap-survey-2.test.tsx holds them to the code.
 */
const ORDERS = `orders (arm, qs) AS (VALUES
  ('control', ARRAY['00001','01002','01005','01006','02001','02002','02003','02004','03003','03004','03005','03006','03008','03009','03010','03011','03012','03013','08002','08003','08004','08005','08006','08012','09013','10002','10003','10004','10005','11001','11002','11003','11004','14020','14021','15001','15002','15003','15004','15005','15006','15007','15008','15009','15010','16001','16002','16005','16006','16007','16009','16011','16012','16013','16014','16019','16020','16016','16017','16018','00000','16015']),
  ('variant', ARRAY['00001','01002','03011','10005','11004','10004','02002','10003','02004','03003','03004','03005','03006','03008','03009','03010','03012','03013','08002','08003','08004','08005','08006','08012','09013','10002','01005','01006','02001','02003','11001','11002','11003','14020','14021','15001','15002','15003','15004','15005','15006','15007','15008','15009','15010','16001','16002','16005','16006','16007','16009','16011','16012','16013','16014','16019','16020','16016','16017','16018','00000','16015']),
  ('survey2', ARRAY['10003','11003','11002','11001','03013','10004','02003','10005','10002','11004','01002','02002','02004','03003','03004','03005','03006','03008','03009','03010','03011','03012','08002','08003','08004','08005','08006','08012','09013','14020','14021','01005','02001','01006','15003','15004','15005','15006','15007','15008','15009','15010','16001','16002','16005','16006','16007','16016a','16016','16017','16018','16011','16012','16013','16014','16019','16020','17001','17002','17003','00010'])
)`;

/** A moment's Berlin day as the page writes it: "21 Nov 2026". */
const berlinDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Berlin",
  });
/** The day the opening-order test ended and everyone got the new order, as the page writes it. */
const ORDER_TEST_END_DAY = berlinDay(QUESTION_ORDER_TEST_END);
/** The day the Survey 2.0 test ended and everyone got Survey 2.0, as the page writes it. */
const S2_ENDED = berlinDay(SURVEY_2_TEST_END);
/** That day in SQL: the test's reads stop at its end. */
const S2_LAST_DAY = reportingDay(new Date(SURVEY_2_TEST_END));

/** A moment as the cards write it, in Berlin time: "28 Nov 2026, 18:01". */
const berlinWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  });
/** The Survey 2.0 test's switch-on, as the cards write it (also the short guide's start). */
const S2_SWITCH = berlinWhen(SURVEY_2_TEST_START);
/** Its end, as the cards write it: from then every new run got Survey 2.0. */
const S2_END_WHEN = berlinWhen(SURVEY_2_TEST_END);
/** When today's last page took its current form (#1057): the last questions test's Before is from then. */
const PAGE_WHEN = berlinWhen(TODAY_DETAILS_SINCE);

/**
 * The order the page opens on, in SQL: Survey 2.0 for a range reaching the Berlin day its test
 * ended, the new order for one reaching the day the question order test ended, the old one before
 * it (ApSurvey's opensOn). The cards' queries read it, so they give the funnel the page shows;
 * swap in 'control' (old), 'variant' (new) or 'survey2' (Survey 2.0, its pill) for another.
 */
const ORDER_SHOWN = `(CASE WHEN :to::date >= DATE '${S2_LAST_DAY}' THEN 'survey2' WHEN :to::date >= DATE '${reportingDay(new Date(QUESTION_ORDER_TEST_END))}' THEN 'variant' ELSE 'control' END)`;

/** Shared by the queries below. */
/** Survey 2.0's question 1: every order of it opens on this screen. */
const Q1 = SURVEY_2_ORDER[0]!;
/**
 * The team's runs, as ap_survey_steps' team_sessions reads them: its own finished surveys, and
 * unfinished runs in the range (`b`) from the networks those came from. Session ids as uuid.
 */
const STAFF_TEAM = `-- The team's runs: its own finished surveys, and unfinished runs from the networks they came from.
staff_sessions AS (
  SELECT s.session_id FROM survey_submission s
   WHERE s.user_id IN (SELECT id FROM ap_team_user) AND s.session_id IS NOT NULL
),
staff_ips AS (
  SELECT client_ip FROM survey_behavior_event
   WHERE session_id IN (SELECT session_id FROM staff_sessions) AND client_ip IS NOT NULL
  UNION
  SELECT client_ip FROM survey_partial_save
   WHERE session_id IN (SELECT session_id FROM staff_sessions) AND client_ip IS NOT NULL
),
team AS (
  SELECT session_id FROM staff_sessions
  UNION
  SELECT e.session_id FROM survey_behavior_event e, b
   WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts
     AND e.client_ip IN (SELECT client_ip FROM staff_ips)
     AND NOT EXISTS (SELECT 1 FROM survey_submission s
                      WHERE s.session_id = e.session_id AND s.status = 'completed')
)`;
/**
 * Runs with steps in the range (`b`) that began before it, as ap_survey_steps' earlier reads them:
 * a step, a draft or a submission begun before it. The page leaves them out.
 */
const EARLIER = `-- Runs with steps in the range that began before it (a draft resumed in it): an earlier
-- period's starts, which the page leaves out.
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
)`;
const FUNNEL = `-- The question funnel, in one question order: per question, the survey runs (sessions) that
-- reached it, and those whose last step it was and who never finished (exits). 'control' is
-- the survey's old order (every run before the opening-order test, and the test's control
-- half); 'variant' is the test's order (C13), which every run begun since the test's end
-- (${QUESTION_ORDER_TEST_END}) was asked until Survey 2.0's; 'survey2' is Survey 2.0's screens,
-- which every run begun since its test's end (${SURVEY_2_TEST_END}) is asked.
-- The range's Berlin days are written in.
WITH b AS (
  SELECT (:from::date::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts
),
-- The orders the questions are asked in: C13's two and Survey 2.0's (the survey code's; stored
-- nowhere else).
${ORDERS},
${STAFF_TEAM},
-- The questions each run had a step on in the range, with the place each had on its screen
-- (question_index: steps are saved in batches with one time) and when it was first reached.
reached AS (
  SELECT e.session_id, e.q_id, min(e.question_index) AS first_idx, min(e.created_at) AS first_at
    FROM survey_behavior_event e, b
   WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts
     AND e.question_index IS NOT NULL AND e.q_id IS NOT NULL AND e.session_id IS NOT NULL
     AND e.session_id NOT IN (SELECT session_id FROM team)
   GROUP BY 1, 2
),
-- Each run: when it began (its first step ever), its last step, and where it left: its last
-- step, when that was in the range and it never finished.
steps_of AS (
  SELECT e.session_id, min(e.created_at) AS started_at,
         (array_agg(e.q_id ORDER BY e.created_at DESC, e.id DESC)
            FILTER (WHERE e.created_at >= b.since_ts AND e.question_index IS NOT NULL))[1] AS last_q,
         max(e.created_at) FILTER (WHERE e.created_at >= b.since_ts AND e.question_index IS NOT NULL) AS last_at,
         coalesce(bool_or(e.direction = 'complete' AND e.created_at >= b.since_ts), false) AS finished
    FROM survey_behavior_event e, b
   WHERE e.session_id IN (SELECT session_id FROM reached)
   GROUP BY e.session_id
),
-- A run whose steps after its last forward (or complete) step went back was walking back out of
-- the questions (the browser's Back, pressed again and again or held, passes each in a fraction
-- of a second; a tab hidden on the way records an abandon): it left where that walk began, the
-- question it had got to.
walk AS (
  SELECT DISTINCT ON (e.session_id) e.session_id, e.q_id
    FROM survey_behavior_event e, b
   WHERE e.created_at >= b.since_ts AND e.direction = 'back' AND e.question_index IS NOT NULL
     AND e.session_id IN (SELECT session_id FROM reached)
     AND NOT EXISTS (SELECT 1 FROM survey_behavior_event o
                      WHERE o.session_id = e.session_id AND o.question_index IS NOT NULL
                        AND o.direction IN ('forward', 'complete')
                        AND (o.created_at, o.id) > (e.created_at, e.id))
   ORDER BY e.session_id, e.created_at, e.id
),
-- Begun in the range: not a draft resumed in it, nor a survey that ran past midnight into it
-- (an earlier period's start, as Survey starts dates it).
runs AS (
  SELECT s.session_id, s.started_at, s.last_at,
         CASE WHEN NOT s.finished AND s.last_at < b.until_ts THEN coalesce(w.q_id, s.last_q) END AS left_at
    FROM steps_of s LEFT JOIN walk w ON w.session_id = s.session_id CROSS JOIN b
   WHERE s.started_at >= b.since_ts
     AND NOT EXISTS (SELECT 1 FROM survey_partial_save d
                      WHERE d.session_id = s.session_id AND d.started_at < b.since_ts)
     AND NOT EXISTS (SELECT 1 FROM survey_submission x
                      WHERE x.session_id = s.session_id AND x.start_date_time < b.since_ts)
),
-- Which order each run was asked in. Runs begun before the test (6 Oct 2026, 18:40 UTC) were
-- asked the survey's. A later run: the order its first six questions (by their place on its
-- screen) follow with the fewest questions passed over; a tie (it left within the shared
-- opening) goes to the order its session was dealt (c13_arm) while the test ran, and to the
-- new order once it had ended. Survey 2.0 when its screens fit better than both classic orders:
-- it opens on 10003 and asks the name last, so no classic run (which opens on it) fits it.
firsts AS (
  SELECT f.session_id, (array_agg(f.q_id ORDER BY f.first_idx, f.first_at, f.q_id))[1:6] AS qs
    FROM reached f
   WHERE f.session_id IN (SELECT session_id FROM runs)
   GROUP BY 1
  HAVING min(f.first_at) >= TIMESTAMPTZ '2026-10-06 18:40:00+00'
),
fit AS (
  SELECT fr.session_id, o.arm,
         CASE WHEN bool_and(p.pos IS NOT NULL AND (p.prev IS NULL OR p.pos > p.prev))
              THEN max(p.pos) - count(*) END AS passed_over
    FROM firsts fr CROSS JOIN orders o
    CROSS JOIN LATERAL (
      SELECT array_position(o.qs, u.q) AS pos,
             lag(array_position(o.qs, u.q)) OVER (ORDER BY u.k) AS prev
        FROM unnest(fr.qs) WITH ORDINALITY AS u (q, k)) p
   GROUP BY 1, 2
),
arms AS (
  SELECT r.session_id, r.started_at, r.last_at, r.left_at,
         CASE WHEN fr.session_id IS NULL
                   THEN CASE WHEN r.started_at >= TIMESTAMPTZ '${QUESTION_ORDER_TEST_END}'
                             THEN 'variant' ELSE 'control' END
              WHEN s.passed_over IS NOT NULL
                   AND (c.passed_over IS NULL OR s.passed_over < c.passed_over)
                   AND (v.passed_over IS NULL OR s.passed_over < v.passed_over) THEN 'survey2'
              WHEN v.passed_over IS NULL AND c.passed_over IS NOT NULL THEN 'control'
              WHEN c.passed_over IS NULL AND v.passed_over IS NOT NULL THEN 'variant'
              WHEN c.passed_over < v.passed_over THEN 'control'
              WHEN c.passed_over > v.passed_over THEN 'variant'
              WHEN r.started_at >= TIMESTAMPTZ '${QUESTION_ORDER_TEST_END}' THEN 'variant'
              ELSE c13_arm(r.session_id::text) END AS arm
    FROM runs r
    LEFT JOIN firsts fr ON fr.session_id = r.session_id
    LEFT JOIN fit c ON c.session_id = r.session_id AND c.arm = 'control'
    LEFT JOIN fit v ON v.session_id = r.session_id AND v.arm = 'variant'
    LEFT JOIN fit s ON s.session_id = r.session_id AND s.arm = 'survey2'
),
-- Each run's questions in the order it was asked them, and where each sits in its order.
asked_in AS (
  SELECT x.session_id, a.arm, a.started_at, x.q_id, array_position(o.qs, x.q_id) AS pos,
         row_number() OVER (PARTITION BY x.session_id ORDER BY x.first_idx, x.first_at, x.q_id) AS k
    FROM reached x JOIN arms a ON a.session_id = x.session_id JOIN orders o ON o.arm = a.arm
),
-- How far each run got along its order: the furthest place of the questions it was asked, and
-- the first, where it began (a run recorded from part-way, as steps were before cookies were
-- accepted until 18 Sep 2026, still passed the questions before). The email question asked
-- first, by a run begun before 17 Aug 2026, is left out: placed on today's order it would
-- "reach" question 61; a run that answered only it is in no row. A later run first recorded on
-- it got there along the order.
span AS (
  SELECT i.session_id, i.arm, i.started_at, min(i.pos) AS lo, max(i.pos) AS hi
    FROM asked_in i
   WHERE i.pos IS NOT NULL
     AND (i.started_at >= TIMESTAMPTZ '2026-08-17 00:00:00+02'
          OR i.k >= (SELECT min(j.k) FROM asked_in j
                      WHERE j.session_id = i.session_id AND j.pos IS NOT NULL AND j.q_id <> '00000'))
   GROUP BY 1, 2, 3
),
-- When each question was first asked, by anyone but the team (who try a question before its
-- release): its first step or its first answer.
first_asked AS (
  SELECT x.q_id, min(x.at) AS at
    FROM (SELECT e.q_id, min(e.created_at) AS at FROM survey_behavior_event e
           WHERE e.q_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM staff_sessions t WHERE t.session_id = e.session_id)
             AND NOT (coalesce(e.client_ip IN (SELECT client_ip FROM staff_ips), false)
                      AND NOT EXISTS (SELECT 1 FROM survey_submission s
                                       WHERE s.session_id = e.session_id AND s.status = 'completed'))
           GROUP BY 1
          UNION ALL
          SELECT sq.frontend_qid, min(coalesce(a.answered_at, a.created_date_time))
            FROM survey_submission_answer a JOIN survey_question sq ON sq.id = a.survey_question_id
            JOIN survey_submission s ON s.id = a.survey_submission_id
           WHERE sq.frontend_qid IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM ap_team_user t WHERE t.id = s.user_id)
           GROUP BY 1) x
   GROUP BY 1
),
-- Reached: every question of its order up to the furthest a run got (a step lost while the tab
-- was in the background, an answer given on the landing page's card, a question added after it
-- began), so no question has more than the one before.
passed AS (
  SELECT s.session_id, s.arm, o.qs[i] AS q_id
    FROM span s JOIN orders o ON o.arm = s.arm
   CROSS JOIN generate_series(1, s.hi) AS i
),
-- Shown: what each run was put, from where it began to its furthest, but not a question first
-- asked after the run began. The drop-out rate and Skipped are shares of these.
shown AS (
  SELECT s.session_id, s.arm, o.qs[i] AS q_id
    FROM span s JOIN orders o ON o.arm = s.arm
   CROSS JOIN generate_series(s.lo, s.hi) AS i
    LEFT JOIN first_asked f ON f.q_id = o.qs[i]
   WHERE f.at IS NULL OR f.at <= s.started_at
      OR EXISTS (SELECT 1 FROM reached x WHERE x.session_id = s.session_id AND x.q_id = o.qs[i])
),
-- Exits: a run left at its last question when that is on its way along its order, or is a
-- question no longer asked (its own row), unless it is still on it (a step in the last half
-- hour).
exit_runs AS (
  SELECT a.session_id, a.arm, a.left_at AS q_id, a.last_at
    FROM arms a JOIN orders o ON o.arm = a.arm LEFT JOIN span s ON s.session_id = a.session_id
   WHERE a.left_at IS NOT NULL AND a.last_at < now() - interval '30 minutes'
     AND (array_position(o.qs, a.left_at) BETWEEN s.lo AND s.hi OR NOT a.left_at = ANY (o.qs))
),
funnel AS (
  SELECT o.arm, u.k AS n, u.q AS q_id,
         coalesce(r.reached, 0) AS reached, coalesce(w.shown, 0) AS shown,
         coalesce(x.exits, 0) AS exits,
         coalesce((fa.at AT TIME ZONE 'Europe/Berlin')::date BETWEEN :from AND :to, false) AS added
    FROM orders o CROSS JOIN unnest(o.qs) WITH ORDINALITY AS u (q, k)
    LEFT JOIN first_asked fa ON fa.q_id = u.q
    LEFT JOIN (SELECT arm, q_id, count(*) AS reached FROM passed GROUP BY 1, 2) r
           ON r.arm = o.arm AND r.q_id = u.q
    LEFT JOIN (SELECT arm, q_id, count(*) AS shown FROM shown GROUP BY 1, 2) w
           ON w.arm = o.arm AND w.q_id = u.q
    LEFT JOIN (SELECT arm, q_id, count(*) AS exits FROM exit_runs GROUP BY 1, 2) x
           ON x.arm = o.arm AND x.q_id = u.q
   -- A question first asked after the range wasn't asked in it.
   WHERE fa.at IS NULL OR (fa.at AT TIME ZONE 'Europe/Berlin')::date <= :to
),
-- Each question against the first and the one before it, in its order.
steps AS (
  SELECT f.*,
         first_value(f.reached) OVER w AS first_step,
         lag(f.reached) OVER w AS before
    FROM funnel f
  WINDOW w AS (PARTITION BY f.arm ORDER BY f.n)
)
`;

/** Shared by the queries below. */
const TEAM = `WITH b AS (
  SELECT (:from::date::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts
),
-- The team's runs: its own finished surveys, and unfinished runs from the networks they came from.
staff_sessions AS (
  SELECT s.session_id FROM survey_submission s
   WHERE s.user_id IN (SELECT id FROM ap_team_user) AND s.session_id IS NOT NULL
),
staff_ips AS (
  SELECT client_ip FROM survey_behavior_event
   WHERE session_id IN (SELECT session_id FROM staff_sessions) AND client_ip IS NOT NULL
  UNION
  SELECT client_ip FROM survey_partial_save
   WHERE session_id IN (SELECT session_id FROM staff_sessions) AND client_ip IS NOT NULL
),
team AS (
  SELECT session_id FROM staff_sessions
  UNION
  SELECT e.session_id FROM survey_behavior_event e, b
   WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts
     AND e.client_ip IN (SELECT client_ip FROM staff_ips)
     AND NOT EXISTS (SELECT 1 FROM survey_submission s
                      WHERE s.session_id = e.session_id AND s.status = 'completed')
)
`;

/** Shared by the queries below. */
export const STARTS_CTES = `-- Survey starts and submissions for the range, and Completion (submissions ÷ starts). A start:
-- a survey session whose first activity (a step, a draft or a submission) falls in the range
-- and that answered at least the first question. The team's runs and our test probes are out.
WITH b AS (
  SELECT (:from::date::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts
),
staff AS (SELECT id FROM ap_team_user),
-- The networks the team's own surveys came from: an unfinished run from one is the team testing.
staff_ips AS (
  SELECT e.client_ip FROM survey_behavior_event e
    JOIN survey_submission s ON s.session_id = e.session_id
   WHERE s.user_id IN (SELECT id FROM staff) AND e.client_ip IS NOT NULL
  UNION
  SELECT d.client_ip FROM survey_partial_save d
    JOIN survey_submission s ON s.session_id = d.session_id
   WHERE s.user_id IN (SELECT id FROM staff) AND d.client_ip IS NOT NULL
),
cand AS (
  SELECT e.session_id FROM survey_behavior_event e, b
   WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts AND e.session_id IS NOT NULL
  UNION
  SELECT d.session_id FROM survey_partial_save d, b
   WHERE d.started_at >= b.since_ts AND d.started_at < b.until_ts AND d.session_id IS NOT NULL
  UNION
  SELECT s.session_id FROM survey_submission s, b
   WHERE s.start_date_time >= b.since_ts AND s.start_date_time < b.until_ts AND s.session_id IS NOT NULL
),
steps AS (
  SELECT e.session_id, min(e.created_at) AS first_at,
         bool_or(e.answered IS TRUE OR e.direction = 'complete') AS answered,
         bool_or(e.client_ip IN (SELECT client_ip FROM staff_ips)) AS staff_ip
    FROM survey_behavior_event e
   WHERE e.session_id IN (SELECT session_id FROM cand)
   GROUP BY 1
),
drafts AS (
  SELECT d.session_id, min(d.started_at) AS started_at, max(d.current_index) AS idx,
         (array_agg(d.utm_tracker ORDER BY d.saved_at DESC NULLS LAST)
            FILTER (WHERE d.utm_tracker IS NOT NULL))[1] AS tracker,
         bool_or(d.client_ip IN (SELECT client_ip FROM staff_ips)) AS staff_ip
    FROM survey_partial_save d
   WHERE d.session_id IN (SELECT session_id FROM cand)
   GROUP BY 1
),
subs_of AS (
  SELECT DISTINCT ON (s.session_id) s.session_id, s.user_id, s.status, s.start_date_time, s.utm_tracker
    FROM survey_submission s
   WHERE s.session_id IN (SELECT session_id FROM cand)
   ORDER BY s.session_id, (s.status = 'completed') DESC, s.id
),
starts AS (
  SELECT LEAST(st.first_at, d.started_at, s.start_date_time) AS started_at,
         (d.session_id IS NOT NULL OR s.session_id IS NOT NULL) AS known,
         CASE WHEN pg_input_is_valid(coalesce(s.utm_tracker, d.tracker), 'jsonb')
              THEN coalesce(s.utm_tracker, d.tracker)::jsonb END AS tag
    FROM cand c
    LEFT JOIN steps st ON st.session_id = c.session_id
    LEFT JOIN drafts d ON d.session_id = c.session_id
    LEFT JOIN subs_of s ON s.session_id = c.session_id
   WHERE (coalesce(st.answered, false) OR coalesce(d.idx, 0) >= 1 OR s.status = 'completed')
     AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
     AND (s.status = 'completed' OR NOT (coalesce(st.staff_ip, false) OR coalesce(d.staff_ip, false)))
),
subs AS (
  SELECT CASE WHEN pg_input_is_valid(s.utm_tracker, 'jsonb') THEN s.utm_tracker::jsonb END AS tag
    FROM survey_submission s, b
   WHERE s.status = 'completed'
     AND s.created_date_time >= b.since_ts AND s.created_date_time < b.until_ts
     AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
)`;

/** Shared by the queries below. */
const DEMO = `-- Who finished the survey: every finished survey in the range, against the benchmark (all
-- finished surveys from launch, 21 Mar 2026, to yesterday). The team and our probes are out.
WITH b AS (
  SELECT (:from::date::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts,
         ('2026-03-21'::date::timestamp AT TIME ZONE 'Europe/Berlin') AS launch_ts,
         (date_trunc('day', now() AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin') AS today_ts
),
staff AS (SELECT id FROM ap_team_user),
subs AS (
  SELECT s.id, s.user_id, s.session_id,
         (s.created_date_time >= b.since_ts AND s.created_date_time < b.until_ts) AS in_range,
         (s.created_date_time < b.today_ts) AS in_benchmark
    FROM survey_submission s, b,
         LATERAL (SELECT CASE WHEN pg_input_is_valid(s.utm_tracker, 'jsonb') THEN s.utm_tracker::jsonb END AS tag) t
   WHERE s.status = 'completed' AND s.created_date_time >= b.launch_ts
     AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
     -- our own test probes
     AND NOT coalesce(jsonb_typeof(t.tag) = 'object'
           AND (lower(trim(t.tag->>'utm_medium')) = 'probe'
                OR lower(trim(t.tag->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)
),
-- The survey's own answers: country (15001), gender (15010), age (15003).
own AS (
  SELECT a.survey_submission_id AS sid,
         max(CASE WHEN sq.frontend_qid = '15001' THEN coalesce(ao.option_text, a.answer_text) END) AS country,
         max(CASE WHEN sq.frontend_qid = '15010' THEN ao.option_text END) AS gender,
         (array_agg(ao.option_text ORDER BY a.id DESC) FILTER (WHERE sq.frontend_qid = '15003' AND ao.id IS NOT NULL))[1] AS age
    FROM survey_submission_answer a
    JOIN survey_question sq ON sq.id = a.survey_question_id AND sq.frontend_qid IN ('15001', '15010', '15003')
    LEFT JOIN answer_option ao ON ao.id = a.answer_option_id
   WHERE a.survey_submission_id IN (SELECT id FROM subs)
   GROUP BY 1
),
-- Quotes a reminder job made (no browser, so the pricing code wrote "Desktop") or Google's ad
-- crawler made (it opens report links as a computer): not the reader's.
cron_quote AS (
  SELECT q.id FROM report_price_quote q JOIN survey_submission s ON s.id = q.survey_submission_id
   WHERE q.device_type = 'Desktop' AND q.created_date_time > s.created_date_time + interval '1 hour'
     AND q.paywall_reached_at IS NULL AND q.checkout_started_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM report_price_quote o
                      WHERE o.survey_submission_id = q.survey_submission_id AND o.id <> q.id
                        AND o.created_date_time BETWEEN q.created_date_time - interval '5 minutes'
                                                    AND q.created_date_time + interval '5 minutes')
  UNION
  -- The crawler's: made by the request that records its report session.
  SELECT q.id FROM report_price_quote q
    JOIN report_session rs ON rs.personal_report_id = q.personal_report_id
   WHERE coalesce(rs.user_agent, '') ~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)'
     AND q.created_date_time BETWEEN rs.started_at - interval '1 minute' AND rs.started_at + interval '1 minute'
),
who AS (
  SELECT s.in_range, s.in_benchmark,
         coalesce(o.country, up.location_primary, 'Not stated') AS country,
         CASE WHEN coalesce(o.gender, up.gender) IS NULL THEN 'Not stated'
              WHEN coalesce(o.gender, up.gender) ~* 'rather not' THEN 'Rather not label'
              WHEN coalesce(o.gender, up.gender) = 'Woman' THEN 'Women'
              WHEN coalesce(o.gender, up.gender) = 'Man' THEN 'Men'
              WHEN coalesce(o.gender, up.gender) = 'Nonbinary' THEN 'Non-binary'
              ELSE coalesce(o.gender, up.gender) END AS gender,
         CASE WHEN o.age IS NULL THEN 'Not stated' WHEN o.age IN ('55–64', '65+') THEN '55+' ELSE o.age END AS age,
         -- A tablet the survey steps flagged: the range's rows only, in ranges from 17 Oct 2026
         -- (the benchmark reads back to launch, before tablets were told apart).
         (s.in_range AND :from::date >= DATE '2026-10-17'
          AND EXISTS (SELECT 1 FROM survey_behavior_event e
                       WHERE e.session_id = s.session_id AND e.is_tablet)) AS tablet,
         -- the reader's latest price quote's device, else the survey's latest step's
         CASE coalesce(
                (SELECT q.device_type FROM report_price_quote q
                  WHERE q.survey_submission_id = s.id AND q.device_type IS NOT NULL
                    AND q.id NOT IN (SELECT id FROM cron_quote)
                  ORDER BY q.created_date_time DESC LIMIT 1),
                (SELECT e.device_type FROM survey_behavior_event e
                  WHERE e.session_id = s.session_id AND e.device_type IS NOT NULL
                  ORDER BY e.created_at DESC LIMIT 1))
           WHEN 'iOS' THEN 'Mobile' WHEN 'Android' THEN 'Mobile' WHEN 'Desktop' THEN 'Desktop'
           ELSE 'Unknown' END AS device
    FROM subs s
    LEFT JOIN own o ON o.sid = s.id
    LEFT JOIN app_user u ON u.id = s.user_id
    LEFT JOIN user_profile up ON up.id = u.user_profile_id
)
`;

/** Shared by the queries below. */
const ANSWERS_CTES = `-- The answers to the question the page shows, :question, among the range's finished surveys:
-- per answer, the share of the people who answered it. A scale answer is its step (1 to 7); a
-- multiple-choice person counts once for each option picked, so those shares add up to more than
-- 100%.
WITH b AS (
  SELECT (:from::date::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts
),
subs AS (
  SELECT s.id, s.user_id
    FROM survey_submission s, b,
         LATERAL (SELECT CASE WHEN pg_input_is_valid(s.utm_tracker, 'jsonb') THEN s.utm_tracker::jsonb END AS tag) t
   WHERE s.status = 'completed'
     AND s.created_date_time >= b.since_ts AND s.created_date_time < b.until_ts
     AND NOT EXISTS (SELECT 1 FROM ap_team_user t WHERE t.id = s.user_id)
     -- our own test probes
     AND NOT coalesce(jsonb_typeof(t.tag) = 'object'
           AND (lower(trim(t.tag->>'utm_medium')) = 'probe'
                OR lower(trim(t.tag->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)
),
answers AS (
  SELECT a.survey_submission_id AS sid, v.answer
    FROM survey_submission_answer a
    JOIN survey_question sq ON sq.id = a.survey_question_id AND sq.frontend_qid = :question
   CROSS JOIN LATERAL (
     SELECT trim(to_char(a.normalized_value, 'FM999990')) AS answer WHERE sq.type = 'scale'
     UNION ALL
     SELECT ao.option_text FROM survey_submission_answer_options o
       JOIN answer_option ao ON ao.id = o.answer_option_id
      WHERE sq.type = 'multiple' AND o.survey_submission_answer_id = a.id
     UNION ALL
     SELECT ao.option_text FROM answer_option ao
      WHERE sq.type NOT IN ('scale', 'multiple') AND ao.id = a.answer_option_id) v
   WHERE a.survey_submission_id IN (SELECT id FROM subs) AND NOT coalesce(a.was_skipped, false)
)
`;

/** The question funnel, per question, in one order: the one the page opens on (ORDER_SHOWN). */
const FUNNEL_ROWS =
  FUNNEL +
  `SELECT s.n, s.q_id AS question, s.reached, s.shown, s.exits,
       round(100.0 * s.exits / nullif(s.shown, 0), 2) AS drop_out_pct,
       round(100.0 * s.reached / nullif(s.first_step, 0), 1) AS of_start_pct,
       round(100.0 * s.reached / nullif(s.before, 0), 1) AS of_prev_pct,
       s.added AS added_during_range
  FROM steps s
 WHERE s.arm = ${ORDER_SHOWN}  -- the order the page opens on; 'control' (old), 'variant' (new) or 'survey2' (Survey 2.0) for another, here and below
UNION ALL
-- Questions no longer asked that runs in the range still reached, after the asked ones.
SELECT NULL, x.q_id, count(*), count(*), count(*) FILTER (WHERE a.left_at = x.q_id AND a.last_at < now() - interval '30 minutes'),
       round(100.0 * count(*) FILTER (WHERE a.left_at = x.q_id AND a.last_at < now() - interval '30 minutes') / count(*), 2), NULL, NULL, NULL
  FROM reached x JOIN arms a ON a.session_id = x.session_id AND a.arm = ${ORDER_SHOWN}
 WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.arm = ${ORDER_SHOWN} AND x.q_id = ANY (o.qs))
 GROUP BY x.q_id
 ORDER BY 1 NULLS LAST, 2;
`;

const ORDER_RUNS =
  FUNNEL +
  `SELECT arm, count(*) AS runs FROM arms GROUP BY arm ORDER BY arm;
`;

const SKIPPED =
  FUNNEL +
  `-- Skipped: runs that went on from the question without answering it, over the runs of the same
-- version it was put to: Survey 2.0's, or the classic survey's with both its orders together (a
-- step doesn't record which). The Survey 2.0 test's Control reads its own: the classic runs begun
-- from ${S2_SWITCH} Berlin, not a pay to start buyer's.
SELECT f.version, f.q_id AS question, sk.skipped, sum(f.shown) AS shown,
       round(100.0 * sk.skipped / nullif(sum(f.shown), 0), 1) AS skipped_pct
  FROM (SELECT CASE WHEN arm = 'survey2' THEN 'survey2' ELSE 'classic' END AS version, q_id, shown
          FROM funnel) f
  JOIN (SELECT CASE WHEN a.arm = 'survey2' THEN 'survey2' ELSE 'classic' END AS version,
               e.q_id, count(DISTINCT e.session_id) AS skipped
          FROM survey_behavior_event e
          -- The range's runs: begun in it, the team's left out.
          JOIN arms a ON a.session_id = e.session_id
          CROSS JOIN b
         WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts
           AND e.answered IS FALSE AND e.direction = 'forward'
         GROUP BY 1, 2) sk ON sk.version = f.version AND sk.q_id = f.q_id
 GROUP BY f.version, f.q_id, sk.skipped
 ORDER BY 1, 2;
`;

/** Pay to start's buyers, whom the Survey 2.0 test's Control leaves out (the versions above). */
const T_BUYERS_OUT: FieldTable = {
  source: "production",
  table: "prepaid_report_access",
  columns: "survey_session_id, paid_at",
  filters: "A paid buyer's survey run: in no survey test, so not in the Survey 2.0 test's Control.",
};

/** Median time's steps: the team's runs, earlier runs and walks back out of the questions left out. */
const MEDIAN_CTES =
  TEAM.trimEnd() +
  `,
earlier AS (
  -- Runs begun before the range (a draft resumed in it, a survey that ran past midnight into
  -- it): an earlier period's, left out as the funnel leaves them out.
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
-- Where a run began walking back out of the questions: the first Back after its last forward
-- (or complete) step (the browser's Back passes each question in a fraction of a second; a
-- hidden tab on the way records an abandon). From there no Back is Went back, and after that
-- first Back (its stay on the question it had got to) no step is a time on a question.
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
-- Each run's version, as ap_survey_steps reads it: a Survey 2.0 run began from its switch-on
-- (${S2_SWITCH} Berlin) and has no step on the name question (00001), which the classic survey
-- opens on; every other run is the classic survey's, both its orders together (a step doesn't
-- record which). A classic run begun from the switch-on, not a pay to start buyer's, is also the
-- Survey 2.0 test's Control ('control2').
versions AS (
  SELECT r.session_id, v.version
    FROM (SELECT e.session_id, min(e.created_at) AS began, bool_or(e.q_id = '00001') AS named
            FROM survey_behavior_event e
           WHERE e.session_id IN (SELECT x.session_id FROM survey_behavior_event x, b
                                   WHERE x.created_at >= b.since_ts AND x.created_at < b.until_ts)
           GROUP BY 1) r
   CROSS JOIN LATERAL unnest(
     CASE WHEN r.began < TIMESTAMPTZ '${SURVEY_2_TEST_START}' THEN ARRAY['classic']
          WHEN NOT r.named THEN ARRAY['survey2']
          WHEN EXISTS (SELECT 1 FROM prepaid_report_access p
                        WHERE p.survey_session_id = r.session_id AND p.paid_at IS NOT NULL)
          THEN ARRAY['classic']
          ELSE ARRAY['classic', 'control2'] END) AS v (version)
)`;

/** Each question's median time and Went back per version, over the steps MEDIAN_CTES keeps. */
const MEDIAN_BY_QUESTION = `SELECT v.version, e.q_id AS question,
       round(percentile_cont(0.5) WITHIN GROUP (ORDER BY e.time_spent_ms)
               FILTER (WHERE e.time_spent_ms >= 0 AND e.time_spent_ms < 1800000 AND NOT e.after_walk)) AS median_ms,
       count(DISTINCT e.session_id) FILTER (WHERE e.direction = 'back' AND NOT e.walking_out) AS went_back
  FROM (SELECT e.q_id, e.session_id, e.time_spent_ms, e.direction,
               coalesce((e.created_at, e.id) >= (w.created_at, w.id), false) AS walking_out,
               coalesce((e.created_at, e.id) > (w.created_at, w.id), false) AS after_walk
          FROM survey_behavior_event e
          LEFT JOIN walk w ON w.session_id = e.session_id
          CROSS JOIN b
         WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts
           AND e.session_id IS NOT NULL AND e.q_id IS NOT NULL
           AND e.session_id NOT IN (SELECT session_id FROM team)
           AND e.session_id NOT IN (SELECT session_id FROM earlier)) e
  JOIN versions v ON v.session_id = e.session_id
 GROUP BY v.version, e.q_id`;

const MEDIAN_TIME =
  `-- Each question's median time: half of the steps on it were quicker, half slower. A step is
-- one stay on the question's screen until moving on (forward, back, or leaving the page);
-- stays of 30 minutes or more (a tab left open) are left out, and so are the team's runs and
-- runs begun before the range.
` +
  MEDIAN_CTES +
  "\n" +
  MEDIAN_BY_QUESTION +
  `
 ORDER BY 1, 2;
`;

const TIME_SO_FAR =
  `-- The survey time so far at each question: the questions' median times (as Median time reads
-- them) added up in the order they are asked, from the first question to that one, in the order
-- the page opens on. 'control' is the old order, 'variant' the new one (C13's, everyone's since the
-- test ended). A question with no time adds nothing.
` +
  MEDIAN_CTES +
  `,
medians AS (
` +
  MEDIAN_BY_QUESTION +
  `
),
` +
  ORDERS +
  `
SELECT u.k AS n, u.q AS question, m.median_ms,
       round((sum(coalesce(m.median_ms, 0)) OVER (ORDER BY u.k) / 60000.0)::numeric, 1) AS minutes_so_far
  FROM orders o CROSS JOIN unnest(o.qs) WITH ORDINALITY AS u (q, k)
  LEFT JOIN medians m ON m.question = u.q
   -- the order's version: 'control2' instead for the Survey 2.0 test's Control
   AND m.version = CASE o.arm WHEN 'survey2' THEN 'survey2' ELSE 'classic' END
 WHERE o.arm = ${ORDER_SHOWN}  -- the order the page opens on; 'control' (old), 'variant' (new) or 'survey2' (Survey 2.0) for another
 ORDER BY u.k;
`;

const EXITS_WEEK =
  FUNNEL +
  `-- Exits per day, week or month (by the range's length, as the column), in one order: the runs
-- that left at the question, as Exits counts them, by the day of their last step.
SELECT q_id AS question,
       date_trunc(:grain, last_at AT TIME ZONE 'Europe/Berlin')::date AS period_from,
       count(*) AS exits
  FROM exit_runs
 WHERE arm = ${ORDER_SHOWN}  -- the order the page opens on; 'control' (old), 'variant' (new) or 'survey2' (Survey 2.0) for another
 GROUP BY 1, 2
 ORDER BY 1, 2;
`;

const STARTS =
  STARTS_CTES +
  `,
counted AS (
  SELECT
    -- our own test probes (tagged utm_medium=probe, or a verification source) are not counted
    (SELECT count(*) FROM starts, b
      WHERE started_at >= b.since_ts AND started_at < b.until_ts
        AND NOT coalesce(known AND jsonb_typeof(tag) = 'object'
              AND (lower(trim(tag->>'utm_medium')) = 'probe'
                   OR lower(trim(tag->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)
    ) AS survey_starts,
    (SELECT count(*) FROM subs
      WHERE NOT coalesce(jsonb_typeof(tag) = 'object'
              AND (lower(trim(tag->>'utm_medium')) = 'probe'
                   OR lower(trim(tag->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)
    ) AS submissions
)
SELECT survey_starts FROM counted;
`;

const SUBS = `-- Submissions: surveys finished in the range (by the day they were finished). The team's
-- accounts and our test probes are left out.
SELECT count(*) AS submissions
  FROM survey_submission s,
       LATERAL (SELECT CASE WHEN pg_input_is_valid(s.utm_tracker, 'jsonb') THEN s.utm_tracker::jsonb END AS tag) t
 WHERE s.status = 'completed'
   AND s.created_date_time >= (:from::date::timestamp AT TIME ZONE 'Europe/Berlin')
   AND s.created_date_time < ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin')
   AND NOT EXISTS (SELECT 1 FROM ap_team_user t WHERE t.id = s.user_id)
   AND NOT coalesce(jsonb_typeof(t.tag) = 'object'
         AND (lower(trim(t.tag->>'utm_medium')) = 'probe'
              OR lower(trim(t.tag->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false);
`;

const COMPLETION =
  STARTS_CTES +
  `,
counted AS (
  SELECT
    -- our own test probes (tagged utm_medium=probe, or a verification source) are not counted
    (SELECT count(*) FROM starts, b
      WHERE started_at >= b.since_ts AND started_at < b.until_ts
        AND NOT coalesce(known AND jsonb_typeof(tag) = 'object'
              AND (lower(trim(tag->>'utm_medium')) = 'probe'
                   OR lower(trim(tag->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)
    ) AS survey_starts,
    (SELECT count(*) FROM subs
      WHERE NOT coalesce(jsonb_typeof(tag) = 'object'
              AND (lower(trim(tag->>'utm_medium')) = 'probe'
                   OR lower(trim(tag->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')), false)
    ) AS submissions
)
SELECT survey_starts, submissions,
       round(100.0 * submissions / nullif(survey_starts, 0), 1) AS completion_pct
  FROM counted;
`;

const DEMO_N =
  DEMO +
  `SELECT count(*) FILTER (WHERE in_range) AS this_survey_completed,
       count(*) FILTER (WHERE in_benchmark) AS benchmark_completed
  FROM who;
`;

const DEMO_COUNTRY =
  DEMO +
  `-- the card names the four largest countries and adds up the rest as Other
SELECT country,
       round(100.0 * count(*) FILTER (WHERE in_range)
             / nullif(sum(count(*) FILTER (WHERE in_range)) OVER (), 0), 1) AS this_range_pct,
       round(100.0 * count(*) FILTER (WHERE in_benchmark)
             / nullif(sum(count(*) FILTER (WHERE in_benchmark)) OVER (), 0), 1) AS benchmark_pct
  FROM who
 GROUP BY country
 ORDER BY this_range_pct DESC NULLS LAST;
`;

const DEMO_GENDER =
  DEMO +
  `SELECT gender,
       round(100.0 * count(*) FILTER (WHERE in_range)
             / nullif(sum(count(*) FILTER (WHERE in_range)) OVER (), 0), 1) AS this_range_pct,
       round(100.0 * count(*) FILTER (WHERE in_benchmark)
             / nullif(sum(count(*) FILTER (WHERE in_benchmark)) OVER (), 0), 1) AS benchmark_pct
  FROM who
 GROUP BY gender
 ORDER BY this_range_pct DESC NULLS LAST;
`;

const DEMO_AGE =
  DEMO +
  `SELECT age,
       round(100.0 * count(*) FILTER (WHERE in_range)
             / nullif(sum(count(*) FILTER (WHERE in_range)) OVER (), 0), 1) AS this_range_pct,
       round(100.0 * count(*) FILTER (WHERE in_benchmark)
             / nullif(sum(count(*) FILTER (WHERE in_benchmark)) OVER (), 0), 1) AS benchmark_pct
  FROM who
 GROUP BY age
 ORDER BY this_range_pct DESC NULLS LAST;
`;

const DEMO_DEVICE =
  DEMO +
  `SELECT device,
       round(100.0 * count(*) FILTER (WHERE in_range)
             / nullif(sum(count(*) FILTER (WHERE in_range)) OVER (), 0), 1) AS this_range_pct,
       round(100.0 * count(*) FILTER (WHERE in_benchmark)
             / nullif(sum(count(*) FILTER (WHERE in_benchmark)) OVER (), 0), 1) AS benchmark_pct
  -- A survey in both is the range's (a tablet there) and the benchmark's (as its own device).
  FROM (SELECT CASE WHEN tablet THEN 'Tablet' ELSE device END AS device, true AS in_range, false AS in_benchmark
          FROM who WHERE in_range
        UNION ALL
        SELECT device, false, true FROM who WHERE in_benchmark) d
 GROUP BY device
 ORDER BY this_range_pct DESC NULLS LAST;
`;

const ANSWERS =
  ANSWERS_CTES +
  `SELECT answer, count(DISTINCT sid) AS people,
       round(100.0 * count(DISTINCT sid) / (SELECT count(DISTINCT sid) FROM answers), 1) AS share_pct,
       (SELECT count(DISTINCT sid) FROM answers) AS n
  FROM answers
 GROUP BY answer
 ORDER BY answer;
`;

const CARDS = `-- The cards before question 1, from the visit log (funnel_event: one row per visitor, day and
-- step). Per card: the visitors who reached it; of them, those who went on to the next card
-- that day; the median time to it; and (recorded from 17 Oct 2026) Skip intro, Back and Exit.
WITH cards (card, step, next_step, back_step, skip_step) AS (VALUES
  (1, 'intro_view', 'intro_slide_1', NULL, NULL),
  (2, 'intro_slide_1', 'intro_slide_2', 'intro_back_1', 'intro_skip_1'),
  (3, 'intro_slide_2', 'intro_slide_3', 'intro_back_2', 'intro_skip_2'),
  (4, 'intro_slide_3', 'intro_slide_4', 'intro_back_3', 'intro_skip_3'),
  (5, 'intro_slide_4', 'consent_view', 'intro_back_4', 'intro_skip_4'),
  (6, 'consent_view', 'survey_engine_mount', 'consent_back', NULL)
),
seen AS (
  SELECT c.card, f.visitor_id, f.day, f.first_seen,
         -- the next card that day; slide 4 also went on to question 1 before the consent had a row
         coalesce(nx.first_seen, q1.first_seen) AS next_at,
         -- Skip Intro on slide 4 lands on the consent too: a skip, not going on
         EXISTS (SELECT 1 FROM funnel_event s WHERE c.card = 5 AND s.visitor_id = f.visitor_id
                    AND s.day = f.day AND s.event_type = 'intro_skip_4') AS skipped_4,
         EXISTS (SELECT 1 FROM funnel_event s WHERE s.visitor_id = f.visitor_id AND s.day = f.day
                    AND s.event_type = c.skip_step) AS skipped,
         -- Back before question 1 only: after it, the browser's Back leaving the questions
         -- through the intro's pages (all five within seconds) is no card read again.
         EXISTS (SELECT 1 FROM funnel_event s WHERE s.visitor_id = f.visitor_id AND s.day = f.day
                    AND s.event_type = c.back_step
                    AND NOT EXISTS (SELECT 1 FROM funnel_event q WHERE q.visitor_id = s.visitor_id
                                       AND q.day = s.day AND q.event_type = 'survey_engine_mount'
                                       AND q.first_seen < s.first_seen)) AS went_back,
         -- left here: the furthest card (or question 1) this visitor reached that day
         c.card = (SELECT max(c2.card) FROM funnel_event f2
                     JOIN (SELECT card, step FROM cards UNION ALL SELECT 7, 'survey_engine_mount') c2
                       ON c2.step = f2.event_type
                    WHERE f2.visitor_id = f.visitor_id AND f2.day = f.day) AS left_here,
         -- a consent visitor who saw no intro that day came from the landing page's question card
         (c.card = 6 AND NOT EXISTS (SELECT 1 FROM funnel_event i WHERE i.visitor_id = f.visitor_id
                    AND i.day = f.day AND i.event_type = 'intro_view')) AS direct
    FROM funnel_event f
    JOIN cards c ON c.step = f.event_type
    LEFT JOIN funnel_event nx ON nx.visitor_id = f.visitor_id AND nx.day = f.day AND nx.event_type = c.next_step
    LEFT JOIN funnel_event q1 ON c.card = 5 AND nx.visitor_id IS NULL AND q1.visitor_id = f.visitor_id
                             AND q1.day = f.day AND q1.event_type = 'survey_engine_mount'
   WHERE f.day BETWEEN :from::date AND :to::date
     -- the consent of a visitor on a short guide card that day is the guide's (survey.guide)
     AND NOT (c.card = 6 AND EXISTS (SELECT 1 FROM funnel_event g WHERE g.visitor_id = f.visitor_id
              AND g.day = f.day AND g.event_type IN ('guide_card_1', 'guide_card_2', 'guide_card_3')))
)
-- The intro's and consent's own rows and Skip intro, Back and Exit are recorded from 17 Oct 2026:
-- a range starting earlier leaves them blank, as the page does (they'd read low).
SELECT card,
       CASE WHEN tracked OR card BETWEEN 2 AND 5 THEN count(*) END AS reached,
       CASE WHEN tracked THEN count(*) FILTER (WHERE direct) END AS from_landing_card,
       CASE WHEN tracked OR card BETWEEN 2 AND 5
            THEN round(100.0 * count(next_at) FILTER (WHERE NOT skipped_4) / count(*), 1) END AS continue_pct,
       CASE WHEN tracked OR card BETWEEN 2 AND 5
            THEN percentile_cont(0.5) WITHIN GROUP (ORDER BY round(extract(epoch FROM next_at - first_seen) * 1000))
                   FILTER (WHERE next_at > first_seen AND NOT skipped_4) END AS median_ms,
       -- Skip intro is on slides 1-4 (cards 2-5), Back on the slides and the consent (cards 2-6).
       CASE WHEN tracked AND card BETWEEN 2 AND 5
            THEN round(100.0 * count(*) FILTER (WHERE skipped) / count(*), 1) END AS skip_intro_pct,
       CASE WHEN tracked AND card >= 2
            THEN round(100.0 * count(*) FILTER (WHERE went_back) / count(*), 1) END AS back_pct,
       CASE WHEN tracked THEN round(100.0 * count(*) FILTER (WHERE left_here) / count(*), 1) END AS exit_pct
  FROM seen, (SELECT :from::date >= DATE '2026-10-17' AS tracked) t
 GROUP BY card, tracked
 ORDER BY card;
`;

const INTRO_CLICKS = `-- PostHog's visits (sessions) to the survey page and what they clicked before question 1, up to
-- the short guide's start (${S2_SWITCH} Berlin, Survey 2.0's switch-on): from then the guide took
-- the intro's place for 2.0's runs (for every run from 11 Dec 2026), with its own Skip Intro,
-- Trust Zone link and consent on the same page, and PostHog can't tell its visits from the
-- intro's. The team's own people are left out by the PostHog visits of their finished surveys
-- (survey_submission.posthog_session_id of staff accounts).
SELECT uniqExact($session_id) AS opened,
       uniqExactIf($session_id, properties.$el_text = 'Skip Intro'
                                AND elements_chain NOT LIKE '%wz-skip%') AS skipped,
       uniqExactIf($session_id, properties.$el_text = 'I agree') AS agreed,
       uniqExactIf($session_id, event IN ('survey_answer', 'survey_started')) AS reached_q1,
       uniqExactIf($session_id, event = '$autocapture'
                                AND elements_chain LIKE '%Continue to survey introduction%') AS silhouette,
       uniqExactIf($session_id, properties.$el_text = '> Trust Zone') AS trust_zone,
       uniqExactIf($session_id, lower(properties.$el_text) = 'return to site') AS return_to_site,
       uniqExactIf($session_id, properties.$el_text IN ('Terms & Conditions',
                     'Digital Content & Subscription Terms', 'Terms of Use')) AS terms
  FROM events
 WHERE properties.$host = 'www.loveiq.org' AND properties.$pathname = '/survey'
   AND timestamp >= toDateTime(:from, 'Europe/Berlin')
   AND timestamp < least(toDateTime(:to, 'Europe/Berlin') + INTERVAL 1 DAY,
                         toDateTime('${SURVEY_2_TEST_START.slice(0, 19).replace("T", " ")}', 'UTC'))
   AND person_id NOT IN (SELECT person_id FROM events
                          WHERE $session_id IN :team_visits
                            AND timestamp >= toDateTime('2026-08-23', 'Europe/Berlin'))
 LIMIT 1
`;

/** The intro's four tiles: our own visit log from 17 Oct 2026, PostHog's clicks before it. */
const INTRO_TILES = `-- Part 1, production (SQL): a range from 17 Oct 2026 reads our own visit log (funnel_event: one
-- row per visitor, day and step), as the page does; a range starting earlier gets no row here.
-- Began: on the intro, or on the consent from the landing page's question card (no intro that
-- day). Left: the furthest card that day was before question 1 (card 7). A visitor on a short
-- guide card that day keeps the intro's cards; their consent and question 1 are the guide's
-- (survey.guideSaw), as the page counts them.
WITH cards (step, card) AS (VALUES ('intro_view', 1), ('intro_slide_1', 2), ('intro_slide_2', 3),
  ('intro_slide_3', 4), ('intro_slide_4', 5), ('consent_view', 6), ('survey_engine_mount', 7)),
per AS (
  SELECT f.visitor_id, f.day,
         bool_or(f.event_type = 'intro_view') AS saw,
         bool_or(f.event_type = 'consent_view') AS consent,
         bool_or(f.event_type = 'consent_view') AND bool_or(f.event_type = 'survey_engine_mount') AS agreed,
         bool_or(f.event_type IN ('guide_card_1', 'guide_card_2', 'guide_card_3')) AS guided,
         count(*) FILTER (WHERE f.event_type IN ('intro_skip_1', 'intro_skip_2', 'intro_skip_3', 'intro_skip_4')) AS skips,
         max(c.card) AS furthest
    FROM funnel_event f
    LEFT JOIN cards c ON c.step = f.event_type
   WHERE f.day BETWEEN :from::date AND :to::date
   GROUP BY 1, 2
),
-- As the page counts (withoutGuide): a visitor who saw the intro and a short guide card that day
-- keeps the intro's cards, while the consent and question 1 are the guide's (survey.guideSaw),
-- taken off day by day: off the landing card's starters too, at most all of them.
days AS (
  SELECT day,
         count(*) FILTER (WHERE saw) AS saw,
         greatest(0, count(*) FILTER (WHERE consent AND NOT saw AND NOT guided)
                     - count(*) FILTER (WHERE consent AND saw AND guided)) AS direct,
         count(*) FILTER (WHERE agreed AND NOT guided) AS agreed,
         sum(skips) AS skips,
         count(*) FILTER (WHERE furthest <= 5 OR (furthest = 6 AND NOT guided)) AS left_q1
    FROM per
   GROUP BY day
)
SELECT sum(saw) AS saw_the_intro,
       sum(saw + direct) AS began,
       round(100.0 * sum(agreed) / nullif(sum(saw + direct), 0), 1) AS agreed_pct,
       round(100.0 * sum(skips) / nullif(sum(saw), 0), 1) AS skipped_pct,
       round(100.0 * sum(left_q1) / nullif(sum(saw + direct), 0), 1) AS left_pct
  FROM days
HAVING :from::date >= DATE '2026-10-17';

${INTRO_CLICKS.replace(
  "-- PostHog's visits",
  "-- Part 2, PostHog (HogQL): a range starting before 17 Oct 2026 reads PostHog's visits"
)}`;

/** The intro tiles' visit-log table. */
const INTRO_LOG: FieldTable = {
  source: "production",
  table: "funnel_event",
  columns: "visitor_id, day, event_type",
  filters: "Period (day), for a range from 17 Oct 2026. No other filter.",
  watch: "One row per visitor, day and step: someone back on another day counts again.",
};

/** The short guide tiles' visit-log table. */
const GUIDE_LOG: FieldTable = {
  source: "production",
  table: "funnel_event",
  columns: "visitor_id, day, event_type",
  filters: "Period (day). No other filter.",
  watch: "One row per visitor, day and step: someone back on another day counts again.",
};

const GUIDE_TILES = `-- The short guide's four figures from our own visit log (funnel_event: one row per visitor, day
-- and step), as the page reads them (ap_guide_facts): only the visitors who saw a guide card that
-- day. Saw: on card 1. Agreed: on the consent, then on question 1 that day. Skipped: Skip intro
-- presses over those on card 1. Left: the furthest card that day was before question 1 (card 5).
WITH cards (step, card) AS (VALUES ('guide_card_1', 1), ('guide_card_2', 2), ('guide_card_3', 3),
  ('consent_view', 4), ('survey_engine_mount', 5)),
per AS (
  SELECT f.visitor_id, f.day,
         bool_or(f.event_type = 'guide_card_1') AS saw,
         bool_or(f.event_type = 'consent_view') AND bool_or(f.event_type = 'survey_engine_mount') AS agreed,
         count(*) FILTER (WHERE f.event_type IN ('guide_skip_1', 'guide_skip_2', 'guide_skip_3')) AS skips,
         max(c.card) AS furthest
    FROM funnel_event f
    LEFT JOIN cards c ON c.step = f.event_type
   WHERE f.day BETWEEN :from::date AND :to::date
   GROUP BY 1, 2
  HAVING bool_or(f.event_type IN ('guide_card_1', 'guide_card_2', 'guide_card_3'))
)
SELECT count(*) FILTER (WHERE saw) AS saw_the_guide,
       round(100.0 * count(*) FILTER (WHERE agreed) / nullif(count(*) FILTER (WHERE saw), 0), 1) AS agreed_pct,
       round(100.0 * sum(skips) / nullif(count(*) FILTER (WHERE saw), 0), 1) AS skipped_pct,
       round(100.0 * count(*) FILTER (WHERE furthest <= 4) / nullif(count(*) FILTER (WHERE saw), 0), 1) AS left_pct
  FROM per;
`;

/** What the four short guide tiles say about the line under them and their change. */
const GUIDE_TILE_NOTE =
  "Our own visit log, every visitor who saw a guide card, from Survey 2.0's first runs; someone back on another day counts again. Under it, the intro wizard's figure for the same dates, while the intro's come from our own log too (a range from 17 Oct 2026). Once the range reaches the day every run began to see the guide (survey_guide_all's switch-on), only the landing card's visitors still skip it, so the line gives the intro wizard's figure for as many days just before that day instead, and names them (from 17 Oct 2026 at the earliest). The change is against the period before's guide, when that period had one. The intro's figure also counts the people who began on the consent from the landing page's question card (no card that day), and the guide's figures leave them out, so the two can differ a little even when the cards do equally well. None of it follows the filters.";

/** The tables the funnel reads, with what each gives it. */
const FUNNEL_TABLES: FieldDef["tables"] = [
  {
    source: "production",
    table: "survey_behavior_event",
    columns: "session_id, q_id, question_index, created_at, direction, client_ip, device_type",
    filters:
      "Period (created_at: a step in the range). Device: phone or computer only, from the last step's device_type, from 13 Oct 2026. Tablet, country tier and new or returning can't be split: the funnel then shows all traffic.",
    watch:
      "One row per step: a run with no step in the range is not in it, and one that began before the range (a draft picked up in it) is left out, as Survey starts dates it.",
  },
  {
    source: "production",
    table: "survey_submission",
    columns: "session_id, status, user_id, utm_tracker",
    filters:
      "Source: Google Ads only (its click id in utm_tracker, here or in the run's draft), within the last 30 days. Leaves out the team's runs (user_id of a staff account).",
  },
  {
    source: "production",
    table: "survey_partial_save",
    columns: "session_id, client_ip, utm_tracker",
    filters:
      "Source: an unfinished run's tag (utm_tracker), kept while its draft is (30 days). Leaves out unfinished runs from the team's networks (client_ip).",
  },
];

const FUNNEL_CAVEAT =
  "Counts survey runs (one browser's go at the survey) begun in the range, not people: someone who restarts in another browser counts twice. A run begun earlier and carried on in the range (a saved draft picked up again, or a survey that ran past midnight into it) belongs to the period it began in, as Survey starts counts it, so it is left out. From 6 Oct to 21 Nov 2026 half of the new runs were asked the opening questions in a different order (the C13 test, #4); the new order won, and every run begun since is asked it. Each order has its own funnel (the pills), and so has Survey 2.0 (its own screens, in its own order and words), the survey for everyone but pay to start's buyers since its test ended. So have its runs with Mark's micro-rewards, which ask 01002, 03010 and 09013 later: counted in today's order, they would pass those questions before they were asked them. A run counts as reaching every question up to the furthest it got to, in its order (a step lost while the tab was in the background, an answer given on the landing page's card, steps recorded only from part-way before 18 Sep 2026), so no question has more runs than the one before it. The email question asked first (by a run begun before 17 Aug 2026) is not how far a run got. A run that leaves by walking back through the questions with the browser's Back (a fraction of a second on each) left where that walk began, and its Backs aren't Went back. The drop-out rate and Skipped are shares of the runs a question was put to. A question first asked during the range (marked) was put only to the runs begun after; one first asked after the range isn't listed. The team's runs are left out. Under a device filter the survey's steps class Android tablets as phones and iPads as computers.";

/**
 * The sheets between the questions (Mark's Sheets section, 17 Nov 2026, and the opt-in's
 * miss-out sheet), as fetchSurveySheets reads them: per sheet the people it opened for, those who
 * left with it open, those who closed it, the median time it was open and its taps; the last
 * rows are every sheet together.
 */
const SHEETS = `-- The sheets between the survey's questions, for the runs begun in the range, in each question
-- order (run_order: 'test' is the new order, C13's, everyone's from that test's end to Survey
-- 2.0's; 'survey' the old one; 'survey2' Survey 2.0's screens, everyone's since its test ended):
-- per sheet, the people it
-- opened for, those who left the survey with it open (never closed it, answered or finished
-- nothing after it opened, 30 minutes since), those who closed it, how long it was open (median,
-- ms) and its taps (the State of Desire sheet's box ticked, the upsell's premium survey picked
-- when Next was pressed, the miss-out sheet's Yes). The
-- opt-in's miss-out sheet is 'missOut': its own events; its time open is its ms_open from 25 Nov
-- 2026, before then the time between its two events. A run's order: it answered 03011 before
-- 01005 (new) or 01005 first (old); Survey 2.0's answered 10003 (11003, when the landing page's
-- card answered 10003) before the name question (00001), which every classic run answers first
-- and 2.0 never sends (its details page answers as 00010), so it is told apart before the classic
-- orders. The rows with an empty sheet are every sheet together. Mark's micro-rewards in Survey
-- 2.0 (microReward1 to microReward6: the statistics a question shows once answered) send the
-- sheets' events under their own ids: they have their own rows and stay out of every sheet
-- together (reward). The team's people are left out.
WITH runs AS (
  SELECT person_id,
         minIf(timestamp, event IN ('survey_started', 'survey_answer')) AS began,
         minIf(timestamp, event = 'survey_answer' AND properties.question_id = '03011') AS at_new,
         minIf(timestamp, event = 'survey_answer' AND properties.question_id = '01005') AS at_old,
         minIf(timestamp, event = 'survey_answer' AND properties.question_id IN ('10003', '11003')) AS at_s2,
         minIf(timestamp, event = 'survey_answer' AND properties.question_id = '00001') AS at_name,
         maxIf(timestamp, event = 'survey_answer') AS last_answer,
         maxIf(timestamp, event = 'survey_completed') AS completed
  FROM events
  WHERE event IN ('survey_started', 'survey_answer', 'survey_completed')
    AND properties.$host = 'www.loveiq.org'
    AND timestamp >= toDateTime(':from 00:00:00', 'Europe/Berlin') - INTERVAL 30 DAY
    AND timestamp < toDateTime(':to 00:00:00', 'Europe/Berlin') + INTERVAL 2 DAY
    AND person_id NOT IN (SELECT person_id FROM events WHERE $session_id IN :team_visits
                                AND timestamp >= toDateTime('2026-08-23 00:00:00', 'UTC'))
  GROUP BY person_id
  HAVING began >= toDateTime(':from 00:00:00', 'Europe/Berlin')
     AND began < toDateTime(':to 00:00:00', 'Europe/Berlin') + INTERVAL 1 DAY
),
per AS (
  SELECT person_id,
         if(startsWith(event, 'survey_optin_sheet'), 'missOut', toString(properties.sheet)) AS sheet,
         countIf(event IN ('survey_sheet_shown', 'survey_optin_sheet_shown')) AS shows,
         minIf(timestamp, event IN ('survey_sheet_shown', 'survey_optin_sheet_shown')) AS shown_at,
         countIf(event IN ('survey_sheet_closed', 'survey_optin_sheet_closed')) AS closes,
         maxIf(toFloat(properties.ms_open), event IN ('survey_sheet_closed', 'survey_optin_sheet_closed')) AS ms_open,
         minIf(timestamp, event = 'survey_optin_sheet_closed') AS optin_closed_at,
         maxIf(if(toString(properties.ticked) = 'true' OR toString(properties.outcome) = 'yes', 1, 0),
               event IN ('survey_sheet_closed', 'survey_optin_sheet_closed')) AS ticked
  FROM events
  WHERE event IN ('survey_sheet_shown', 'survey_sheet_closed', 'survey_optin_sheet_shown', 'survey_optin_sheet_closed')
    AND properties.$host = 'www.loveiq.org'
    AND timestamp >= toDateTime(':from 00:00:00', 'Europe/Berlin')
    AND timestamp < toDateTime(':to 00:00:00', 'Europe/Berlin') + INTERVAL 2 DAY
    AND person_id NOT IN (SELECT person_id FROM events WHERE $session_id IN :team_visits
                                AND timestamp >= toDateTime('2026-08-23 00:00:00', 'UTC'))
  GROUP BY person_id, sheet
),
seen AS (
  SELECT per.person_id AS person_id, per.sheet AS sheet, per.shown_at AS shown_at, per.closes AS closes,
         per.ticked AS ticked,
         if(per.sheet = 'missOut' AND per.ms_open IS NULL, toFloat(dateDiff('millisecond', per.shown_at, per.optin_closed_at)), per.ms_open) AS ms,
         runs.last_answer > per.shown_at OR runs.completed > per.shown_at AS went_on,
         per.sheet IN ('microReward1', 'microReward2', 'microReward3', 'microReward4', 'microReward5', 'microReward6') AS reward,
         multiIf(toUnixTimestamp(runs.at_s2) > 0 AND (toUnixTimestamp(runs.at_name) = 0 OR runs.at_s2 < runs.at_name), 'survey2',
                 toUnixTimestamp(runs.at_new) > 0 AND (toUnixTimestamp(runs.at_old) = 0 OR runs.at_new < runs.at_old), 'test',
                 toUnixTimestamp(runs.at_old) > 0, 'survey', '') AS run_order
  FROM per INNER JOIN runs ON per.person_id = runs.person_id
  WHERE per.shows > 0
)
SELECT * FROM (
  SELECT run_order, sheet, count() AS saw,
         countIf(closes > 0 OR went_on OR shown_at < now() - INTERVAL 30 MINUTE) AS settled,
         countIf(closes = 0 AND NOT went_on AND shown_at < now() - INTERVAL 30 MINUTE) AS left_open,
         countIf(closes > 0) AS closed,
         quantileIf(0.5)(ms, closes > 0) AS median_ms,
         countIf(ticked = 1) AS ticked
  FROM seen WHERE run_order != '' GROUP BY run_order, sheet
  UNION ALL
  SELECT run_order, '' AS sheet, count() AS saw,
         countIf(closes > 0 OR went_on OR shown_at < now() - INTERVAL 30 MINUTE) AS settled,
         countIf(closes = 0 AND NOT went_on AND shown_at < now() - INTERVAL 30 MINUTE) AS left_open,
         countIf(closes > 0) AS closed,
         quantileIf(0.5)(ms, closes > 0) AS median_ms,
         countIf(ticked = 1) AS ticked
  FROM seen WHERE run_order != '' AND NOT reward GROUP BY run_order
)
LIMIT 120`;

const SHEET_EVENTS: FieldDef["tables"] = [
  {
    source: "posthog",
    table: "events",
    columns:
      "event (survey_sheet_shown, survey_sheet_closed, survey_optin_sheet_shown, survey_optin_sheet_closed, survey_started, survey_answer, survey_completed), properties.sheet, properties.ms_open, properties.ticked, properties.outcome, properties.question_id, person_id, timestamp, properties.$host",
    filters:
      "Period, by when the run began (Berlin days), as the question funnel counts; the order picked above: Survey 2.0 when the run answered 10003 or 11003 before the name question (00001), else the new order when it answered 03011 before 01005, the old one when 01005 came first. Nothing else: the sheets are read from PostHog, while the page's other filters narrow the survey runs in our database.",
    watch:
      "PostHog is not consent-gated on the site, so it sees nearly every survey run; a browser that blocks it is missing. The miss-out sheet went live on 16 Nov 2026, Mark's six on 17 Nov (the expert's and State of Desire's on 18 Nov), and the premium survey upsell on 17 Dec.",
  },
];

const SHEET_PEOPLE =
  "The runs begun in the range, in the order picked above, close to how the question funnel counts them: PostHog's person, once per sheet, by when they first began a survey (up to 30 days back), so someone who began again in the range after an earlier try counts with the earlier one. A run meets a sheet only from its switch-on (17 Nov 2026; the expert's and State of Desire's 18 Nov; the premium survey upsell's 17 Dec; the miss-out sheet, which has no switch, from 16 Nov), and never a sheet with a price after paying before the survey, so fewer may see a sheet than reached its question. The miss-out sheet opens only for a No on the opt-in, the last question. The team's people are left out; all traffic whatever the filters.";

/** The Survey 2.0 test's switch-on and end in SQL. */
/**
 * The test of Survey 2.0's last questions (switch survey_2_details), as survey.ts places its runs
 * (detailsVersion): the version whose last screens a run reached, Before for today's last page or
 * a run begun while the switch was off (switchSpell), else the version its session draws
 * (details_questions_arm, 20261218120000). Survey 2.0's runs begun since today's last page took
 * its current form (TODAY_DETAILS_SINCE) only: no step on the name question among their first 10
 * screens, which every classic run opens on.
 */
const DETAILS_RUNS = `-- The test of Survey 2.0's last questions: Survey 2.0's runs begun since today's last page took
-- its current form (${PAGE_WHEN} Berlin) to the range's last day, each in the version it was asked:
-- version B's page (00011), version A's email or name (00000, 00001), today's last page (00010) for
-- Before, or a run begun while the switch was off for Before; else the version its session draws.
-- The team's runs are out, and a run still answering (a step in the last half hour) waits.
WITH b AS (
  SELECT (DATE '${reportingDay(new Date(TODAY_DETAILS_SINCE))}'::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts
),
${STAFF_TEAM},
${EARLIER},
-- Each run in the range: question 1 is passed on any later question (every Survey 2.0 order
-- opens on ${Q1}), the last questions are reached on any screen of today's last page or of a
-- version's, and a complete step says it finished.
runs AS (
  SELECT e.session_id::text AS session_id, min(e.created_at) AS started_at, max(e.created_at) AS last_at,
         bool_or(e.q_id = '00001' AND coalesce(e.question_index, 0) < 10) AS classic,
         bool_or(e.q_id = '00011') AS b_page,
         bool_or(e.q_id IN ('00000', '00001')) AS a_screens,
         bool_or(e.q_id = '00010') AS today_page,
         bool_or(e.q_id IN ('00010', '00011', '00000', '16015', '00001')) AS last_screens,
         bool_or(e.question_index = 0 AND e.direction = 'forward' AND e.answered) AS next_q1,
         bool_or(e.q_id <> '${Q1}') AS past_q1,
         bool_or(e.direction = 'complete') AS completed
    FROM survey_behavior_event e, b
   WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts AND e.session_id IS NOT NULL
     AND e.session_id NOT IN (SELECT session_id FROM team)
     AND e.session_id NOT IN (SELECT session_id FROM earlier)
   GROUP BY 1
),
finished AS (
  SELECT x.session_id::text AS session_id, bool_or(x.marketing_opt_in) AS opted_in
    FROM survey_submission x, b
   WHERE x.status = 'completed' AND x.session_id IS NOT NULL
     AND x.created_date_time >= b.since_ts AND x.created_date_time < b.until_ts
   GROUP BY 1
),
-- When the switch was on: from its first switch-on on the admin page (its log of switch changes
-- keeps each change's new value; only the time is read), else, switched on by hand in SQL, its
-- row's last change while on; to its switch-off, the row's last change while off.
details_switch AS (
  SELECT coalesce(
           (SELECT min(l.created_at) FROM admin_audit_log l
             WHERE l.action = 'toggle_system_flag' AND l.resource_id = 'survey_2_details'
               AND l.metadata ->> 'next' = 'true'),
           CASE WHEN f.enabled THEN f.updated_at END) AS on_at,
         CASE WHEN NOT f.enabled THEN f.updated_at END AS off_at
    FROM system_flags f
   WHERE f.key = 'survey_2_details'
),
placed AS (
  SELECT r.session_id, f.session_id IS NOT NULL OR r.completed AS done,
         coalesce(f.opted_in, false) AS opted_in, r.next_q1, r.past_q1, r.last_screens AS reached,
         CASE WHEN r.b_page THEN 'Version B'
              WHEN r.a_screens THEN 'Version A'
              WHEN r.today_page OR o.on_at IS NULL OR r.started_at < o.on_at
                OR (o.off_at IS NOT NULL AND r.started_at >= greatest(o.off_at, o.on_at))
                THEN 'Before · today''s last page'
              ELSE 'Version ' || upper(details_questions_arm(r.session_id)) END AS version
    FROM runs r
    LEFT JOIN finished f ON f.session_id = r.session_id
    LEFT JOIN details_switch o ON true
   WHERE NOT r.classic
     AND r.started_at >= TIMESTAMPTZ '${TODAY_DETAILS_SINCE}'
     AND (f.session_id IS NOT NULL OR r.completed OR r.last_at < now() - interval '30 minutes')
)
`;

const DETAILS_CAVEAT = `Each run is in the version it was asked, read from its last screens; one that left before them is in the version its session drew while the switch was on (from its first switch-on on the admin page to its switch-off), and in Before when it began outside that. A switch turned off and on again counts as on in between, as it is read from its first switch-on to its last switch-off. Before is Survey 2.0's runs with today's last page, from when it took its current form (${PAGE_WHEN} Berlin: the name, then the email with the newsletter switch; until then it also asked the country and postal code) to this test's switch-on. Read from that day to the range's last day, whatever the range's first. The team's runs are left out, and a run still on a question (a step in the last half hour) waits until it finishes or leaves. Runs with and without Mark's micro-rewards count together: the two tests draw apart, so about half of each version's runs have them. The filters narrow it as they narrow the question funnel; the query reads all traffic.`;

const DETAILS_TABLES: FieldDef["tables"] = [
  {
    source: "production",
    table: "survey_behavior_event",
    columns: "session_id, q_id, question_index, direction, answered, created_at",
    filters:
      "From the day today's last page took its current form (19 Dec 2026) to the range's last day. Source and device as the question funnel.",
  },
  {
    source: "production",
    table: "survey_submission",
    columns: "session_id, status, created_date_time, marketing_opt_in, user_id",
    filters: "Finished surveys in the same days; the team's accounts are left out.",
  },
  {
    source: "production",
    table: "system_flags",
    columns: "key, enabled, updated_at",
    filters:
      "survey_2_details: whether it is on, and its last change (its switch-off while it is off).",
    unlisted:
      "Not in the catalog or the raw data explorer: the team's copy of the data leaves the switches out.",
  },
  {
    source: "production",
    table: "admin_audit_log",
    columns: "action, resource_id, metadata, created_at",
    filters:
      "survey_2_details' changes to on from the admin page (toggle_system_flag, metadata next true): the first one's time only.",
  },
];

// The micro-rewards test (switch survey_2_micro_rewards; Mark's card "Six micro-rewards in survey").
/** Survey 2.0's first nine questions, the same in both halves: a later one is question 10 or past it. */
const FIRST_NINE = SURVEY_2_ORDER.slice(0, 9)
  .map((q) => `'${q}'`)
  .join(", ");
const REWARDS_SWITCH = `-- When the switch was on: from its first switch-on on the admin page (its log of switch changes
-- keeps each change's new value), else, switched on by hand in SQL, its row's last change while
-- on; to its switch-off, the row's last change while off.
rewards_switch AS (
  SELECT coalesce(
           (SELECT min(l.created_at) FROM admin_audit_log l
             WHERE l.action = 'toggle_system_flag' AND l.resource_id = 'survey_2_micro_rewards'
               AND l.metadata ->> 'next' = 'true'),
           CASE WHEN f.enabled THEN f.updated_at END) AS on_at,
         CASE WHEN NOT f.enabled THEN f.updated_at END AS off_at,
         f.enabled, f.updated_at
    FROM system_flags f
   WHERE f.key = 'survey_2_micro_rewards'
),
-- And each time it was off in between: from a switch-off on the admin page to the next switch-on
-- there, or, switched on again by hand in SQL, to its row's last change. A run begun then is out.
rewards_gaps AS (
  SELECT l.created_at AS off_at,
         coalesce(
           (SELECT min(n.created_at) FROM admin_audit_log n
             WHERE n.action = 'toggle_system_flag' AND n.resource_id = 'survey_2_micro_rewards'
               AND n.metadata ->> 'next' = 'true' AND n.created_at > l.created_at),
           CASE WHEN o.enabled AND o.updated_at > l.created_at THEN o.updated_at END) AS back_at
    FROM admin_audit_log l, rewards_switch o
   WHERE l.action = 'toggle_system_flag' AND l.resource_id = 'survey_2_micro_rewards'
     AND l.metadata ->> 'next' IS DISTINCT FROM 'true' AND l.created_at > o.on_at
)`;
const REWARDS_RUNS = `-- The micro-rewards test: Survey 2.0's runs begun while its switch was on, to the range's last day
-- (Berlin), each in the half its session draws (micro_rewards_arm, as the survey draws it).
-- Questions 1 to 10 are the same in both halves: a run reached question 10 on any question past
-- the first nine. The team's runs are out, and a run still answering (a step in the last half
-- hour) waits.
WITH b AS (
  SELECT (DATE '${reportingDay(new Date(SURVEY_2_TEST_START))}'::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts
),
${STAFF_TEAM},
${EARLIER},
${REWARDS_SWITCH},
runs AS (
  SELECT e.session_id::text AS session_id, min(e.created_at) AS started_at, max(e.created_at) AS last_at,
         bool_or(e.q_id = '00001' AND coalesce(e.question_index, 0) < 10) AS classic,
         bool_or(e.question_index = 0 AND e.direction = 'forward' AND e.answered) AS next_q1,
         bool_or(e.q_id <> '${Q1}') AS past_q1,
         bool_or(e.q_id NOT IN (${FIRST_NINE})) AS reached_q10,
         bool_or(e.direction = 'complete') AS completed
    FROM survey_behavior_event e, b
   WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts AND e.session_id IS NOT NULL
     AND e.session_id NOT IN (SELECT session_id FROM team)
     AND e.session_id NOT IN (SELECT session_id FROM earlier)
   GROUP BY 1
),
finished AS (
  SELECT DISTINCT x.session_id::text AS session_id
    FROM survey_submission x, b
   WHERE x.status = 'completed' AND x.session_id IS NOT NULL
     AND x.created_date_time >= b.since_ts AND x.created_date_time < b.until_ts
),
placed AS (
  SELECT r.session_id, f.session_id IS NOT NULL OR r.completed AS done, r.next_q1, r.past_q1,
         r.reached_q10,
         CASE micro_rewards_arm(r.session_id) WHEN 'on' THEN 'With micro-rewards'
              ELSE 'Without micro-rewards' END AS half
    FROM runs r
    JOIN rewards_switch o ON r.started_at >= o.on_at
     AND (o.off_at IS NULL OR r.started_at < greatest(o.off_at, o.on_at))
     AND NOT EXISTS (SELECT 1 FROM rewards_gaps g
                      WHERE r.started_at >= g.off_at AND r.started_at < g.back_at)
    LEFT JOIN finished f ON f.session_id = r.session_id
   WHERE NOT r.classic
     AND (f.session_id IS NOT NULL OR r.completed OR r.last_at < now() - interval '30 minutes')
)
`;
const REWARDS_CAVEAT = `Each run is in the half its session drew, if it began while the switch was on: from its first switch-on on the admin page to its switch-off, but not while it was off in between. A run begun outside that is in neither. The halves are drawn apart from the last questions test's versions, so about half of each version's runs have the micro-rewards. A micro-reward adds no step: its seconds go into its question's time, and someone who leaves during one counts at that question. Read to the range's last day, whatever the range's first. The team's runs are left out, and a run still on a question (a step in the last half hour) waits until it finishes or leaves. The filters narrow it as they narrow the question funnel; the query reads all traffic.`;
const REWARDS_SWITCH_TABLES: FieldDef["tables"] = [
  {
    source: "production",
    table: "system_flags",
    columns: "key, enabled, updated_at",
    filters:
      "survey_2_micro_rewards: whether it is on, and its last change (its switch-off while it is off).",
    unlisted:
      "Not in the catalog or the raw data explorer: the team's copy of the data leaves the switches out.",
  },
  {
    source: "production",
    table: "admin_audit_log",
    columns: "action, resource_id, metadata, created_at",
    filters:
      "survey_2_micro_rewards' changes from the admin page (toggle_system_flag): each one's time and new value (metadata next), for its first switch-on and each time it was off in between.",
  },
];
const REWARDS_TABLES: FieldDef["tables"] = [
  {
    source: "production",
    table: "survey_behavior_event",
    columns: "session_id, q_id, question_index, direction, answered, created_at",
    filters:
      "From Survey 2.0's switch-on day to the range's last day. Source and device as the question funnel.",
  },
  {
    source: "production",
    table: "survey_submission",
    columns: "session_id, status, created_date_time, user_id",
    filters: "Finished surveys in the same days; the team's accounts are left out.",
  },
  ...REWARDS_SWITCH_TABLES,
];

const S2_FROM = `TIMESTAMPTZ '${SURVEY_2_TEST_START}'`;
const S2_UNTIL = `TIMESTAMPTZ '${SURVEY_2_TEST_END}'`;
/** Its first Berlin day: the readout's first day, whatever the range's. */
const S2_DAY = reportingDay(new Date(SURVEY_2_TEST_START));
/** The range's last day, or the test's when that is sooner: the readout's last day, in SQL. */
const S2_TO = `least(:to::date, DATE '${S2_LAST_DAY}')`;

/**
 * The Survey 2.0 test's runs (registry #14), as survey.ts counts them per half: begun from the
 * switch-on to its end, in the order each was asked, buyers out, finished or gone from their last
 * step.
 */
const S2_FINISHING =
  // From the switch-on's day to the test's last day, or the range's when that is sooner, whatever
  // the range's first: the page reads the test so.
  FUNNEL.replace(
    `SELECT (:from::date::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts`,
    `SELECT (DATE '${S2_DAY}'::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
         ((${S2_TO} + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts`
  ) +
  `,
-- Pay to start's buyers: the survey drafts their purchases claimed. A buyer is in no survey test.
buyers AS (
  SELECT survey_session_id::text AS session_id FROM prepaid_report_access
   WHERE paid_at IS NOT NULL AND survey_session_id IS NOT NULL
),
-- The test's runs: begun from its switch-on to its end, each in the order it was asked (its
-- half), buyers out. Finished (its survey submitted, even if the step that says so was lost), or gone from its
-- last step over half an hour ago; a run still answering waits.
test_runs AS (
  SELECT a.arm, (so.finished AND so.last_at < b.until_ts) OR sub.done AS finished, coalesce(s.hi, 0) AS hi,
         -- Next pressed on question 1 with an answer: a forward step on the run's first screen.
         EXISTS (SELECT 1 FROM survey_behavior_event q1
                  WHERE q1.session_id = a.session_id AND q1.direction = 'forward' AND q1.answered
                    AND q1.question_index = 0 AND q1.created_at < b.until_ts) AS next_q1
    FROM arms a
    JOIN steps_of so ON so.session_id = a.session_id
    LEFT JOIN span s ON s.session_id = a.session_id
   CROSS JOIN b
   -- Its survey submitted, read as the page reads it: from the switch-on or the range's first day.
   CROSS JOIN LATERAL (SELECT EXISTS (
            SELECT 1 FROM survey_submission x
             WHERE x.session_id::text = a.session_id::text AND x.status = 'completed'
               AND x.created_date_time >= greatest(${S2_FROM}, :from::date::timestamp AT TIME ZONE 'Europe/Berlin')
               AND x.created_date_time < b.until_ts) AS done) sub
   WHERE a.arm IN ('variant', 'survey2')
     AND a.started_at >= ${S2_FROM} AND a.started_at < ${S2_UNTIL}
     AND a.session_id::text NOT IN (SELECT session_id FROM buyers)
     AND ((so.finished AND so.last_at < b.until_ts) OR sub.done
          OR (a.left_at IS NOT NULL AND a.last_at < now() - interval '30 minutes'))
)
-- Answered question 1: Next pressed on it, a later question reached (places count from 1), or
-- finished.
SELECT CASE arm WHEN 'survey2' THEN 'Variant · Survey 2.0' ELSE 'Control · classic survey' END AS half,
       count(*) FILTER (WHERE finished OR next_q1 OR hi >= 2) AS answered_q1,
       count(*) FILTER (WHERE finished) AS finished,
       round(100.0 * count(*) FILTER (WHERE finished)
             / nullif(count(*) FILTER (WHERE finished OR next_q1 OR hi >= 2), 0), 1) AS finishing_rate_pct
  FROM test_runs
 GROUP BY arm
 ORDER BY arm DESC;
`;

/**
 * The Survey 2.0 test's finishers, shared by the cards of what it is read beside: in the half each
 * was asked by its consent stamp (Survey 2.0's terms_version; ap-survey2-test.test.ts holds it to
 * the survey's own).
 */
const S2_FINISHERS = `-- The Survey 2.0 test's finishers: surveys finished up to the range's last day (Berlin), or the
-- test's when that is sooner, from runs begun from its switch-on (${SURVEY_2_TEST_START}) to its end
-- (${SURVEY_2_TEST_END}), whatever the range's first day. Each in the half it was asked: Survey 2.0's consent
-- stamps terms_version '2026-11-23'; a survey whose stamp failed can't be placed, so it is out.
-- The team's accounts, our test probes and pay to start's buyers are left out.
WITH finishers AS (
  SELECT s.id, s.duration_ms, s.marketing_opt_in, t.tag, s.created_date_time AS finished_at,
         CASE WHEN s.terms_version = '2026-11-23' THEN 'Survey 2.0' ELSE 'Classic survey' END AS half
    FROM survey_submission s,
         LATERAL (SELECT CASE WHEN pg_input_is_valid(s.utm_tracker, 'jsonb') THEN s.utm_tracker::jsonb END AS tag) t
   WHERE s.status = 'completed' AND s.terms_version IS NOT NULL
     AND s.created_date_time < ((${S2_TO} + 1)::timestamp AT TIME ZONE 'Europe/Berlin')
     AND s.start_date_time >= ${S2_FROM} AND s.start_date_time < ${S2_UNTIL}
     AND NOT EXISTS (SELECT 1 FROM ap_team_user u WHERE u.id = s.user_id)
     AND NOT coalesce(jsonb_typeof(t.tag) = 'object'
           AND (lower(trim(t.tag->>'utm_medium')) = 'probe'
                OR lower(trim(t.tag->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')
                OR t.tag->>'journey' = 'pay_to_start'), false)
     AND NOT EXISTS (SELECT 1 FROM prepaid_report_access p
                      WHERE p.consumed_submission_id = s.id AND p.offer IS NOT NULL
                        AND p.paid_at IS NOT NULL AND p.status IN ('succeeded', 'refunded'))
)
`;

const S2_CAVEAT = `Each finisher is in the half it was asked, by its consent stamp: Survey 2.0's consent records its own terms version (2026-11-23), and a survey whose stamp failed can't be placed, so it is left out. Its run began during the test, from the switch-on (${S2_SWITCH} Berlin) to its end (${S2_END_WHEN} Berlin), by the start the survey recorded: before it every run was asked the classic survey, and after it Survey 2.0, in no test. Read from the switch-on to the test's last day, or the range's when that is sooner, whatever the range's first day. The team's accounts, our test probes and pay to start's buyers (in no survey test) are left out. The filters narrow it as they narrow the page's finishers; the query reads all traffic.`;

const S2_TABLES: FieldDef["tables"] = [
  {
    source: "production",
    table: "survey_submission",
    columns:
      "id, status, created_date_time, start_date_time, terms_version, marketing_opt_in, duration_ms, utm_tracker, user_id",
    filters:
      "Up to the test's last day or the range's, whichever is sooner (created_date_time), begun during the test (start_date_time), whatever the range's first day. Source, device, tier and new or returning as the page's finishers.",
  },
  {
    source: "production",
    table: "prepaid_report_access",
    columns: "consumed_submission_id, offer, paid_at, status",
    filters: "Leaves out the surveys pay to start's purchases claimed. No filter.",
  },
];

export const fields: FieldRegistry = {
  "survey.detailsFinishing": {
    label: "Finishing rate (last questions test)",
    what: "What decides the test of Survey 2.0's last questions: of the runs that reached the last questions, the share that went on to finish, per version. Version A asks the email, the newsletter and the name, each on a screen of its own; version B the name and email on one page, then the newsletter. Before is Survey 2.0's runs with today's last page, in its current form since 19 Dec 2026.",
    good: "up",
    stat: "Share",
    per: "per survey run (one browser's go at the survey)",
    formula: {
      num: "Runs of the version that finished",
      den: "Runs of the version that reached its last questions",
      mult: "× 100",
    },
    caveat: `${DETAILS_CAVEAT} A run reached the last questions on any of its version's last screens (a step lost in the background is not a screen skipped), or by finishing.`,
    tables: DETAILS_TABLES,
    query: {
      lang: "SQL",
      text: `${DETAILS_RUNS}SELECT version,
       count(*) FILTER (WHERE reached OR done) AS reached_last_questions,
       count(*) FILTER (WHERE done) AS finished,
       round(100.0 * count(*) FILTER (WHERE done)
             / nullif(count(*) FILTER (WHERE reached OR done), 0), 1) AS finishing_rate_pct
  FROM placed
 GROUP BY version
 ORDER BY version;
`,
    },
    related: [
      "survey.detailsCompletion",
      "survey.detailsOptIn",
      "traffic.lift",
      "traffic.confidence",
    ],
  },
  "survey.detailsCompletion": {
    label: "Completion (last questions test)",
    what: "Read beside the test of Survey 2.0's last questions: of each version's runs that answered question 1, the share that finished. Versions A and B ask the same questions until the last ones, so a gap here comes from the last questions.",
    good: "up",
    stat: "Share",
    per: "per survey run (one browser's go at the survey)",
    formula: {
      num: "Runs of the version that finished",
      den: "Runs of the version that answered question 1",
      mult: "× 100",
    },
    caveat: `${DETAILS_CAVEAT} A run answered question 1 once it pressed Next on it with an answer, reached a later screen, or finished.`,
    tables: DETAILS_TABLES,
    query: {
      lang: "SQL",
      text: `${DETAILS_RUNS}SELECT version,
       count(*) FILTER (WHERE done OR next_q1 OR past_q1) AS answered_q1,
       count(*) FILTER (WHERE done) AS finished,
       round(100.0 * count(*) FILTER (WHERE done)
             / nullif(count(*) FILTER (WHERE done OR next_q1 OR past_q1), 0), 1) AS completion_pct
  FROM placed
 GROUP BY version
 ORDER BY version;
`,
    },
    related: ["survey.detailsFinishing"],
  },
  "survey.detailsOptIn": {
    label: "Newsletter yes (last questions test)",
    what: "Read beside the test of Survey 2.0's last questions: of each version's finishers, how many said yes to the newsletter, and their share. Both versions ask it as a question of its own; today's last page asks it as a switch under the email.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finishers who said yes (marketing_opt_in)",
      den: "The version's finishers",
      mult: "× 100",
    },
    caveat: `${DETAILS_CAVEAT} A yes given in the miss-out sheet counts.`,
    tables: DETAILS_TABLES,
    query: {
      lang: "SQL",
      text: `${DETAILS_RUNS}SELECT version,
       count(*) FILTER (WHERE done AND opted_in) AS newsletter_yes,
       count(*) FILTER (WHERE done) AS finished,
       round(100.0 * count(*) FILTER (WHERE done AND opted_in)
             / nullif(count(*) FILTER (WHERE done), 0), 1) AS yes_rate_pct
  FROM placed
 GROUP BY version
 ORDER BY version;
`,
    },
    related: ["survey.detailsFinishing", "survey.s2OptIn"],
  },
  "survey.rewardsReach": {
    label: "Reached question 10 (micro-rewards test)",
    what: "What decides the micro-rewards test: of the runs that answered question 1, the share that reached question 10, with micro-rewards against without. With: half of the new Survey 2.0 runs see how others answered six of its questions, right after answering each; three questions sit later and the Science sheet is left out. Mark's board puts the first two before the survey's biggest early drop, at question 3.",
    good: "up",
    stat: "Share",
    per: "per survey run (one browser's go at the survey)",
    formula: {
      num: "Runs of the half that reached question 10",
      den: "Runs of the half that answered question 1",
      mult: "× 100",
    },
    caveat: `${REWARDS_CAVEAT} Questions 1 to 10 are the same in both halves: 01002 comes 11th without and 25th with. A run reached question 10 on it or any later question, or by finishing; it answered question 1 once it pressed Next on it with an answer, reached a later screen, or finished.`,
    tables: REWARDS_TABLES,
    query: {
      lang: "SQL",
      text: `${REWARDS_RUNS}SELECT half,
       count(*) FILTER (WHERE done OR next_q1 OR past_q1) AS answered_q1,
       count(*) FILTER (WHERE done OR reached_q10) AS reached_q10,
       round(100.0 * count(*) FILTER (WHERE done OR reached_q10)
             / nullif(count(*) FILTER (WHERE done OR next_q1 OR past_q1), 0), 1) AS q10_rate_pct
  FROM placed
 GROUP BY half
 ORDER BY half DESC;
`,
    },
    related: [
      "survey.rewardsCompletion",
      "survey.rewardsPreUnlock",
      "traffic.lift",
      "traffic.confidence",
    ],
  },
  "survey.rewardsCompletion": {
    label: "Completion (micro-rewards test)",
    what: "Read beside the micro-rewards test: of each half's runs that answered question 1, the share that finished.",
    good: "up",
    stat: "Share",
    per: "per survey run (one browser's go at the survey)",
    formula: {
      num: "Runs of the half that finished",
      den: "Runs of the half that answered question 1",
      mult: "× 100",
    },
    caveat: `${REWARDS_CAVEAT} A run answered question 1 once it pressed Next on it with an answer, reached a later screen, or finished.`,
    tables: REWARDS_TABLES,
    query: {
      lang: "SQL",
      text: `${REWARDS_RUNS}SELECT half,
       count(*) FILTER (WHERE done OR next_q1 OR past_q1) AS answered_q1,
       count(*) FILTER (WHERE done) AS finished,
       round(100.0 * count(*) FILTER (WHERE done)
             / nullif(count(*) FILTER (WHERE done OR next_q1 OR past_q1), 0), 1) AS completion_pct
  FROM placed
 GROUP BY half
 ORDER BY half DESC;
`,
    },
    related: ["survey.rewardsReach"],
  },
  "survey.rewardsPreUnlock": {
    label: "Paid pre-unlock rate (micro-rewards test)",
    what: "Read beside the micro-rewards test: of each half's finished surveys, how many paid the pre-unlock, and their share. It is AP's paid pre-unlock rate, the report unlock Mark's card reads.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys of the half whose pre-unlock was paid",
      den: "The half's finished surveys",
      mult: "× 100",
    },
    caveat: `A finished survey is in the half its session drew, if its run began while the switch was on: from its first switch-on on the admin page to its switch-off, but not while it was off in between. One begun outside that is in neither. Only Survey 2.0's surveys count: pay to start's buyers take the classic survey. A sale is a paid pre-unlock above €0 (plan initial), counted whenever it was paid; €0 is no sale. Read from the switch-on to the range's last day, whatever the range's first. The team's accounts and our test probes are left out. The filters narrow it as they narrow the page's finishers; the query reads all traffic.`,
    tables: [
      {
        source: "production",
        table: "survey_submission",
        columns:
          "id, session_id, status, created_date_time, start_date_time, terms_version, utm_tracker, user_id",
        filters:
          "Survey 2.0's surveys (terms_version 2026-11-23) finished to the range's last day, begun while the switch was on (start_date_time). Source, device, tier and new or returning as the page's finishers.",
      },
      {
        source: "production",
        table: "prepaid_report_access",
        columns: "consumed_submission_id, offer, paid_at, status",
        filters: "Leaves out the surveys pay to start's purchases claimed. No filter.",
      },
      {
        source: "production",
        table: "personal_report",
        columns: "id, survey_submission_id",
        filters: "Ties a payment to its survey.",
      },
      {
        source: "production",
        table: "payment",
        columns: "personal_report_id, amount, status, is_test, metadata",
        filters:
          "Paid pre-unlocks (metadata plan initial) above €0, not tests, of the surveys above.",
      },
      ...REWARDS_SWITCH_TABLES,
    ],
    query: {
      lang: "SQL",
      text: `-- The micro-rewards test's finished surveys: Survey 2.0's (terms_version '2026-11-23'), finished
-- to the range's last day (Berlin), from runs begun while its switch was on, each in the half its
-- session draws (micro_rewards_arm). The team's accounts, our test probes and pay to start's
-- buyers are left out.
WITH ${REWARDS_SWITCH},
finishers AS (
  SELECT s.id,
         CASE micro_rewards_arm(s.session_id::text) WHEN 'on' THEN 'With micro-rewards'
              ELSE 'Without micro-rewards' END AS half
    FROM survey_submission s
    JOIN rewards_switch o ON s.start_date_time >= o.on_at
     AND (o.off_at IS NULL OR s.start_date_time < greatest(o.off_at, o.on_at))
     AND NOT EXISTS (SELECT 1 FROM rewards_gaps g
                      WHERE s.start_date_time >= g.off_at AND s.start_date_time < g.back_at)
   CROSS JOIN LATERAL (SELECT CASE WHEN pg_input_is_valid(s.utm_tracker, 'jsonb') THEN s.utm_tracker::jsonb END AS tag) t
   WHERE s.status = 'completed' AND s.terms_version = '2026-11-23'
     AND s.created_date_time < ((:to::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin')
     AND NOT EXISTS (SELECT 1 FROM ap_team_user u WHERE u.id = s.user_id)
     AND NOT coalesce(jsonb_typeof(t.tag) = 'object'
           AND (lower(trim(t.tag->>'utm_medium')) = 'probe'
                OR lower(trim(t.tag->>'utm_source')) IN ('prod-verification', 'prod-e2e-check', 'staging-e2e-check', 'verify')
                OR t.tag->>'journey' = 'pay_to_start'), false)
     AND NOT EXISTS (SELECT 1 FROM prepaid_report_access p
                      WHERE p.consumed_submission_id = s.id AND p.offer IS NOT NULL
                        AND p.paid_at IS NOT NULL AND p.status IN ('succeeded', 'refunded'))
),
-- The surveys whose pre-unlock was paid: the €1.99 Core Archetype or a chosen price above €0.
paid AS (
  SELECT DISTINCT f.id
    FROM finishers f
    JOIN personal_report pr ON pr.survey_submission_id = f.id
    JOIN payment p ON p.personal_report_id = pr.id
   WHERE p.status = 'succeeded' AND NOT coalesce(p.is_test, false) AND p.amount > 0
     AND p.metadata->>'plan' = 'initial'
)
SELECT f.half, count(*) AS finished_surveys, count(p.id) AS paid_pre_unlock,
       round(100.0 * count(p.id) / count(*), 1) AS paid_pre_unlock_rate_pct
  FROM finishers f
  LEFT JOIN paid p ON p.id = f.id
 GROUP BY 1
 ORDER BY 1 DESC;
`,
    },
    related: ["survey.rewardsReach", "focus.pre-rate"],
  },
  "survey.s2Finishing": {
    label: "Finishing rate (Survey 2.0 test)",
    what: `What decided the Survey 2.0 test (registry #14), which ended on ${S2_ENDED} with Survey 2.0 the winner: of the runs that answered question 1, the share that went on to finish, per half. Survey 2.0 against the classic survey, read from the switch-on to the test's end, or the range's last day when that is sooner, whatever the range's first.`,
    good: "up",
    stat: "Share",
    per: "per survey run (one browser's go at the survey)",
    formula: {
      num: "Runs of the half that finished",
      den: "Runs of the half that answered question 1",
      mult: "× 100",
    },
    caveat: `Each half is the version a run was actually asked, read from its first questions (Survey 2.0 opens on 10003 and asks the name last; the classic survey opens on the name), never the half its session id drew: the survey's server stamps the order only into a tracker that already exists, so most runs carry none. Read from the switch-on (${S2_SWITCH} Berlin) to the test's end (${S2_END_WHEN} Berlin), or the range's last day when that is sooner, whatever the range's first: runs begun before it were all asked the classic survey, and runs begun after it Survey 2.0, in no test. A run answered question 1 once it pressed Next on it with an answer, went past it (a later question reached, or an answer on the landing page's card) or finished, so one whose next step was never recorded still counts. One that typed an answer and closed the tab without pressing Next didn't answer it. A run still on a question (a step in the last half hour) waits until it finishes or leaves. The team's runs and pay to start's buyers (in no survey test) are left out. The filters narrow it as they narrow the question funnel; the query reads all traffic.`,
    tables: [
      // The steps' answered flag too: Next pressed on question 1 with an answer.
      ...FUNNEL_TABLES.map((t) =>
        t.table === "survey_behavior_event" ? { ...t, columns: `${t.columns}, answered` } : t
      ),
      {
        source: "production",
        table: "prepaid_report_access",
        columns: "survey_session_id, paid_at",
        filters: "Leaves out the survey drafts pay to start's purchases claimed. No filter.",
      },
    ],
    query: { lang: "SQL", text: S2_FINISHING },
    related: ["survey.order", "traffic.lift", "traffic.chance", "traffic.confidence"],
  },
  "survey.s2Finishers": {
    label: "Finishers (Survey 2.0 test)",
    what: "The surveys finished from runs begun during the Survey 2.0 test, up to its last day or the range's, whichever is sooner, per half: the people the figures beside the test are read over.",
    stat: "Count",
    per: "per finished survey",
    formula: {
      num: "Surveys finished up to the test's last day or the range's, begun during the test, in the half they were asked",
    },
    caveat: S2_CAVEAT,
    tables: S2_TABLES,
    query: {
      lang: "SQL",
      text: `${S2_FINISHERS}SELECT half, count(*) AS finishers FROM finishers GROUP BY half ORDER BY half DESC;
`,
    },
    related: ["survey.s2OptIn", "survey.s2Minutes", "survey.s2Expert", "survey.s2Pre"],
  },
  "survey.s2OptIn": {
    label: "Opt-in rate (Survey 2.0 test)",
    what: "Of each half's finishers, the share who said yes to our marketing emails. Survey 2.0 asked it as a switch under the email on its details page.",
    good: "up",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finishers who opted in (marketing_opt_in)",
      den: "The half's finishers",
      mult: "× 100",
    },
    caveat: `${S2_CAVEAT} A yes given in the miss-out sheet counts.`,
    tables: S2_TABLES,
    query: {
      lang: "SQL",
      text: `${S2_FINISHERS}SELECT half, count(*) FILTER (WHERE marketing_opt_in) AS opted_in, count(*) AS finishers,
       round(100.0 * count(*) FILTER (WHERE marketing_opt_in) / count(*), 1) AS opt_in_pct
  FROM finishers
 GROUP BY half
 ORDER BY half DESC;
`,
    },
    related: ["survey.s2Finishers"],
  },
  "survey.s2Minutes": {
    label: "Median time (Survey 2.0 test)",
    what: "How long a finisher of each half took over the survey, the middle value. It sets the minutes the guide promises.",
    stat: "Median",
    per: "per finished survey",
    formula: { num: "The median of the finishers' survey time (duration_ms)" },
    caveat: `${S2_CAVEAT} The survey's own clock, from its start to the submit; a survey with no time recorded is left out.`,
    tables: S2_TABLES,
    query: {
      lang: "SQL",
      text: `${S2_FINISHERS}SELECT half, count(*) AS timed,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) / 1000 AS median_seconds
  FROM finishers
 WHERE duration_ms > 0
 GROUP BY half
 ORDER BY half DESC;
`,
    },
    related: ["survey.s2Finishers", "survey.medianTime"],
  },
  "survey.s2Expert": {
    label: "Expert talks (Survey 2.0 test)",
    what: "How many Survey 2.0 finishers asked for a free talk with one of our experts (question 17004 answered Yes), and their share of the finishers who were asked. Survey 2.0 asked it until December 2026, when it was retired. The classic survey never did.",
    stat: "Count and share",
    per: "per finished survey",
    formula: {
      num: "Survey 2.0 finishers who answered Yes to 17004",
      den: "Survey 2.0's finishers who were asked it",
      mult: "× 100",
    },
    caveat: `${S2_CAVEAT} Only the answer is read, never the phone number given with a Yes.`,
    tables: [
      ...S2_TABLES,
      {
        source: "production",
        table: "survey_submission_answer",
        columns: "survey_submission_id, survey_question_id, answer_option_id",
        filters: "The expert question's answer of each Survey 2.0 finisher above.",
      },
      {
        source: "production",
        table: "survey_question",
        columns: "id, frontend_qid",
        filters: "The expert question, 17004.",
      },
      {
        source: "production",
        table: "answer_option",
        columns: "id, option_text",
        filters: "The answer's words: a Yes starts with Yes.",
      },
    ],
    query: {
      lang: "SQL",
      text: `${S2_FINISHERS}-- The expert question (17004), which only Survey 2.0 asked: its option, never the phone number
-- kept with a Yes (answer_text).
SELECT count(*) AS survey_2_finishers,
       count(a.id) AS were_asked,
       count(*) FILTER (WHERE ao.option_text ~* '^yes') AS asked_for_a_talk,
       round(100.0 * count(*) FILTER (WHERE ao.option_text ~* '^yes') / nullif(count(a.id), 0), 1) AS share_pct
  FROM finishers f
  LEFT JOIN survey_submission_answer a
         ON a.survey_submission_id = f.id
        AND a.survey_question_id IN (SELECT id FROM survey_question WHERE frontend_qid = '17004')
  LEFT JOIN answer_option ao ON ao.id = a.answer_option_id
 WHERE f.half = 'Survey 2.0';
`,
    },
    related: ["survey.s2Finishers"],
  },
  "survey.s2Pre": {
    label: "Pre-unlock (Survey 2.0 test)",
    what: "What each half's finishers paid for the pre-unlock, in each half of the price tests (#13, ended 9 Dec 2026: the €1.99 page, or Choose your price; then #1015, running: today's picker, or Marcus's with €3.99 in the €1.99's place): how many paid, the pay rate, and the money per finisher.",
    good: "up",
    stat: "Share; average (ratio of sums)",
    per: "per finished survey",
    formula: {
      num: "Finishers who paid for the pre-unlock, or what they first paid for it",
      den: "The half's finishers in that half of the price test",
      mult: "× 100 for the pay rate",
    },
    caveat: `${S2_CAVEAT} A finisher is in a half of a price test by the stamp the survey's server writes while the switch is on (gate_reveal_arm: fixed or choose; from the Choose your price test, choose_199 or choose_399); one without it is in neither row. #13's halves (fixed, choose) count nothing paid from #1015's start (9 Dec 2026, 03:30 Berlin), as its own section on Payment does. #1015's halves count only the readers who finished from its count's start (${berlinWhen(GATE_PICKER_COUNT_FROM_AT)} Berlin, the release of the €0 card and the new own-amount box), as Payment counts them, and show once the range reaches that day. A sale is a paid pre-unlock above €0 (plan initial), counted once, at what was first paid; a €0 choice is no sale. So far: a later payment still counts.`,
    tables: [
      ...S2_TABLES,
      {
        source: "production",
        table: "personal_report",
        columns: "id, survey_submission_id",
        filters: "Ties a payment to its survey.",
      },
      {
        source: "production",
        table: "payment",
        columns: "personal_report_id, amount, status, is_test, metadata, payment_date_time",
        filters:
          "Paid pre-unlocks (metadata plan initial) above €0, not tests, of the finishers above.",
      },
    ],
    query: {
      lang: "SQL",
      text: `${S2_FINISHERS.trimEnd()},
-- Each finisher's first paid pre-unlock: the €1.99 Core Archetype or a chosen price above €0.
first_pre AS (
  SELECT DISTINCT ON (f.id) f.id, p.amount, coalesce(p.payment_date_time, p.created_date_time) AS paid_at
    FROM finishers f
    JOIN personal_report pr ON pr.survey_submission_id = f.id
    JOIN payment p ON p.personal_report_id = pr.id
   WHERE p.status = 'succeeded' AND NOT coalesce(p.is_test, false) AND p.amount > 0
     AND p.metadata->>'plan' = 'initial'
   ORDER BY f.id, coalesce(p.payment_date_time, p.created_date_time), p.id
)
-- Per half, and per half of the price tests (gate_reveal_arm: #13's fixed €1.99 or choose, whose
-- payments count until #1015 began; then #1015's choose_199 or choose_399, whose readers count
-- from its count's start, as Payment counts them).
SELECT f.half, f.tag->>'gate_reveal_arm' AS price_half, count(*) AS free_finishers,
       count(fp.id) AS paid, round(100.0 * count(fp.id) / count(*), 1) AS pay_rate_pct,
       round(coalesce(sum(fp.amount), 0) / count(*), 2) AS pre_unlock_eur_per_finisher
  FROM finishers f
  LEFT JOIN first_pre fp ON fp.id = f.id
   AND (f.tag->>'gate_reveal_arm' IN ('choose_199', 'choose_399') OR fp.paid_at < '${GATE_PICKER_START_AT}')
 WHERE f.tag->>'gate_reveal_arm' IN ('fixed', 'choose', 'choose_199', 'choose_399')
   AND (f.tag->>'gate_reveal_arm' IN ('fixed', 'choose') OR f.finished_at >= '${GATE_PICKER_COUNT_FROM_AT}')
 GROUP BY 1, 2
 ORDER BY 1 DESC, 2 DESC;
`,
    },
    related: ["survey.s2Finishers", "payment.pk-revenue", "payment.gp-revenue"],
  },
  "survey.starts": {
    label: "Survey starts",
    what: "Survey runs begun in the range that answered at least the first question (a run is one browser's go at the survey). It is the top of the survey funnel: fewer starts means fewer people trying the survey.",
    good: "up",
    stat: "Count",
    per: "per survey session (one browser's run of the survey)",
    formula: { num: "Survey sessions begun in the range that answered the first question" },
    caveat:
      "Counted on the day the run began. The team's own runs (staff accounts, and unfinished runs from the networks the team's surveys came from) and our test probes are left out. Before 18 Sep 2026 starts read low (drafts of people who declined cookies were cleared after 30 days), so a range starting earlier is blank. A start can be split by source only within the last 30 days (an unfinished run keeps its source only in its draft) and by device from 13 Oct 2026; never by country tier or new or returning.",
    tables: [
      {
        source: "production",
        table: "survey_behavior_event",
        columns: "session_id, created_at, answered, direction, client_ip, device_type",
        filters: "Period (the run's first created_at). Device (device_type, from 13 Oct 2026).",
      },
      {
        source: "production",
        table: "survey_partial_save",
        columns: "session_id, started_at, current_index, utm_tracker, saved_at, client_ip",
        filters: "Period (started_at). Source (utm_tracker, kept 30 days).",
      },
      {
        source: "production",
        table: "survey_submission",
        columns: "session_id, start_date_time, status, user_id, utm_tracker",
        filters: "Period (start_date_time). Source (utm_tracker).",
      },
    ],
    query: { lang: "SQL", text: STARTS },
    related: ["survey.subs", "survey.completion", "survey.firstStep"],
  },
  "survey.subs": {
    label: "Submissions",
    what: "Finished surveys: people who answered the last question and submitted in the range. Each one gets a report, so this is the number of new reports.",
    good: "up",
    stat: "Count",
    per: "per finished survey (a person who finishes twice counts twice)",
    formula: { num: "Surveys finished in the range" },
    caveat:
      "Counted on the day the survey was finished, whenever it began. The team's own accounts (an @loveiq.org address, or one that used the team's test code) and our test probes are left out.",
    tables: [
      {
        source: "production",
        table: "survey_submission",
        columns: "status, created_date_time, user_id, utm_tracker",
        filters:
          "Period (created_date_time). Source (utm_tracker). Device (the reader's price quote, else the survey's steps). Country tier (the price quote's). New or returning (the visit in PostHog).",
      },
    ],
    query: { lang: "SQL", text: SUBS },
    related: ["survey.starts", "survey.completion", "survey.demoN"],
  },
  "survey.completion": {
    label: "Completion",
    what: "Finished surveys for every survey start in the range: how many of the people who begin the survey get to the end. Landing's Survey complete CVR is the same figure.",
    good: "up",
    stat: "Ratio, shown as a share",
    per: "per survey start",
    formula: { num: "Submissions", den: "Survey starts", mult: "× 100" },
    caveat:
      "Each side is counted on its own day: a survey finished in the range counts even if it began before it. So this is close to, not exactly, the share of the range's starts that finished. Blank wherever survey starts are blank.",
    tables: [
      {
        source: "production",
        table: "survey_submission",
        columns: "status, created_date_time, start_date_time, user_id, utm_tracker",
        filters: "Period (created_date_time for submissions, start_date_time for starts). Source.",
      },
      {
        source: "production",
        table: "survey_behavior_event",
        columns: "session_id, created_at, answered, direction, client_ip",
        filters: "Period (the run's first step). Device (from 13 Oct 2026).",
      },
      {
        source: "production",
        table: "survey_partial_save",
        columns: "session_id, started_at, current_index, utm_tracker, client_ip",
        filters: "Period (started_at). Source (kept 30 days).",
      },
    ],
    query: { lang: "SQL", text: COMPLETION },
    related: ["survey.starts", "survey.subs", "survey.lastStep"],
  },

  "survey.funnel": {
    label: "Question funnel",
    what: "Every question in the order it is asked, with how many survey runs reached it and how many left there. It shows where people drop out of the survey.",
    stat: "Count",
    per: "per survey run",
    formula: { num: "Survey runs that reached each question, and those that left there" },
    caveat: FUNNEL_CAVEAT,
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: FUNNEL_ROWS },
    related: ["survey.reached", "survey.exits", "survey.ofPrev", "survey.order"],
  },
  "survey.order": {
    label: "The question order test and the Survey 2.0 test",
    what: `Two tests, one stacked on the other (Mark, 25 Nov 2026). The question order test (C13): from 6 Oct 2026 half of the new survey runs were asked five later questions first. Its Variant, the new order, won, and every run begun from ${ORDER_TEST_END_DAY} was asked it. The Survey 2.0 test: from its switch-on (${S2_SWITCH} Berlin) half of the new runs were asked Survey 2.0 (its Variant: Mark's survey review, its own screens, order and words) and half the new order, the first test's winner and this test's Control. Survey 2.0 won: the test ended on ${S2_ENDED}, and every run begun since is asked Survey 2.0. Each order has its own funnel; the number beside it is how many runs were asked that way. The Survey 2.0 test's Control pill is the new order's runs begun during it, without pay to start's buyers, so it holds fewer runs than the question order test's Variant pill. Its readout is in the Survey 2.0 test section. In a range from the day after a test ended, nobody was in it: its pills are just the orders, the old one only while a draft begun in it is resumed. On top of Survey 2.0, Mark's micro-rewards test: from its switch-on, half of the new Survey 2.0 runs see six micro-rewards (the statistics a question shows once answered) and are asked 01002, 03010 and 09013 later. Their runs have funnels of their own, in their order, as the Micro-rewards test's pills; Survey 2.0's and the versions' pills then keep the runs without.`,
    stat: "Count",
    per: "per survey run",
    formula: { num: "Survey runs begun in the range, by the order they were asked in" },
    caveat: `A run's order is read from its first six questions: the order they follow with the fewest questions passed over. A run that left within the opening both orders share goes to the half its session was dealt during the test, and to the new order from ${ORDER_TEST_END_DAY}. Runs begun before the test (6 Oct 2026, evening) were all asked the old order, and a draft begun in it keeps it when resumed. A run is Survey 2.0's when its first questions follow 2.0's screens better than either classic order: 2.0 opens on 10003 and asks the name only among its last questions, so no classic run (which opens on the name) fits it. From the minute the test of 2.0's last questions went on, a 2.0 run counts under the version it had: read from the last screens it reached, or, if it left before them, the version its session was dealt. This query reads 2.0's runs together; the versions' own query is in the Last questions test's explanations. A 2.0 run's half of the micro-rewards test is the one its session drew while the switch was on (from its first switch-on on the admin page to its switch-off, but not while it was off in between); one begun outside that counts in the funnels without them. The funnels' time, went back and skipped read both halves together: a step doesn't record the half. The team's runs are left out.`,
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: ORDER_RUNS },
    related: ["survey.funnel", "survey.firstStep"],
  },
  "survey.firstStep": {
    label: "First step",
    what: "Survey runs begun in the range that reached a question: the top of the question funnel. Each got at least as far as the first question (10003 in Survey 2.0, the name question in the classic survey).",
    stat: "Count",
    per: "per survey run",
    formula: { num: "Survey runs begun in the range with a step on a question" },
    caveat:
      "In the order picked above; Survey starts counts every order and version. Starts are the runs begun in the range that answered a question, so they leave out runs that opened the first question and left without answering, and they leave out our test probes: the orders' first steps together differ from Survey starts by about that many.",
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: FUNNEL_ROWS },
    related: ["survey.lastStep", "survey.starts", "survey.order"],
  },
  "survey.lastStep": {
    label: "Reached last step",
    what: "The share of the first step's runs that reached the survey's last question, and how many runs that is.",
    good: "up",
    stat: "Share",
    per: "per survey run",
    formula: {
      num: "Runs that reached the last question",
      den: "Runs that reached the first question",
      mult: "× 100",
    },
    caveat:
      "The last question is the hints opt-in (16015), after the email question, in the classic survey; in Survey 2.0 it is the details page (00010), which asks for the email and the opt-in among the reader's details. Reaching it is not quite finishing: Submissions counts the finished surveys.",
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: FUNNEL_ROWS },
    related: ["survey.firstStep", "survey.ofStart", "survey.completion"],
  },
  "survey.reached": {
    label: "Reached",
    what: "Survey runs begun in the range that got at least as far as this question. Never more than the question before: a run that went back to an earlier question and left from there counts as reaching its furthest, and as an exit where it left.",
    stat: "Count",
    per: "per survey run",
    formula: {
      num: "Survey runs begun in the range with a step on the question, or on one after it",
    },
    caveat: FUNNEL_CAVEAT,
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: FUNNEL_ROWS },
    related: ["survey.ofStart", "survey.ofPrev", "survey.exits"],
  },
  "survey.funnelBar": {
    label: "Funnel",
    what: "A bar as long as the share of the first step's runs that reached the question: the % of start beside it, drawn.",
    stat: "Share",
    per: "per survey run",
    formula: {
      num: "Runs that reached the question",
      den: "Runs that reached the first question",
      mult: "× 100",
    },
    caveat: FUNNEL_CAVEAT,
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: FUNNEL_ROWS },
    related: ["survey.ofStart", "survey.reached"],
  },
  "survey.ofStart": {
    label: "% of start",
    what: "Of the runs that reached the first question, the share that got to this one. It falls question by question as people leave.",
    good: "up",
    stat: "Share",
    per: "per survey run",
    formula: {
      num: "Runs that reached the question",
      den: "Runs that reached the first question",
      mult: "× 100",
    },
    caveat: FUNNEL_CAVEAT,
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: FUNNEL_ROWS },
    related: ["survey.ofPrev", "survey.reached", "survey.lastStep"],
  },
  "survey.ofPrev": {
    label: "% of prev.",
    what: "Of the runs that reached the question before, the share that reached this one. Below 95% the row is orange: more than 5% were lost at this step.",
    good: "up",
    stat: "Share",
    per: "per survey run",
    formula: {
      num: "Runs that reached the question",
      den: "Runs that reached the question before it",
      mult: "× 100",
    },
    caveat: "Never above 100%: no question has more runs than the one before it. " + FUNNEL_CAVEAT,
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: FUNNEL_ROWS },
    related: ["survey.ofStart", "survey.dropRate", "survey.exits"],
  },
  "survey.exits": {
    label: "Exits",
    what: "Survey runs whose last step was on this question and that never finished: the people who left the survey here. A run with a step in the last half hour is still answering, not gone.",
    good: "down",
    stat: "Count",
    per: "per survey run",
    formula: {
      num: "Runs whose last step was the question, in the range, and that never finished",
    },
    caveat:
      "A run whose last step falls after the range is not an exit in it, and one that finished later is never an exit. " +
      FUNNEL_CAVEAT,
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: FUNNEL_ROWS },
    related: ["survey.dropRate", "survey.exitsTrend", "survey.reached"],
  },
  "survey.dropRate": {
    label: "Drop-out rate",
    what: "Of the runs the question was put to, the share that left the survey there. Shown above 5.0% (5.1% and up), it is red in the table and orange in the chart.",
    good: "down",
    stat: "Share",
    per: "per survey run the question was put to",
    formula: {
      num: "Exits",
      den: "Runs the question was put to (not those begun before it was added)",
      mult: "× 100",
    },
    caveat: FUNNEL_CAVEAT,
    tables: FUNNEL_TABLES,
    query: { lang: "SQL", text: FUNNEL_ROWS },
    related: ["survey.exits", "survey.reached", "survey.ofPrev"],
  },
  "survey.medianTime": {
    label: "Median time",
    what: "How long people stay on the question before moving on: half of the stays are quicker, half slower. A slow question may be unclear or hard.",
    stat: "Median",
    per: "per stay on the question's screen (someone who comes back to it counts again)",
    formula: { num: "Time on the question's screen, until moving on" },
    caveat: `Stays of 30 minutes or more (a tab left open) are left out. All traffic, whatever the filters: a step doesn't record a run's source. Each pill reads its own version's runs: Survey 2.0's, the Survey 2.0 test's Control's, or the classic survey's for the old and new orders. A step doesn't record a run's classic order either, so in a range that reaches back into the question order test (to ${ORDER_TEST_END_DAY}) the two orders read their runs together, and the column, the chart and the question detail say both orders. The team's runs are left out. In whole seconds.`,
    tables: [
      {
        source: "production",
        table: "survey_behavior_event",
        columns: "session_id, q_id, time_spent_ms, direction, created_at",
        filters: "Period (created_at). Not split by the other filters.",
      },
      T_BUYERS_OUT,
    ],
    query: { lang: "SQL", text: MEDIAN_TIME },
    related: ["survey.skipped", "survey.reached"],
  },
  "survey.timeSoFar": {
    label: "Survey time so far",
    what: "The questions' median times added up in the order they are asked, from the first question to this one: about how long the survey has taken by the time someone reaches it.",
    stat: "Sum of medians",
    per: "per question, in the order picked",
    formula: { num: "The median times of the first question to this one, added up" },
    caveat:
      "A sum of each question's median, not the median of people's own times: nobody need have taken exactly this long. It runs shorter than a whole survey's time from start to finish: medians leave out the slow stays, and the cards before question 1 (the short guide, before it the intro wizard) are not in it. Each median is all traffic's, whatever the filters, and the picked version's (the old and new orders' together in a range that reaches back into the question order test); a question with no time recorded in the range adds nothing. The team's runs are left out.",
    tables: [
      {
        source: "production",
        table: "survey_behavior_event",
        columns: "session_id, q_id, time_spent_ms, direction, created_at",
        filters: "Period (created_at). Not split by the other filters.",
      },
      T_BUYERS_OUT,
    ],
    query: { lang: "SQL", text: TIME_SO_FAR },
    related: ["survey.medianTime"],
  },
  "survey.exitsTrend": {
    label: "Exits over time",
    what: "The question's exits week by week (day by day for a range up to two weeks, month by month past four months), so a question that suddenly loses people stands out.",
    good: "down",
    stat: "Count",
    per: "per survey run, per day, week or month (by the range's length)",
    formula: {
      num: "Runs whose last survey step was the question that week and that never finished",
    },
    caveat:
      "The order picked above, under the filters, as the Exits column. Each exit is on the day of the run's last step. By day the points add up to the question's exits. Only whole weeks or months are drawn, so exits in a part-week or part-month at either end of the range (over 12 months, the current month) are in Exits but not on the line.",
    tables: [
      {
        source: "production",
        table: "survey_behavior_event",
        columns: "session_id, q_id, question_index, created_at, direction",
        filters:
          "Period (the range's runs, by the day of their last step); source and device as the funnel.",
      },
    ],
    query: { lang: "SQL", text: EXITS_WEEK },
    related: ["survey.exits", "survey.dropRate"],
  },

  "survey.sheets": {
    label: "Sheets",
    what: "The short cards that open between the survey's questions: a research note, a Trustpilot review, an expert's quote, the State of Desire promo, the report map (\"How to read your report\", for readers who choose their price), the premium survey upsell and, after a No to the hints emails on the last question, the miss-out sheet. Each opens once per run; all but the miss-out sheet have their own switch. Below them, from the day their switch first went on (survey_2_micro_rewards), Mark's six micro-rewards in Survey 2.0: the statistics a question shows once it is answered, named for that question and not numbered. They stay out of the tiles, which are the sheets'. One opens for nobody now and shows only in a range that reaches its days: the halfway card, taken out on 26 Nov 2026. The report map opened for nobody from 9 Dec 2026, when every reader began to choose a price, until its redesign for them went live.",
    stat: "Count",
    per: "per person a sheet opened for",
    formula: {
      num: "People each sheet opened for, those who left with it open, its median time open, and its taps",
    },
    caveat: `${SHEET_PEOPLE} On the charts and in the question funnel each sheet sits between the questions where it opens, in the order picked: after its question, before the question it opens over (the expert's, from the 11th question on, so never in the old order), with three questions left (the report map), or after the opt-in question (the miss-out sheet; on Survey 2.0's last page, where the opt-in is a switch, on that page). A micro-reward sits on its question in the funnels of the runs with micro-rewards: it shows there once the question is answered, before the next one. Those runs never see the Science sheet: Micro-Reward 3 shows 02004's answers in its place. A sheet that opens for nobody now sits there only in a range that reaches its days. Under a version of Survey 2.0's last questions the figures are all Survey 2.0 runs together: PostHog can't tell the version of a run that left before them. With or without micro-rewards, too: PostHog can't tell a run's half.`,
    tables: SHEET_EVENTS,
    query: { lang: "HogQL", text: SHEETS },
    related: [
      "survey.sheetsOn",
      "survey.sheetSaw",
      "survey.sheetBounce",
      "survey.sheetTime",
      "survey.sheetConversion",
    ],
  },
  "survey.sheetsOn": {
    label: "Sheets in the survey",
    what: "How many of the eight sheets are on now, so a survey run meets them: the survey's seven by their switches (the halfway card never: it was taken out), and the miss-out sheet, which has no switch and is always on.",
    stat: "Count",
    per: "per sheet, now",
    formula: {
      num: "Sheets whose switch is on, plus the miss-out sheet; never the halfway sheet (taken out on 26 Nov 2026), and the report map only while Choose your price is on (report_gate_choose_price)",
    },
    caveat:
      "Now, whatever the range. A sheet with a price (State of Desire, report map, premium survey upsell) never opens for someone who paid before the survey. The halfway sheet was taken out for everyone on 26 Nov 2026, whatever its switch. The report map is Mark's redesign of 8 Dec 2026, \"How to read your report\": it tells readers they choose their price, so it opens only for those who do, while Choose your price is on (report_gate_choose_price), which is every reader since 9 Dec 2026. The map before it named €1.99 and opened only for readers who met the €1.99 page (Mark's test until 26 Nov 2026, then the half of Choose your price that didn't choose), until every reader began to choose on 9 Dec 2026; from then nobody met a map until the redesign went live. A switch can also be forced on in a deployment's settings (SYSTEM_FLAG_…), which the table doesn't show. The micro-rewards aren't counted: they aren't sheets, and the table lists them while their switch (survey_2_micro_rewards) has been on.",
    tables: [
      {
        source: "production",
        table: "system_flags",
        columns: "key, enabled, updated_at",
        filters: "None: the switches as they stand now.",
        unlisted:
          "Not in the catalog or the raw data explorer: the team's copy of the data leaves the switches out.",
      },
    ],
    query: {
      lang: "SQL",
      text: `-- The sheets' switches now. The halfway sheet is taken out whatever its switch (26 Nov 2026).
-- The report map also needs Choose your price's switch (report_gate_choose_price): it tells the
-- reader they choose their price, so it runs with that page, never alone.
SELECT key, enabled, updated_at
  FROM system_flags
 WHERE key IN ('survey_sheet_science', 'survey_sheet_trustpilot', 'survey_sheet_expert',
               'survey_sheet_halfway', 'survey_sheet_desire', 'survey_sheet_report_map',
               'survey_sheet_upsell', 'report_gate_archetype_reveal',
               'report_gate_choose_price')
 ORDER BY key;`,
    },
    related: ["survey.sheets"],
  },
  "survey.sheetSaw": {
    label: "Saw it",
    what: "How many people a sheet opened for in the range: it opens once per run, after (or, for the expert's quote, before) the question it sits by.",
    good: "up",
    stat: "Count",
    per: "per person",
    formula: {
      num: "People with a survey_sheet_shown for the sheet (survey_optin_sheet_shown for the miss-out sheet), in the range",
    },
    caveat: SHEET_PEOPLE,
    tables: SHEET_EVENTS,
    query: { lang: "HogQL", text: SHEETS },
    related: ["survey.sheetBounce", "survey.sheets"],
  },
  "survey.sheetBounce": {
    label: "Bounce rate",
    what: "Of the people a sheet opened for, the share who left the survey while it was open: they never closed it and answered or finished nothing after. Shown above 5.0% it is red, as a question's drop-out is.",
    good: "down",
    stat: "Share",
    per: "per person the sheet opened for",
    formula: {
      num: "Opened it, never closed it, answered or finished nothing after, 30 minutes since",
      den: "Opened it 30 minutes ago or more, closed it, or answered on",
      mult: "× 100",
    },
    caveat: `Someone who left with the sheet open is also an exit of the question it opens over in the question funnel (the steps can't tell a sheet from its question); someone who closed it and then left is an exit of the question they were then on: the next one, or for a sheet that opens before its question (the expert's, before 01005), that question. A sheet opened in the last 30 minutes and not closed yet counts nowhere yet. All sheets together: every sheet's leavers over every sheet's settled people, the micro-rewards left out. ${SHEET_PEOPLE}`,
    tables: SHEET_EVENTS,
    query: { lang: "HogQL", text: SHEETS },
    related: ["survey.sheetSaw", "survey.exits", "survey.dropRate"],
  },
  "survey.sheetTime": {
    label: "Median time",
    what: "How long a sheet stays open before it is closed: half close it quicker, half slower.",
    stat: "Median",
    per: "per person who closed the sheet",
    formula: {
      num: "Time from the sheet opening to its close (ms_open; for the miss-out sheet before 25 Nov 2026, the time between its two events), the middle one",
    },
    caveat: `Over the people who closed it: someone who left with it open has no time. All sheets together: the middle of every close, the micro-rewards left out (theirs close by themselves after 6 or 8 seconds). The time a sheet is open also counts as time on the question it opens over, in that question's median time. ${SHEET_PEOPLE}`,
    tables: SHEET_EVENTS,
    query: { lang: "HogQL", text: SHEETS },
    related: ["survey.sheetBounce", "survey.medianTime"],
  },
  "survey.sheetConversion": {
    label: "Conversion",
    what: "For a sheet with something to tap, the share of the people it opened for who tapped it, with how many did. Three have one: the State of Desire sheet's “Email me a 5€ off code” box, the premium survey upsell's “Upgrade to premium survey” (its click-through: picked, then Next) and the miss-out sheet's “Yes, I want to keep learning”. The tile is the State of Desire and miss-out sheets together. The upsell's conversion is on its own row: nothing is sold there, and with its readers in it the tile would mostly show the upsell.",
    good: "up",
    stat: "Share",
    per: "per person the sheet opened for",
    formula: {
      num: "Closed it with its box ticked, pressed Next with the premium survey picked, or tapped Yes on the miss-out sheet",
      den: "People it opened for (the tile: the State of Desire and miss-out sheets' people)",
      mult: "× 100",
    },
    caveat: `The tick is read when the sheet closes; someone who ticked it and left with it open isn't counted. The upsell's pick is read when Next is pressed: a pick left by Previous, Back or leaving the survey isn't counted. A Yes given on the opt-in after closing the miss-out sheet another way is filed under the sheet's consent version in our database, but isn't a tap on the sheet. ${SHEET_PEOPLE}`,
    tables: SHEET_EVENTS,
    query: { lang: "HogQL", text: SHEETS },
    related: ["survey.sheetSaw", "survey.sheets"],
  },
  "survey.skipped": {
    label: "Skipped",
    what: "The share of the runs the question was put to that went on without answering it. Only optional questions can be passed.",
    stat: "Share",
    per: "per survey run the question was put to",
    formula: {
      num: "Runs that went on without answering",
      den: "Runs of the picked version it was put to",
      mult: "× 100",
    },
    caveat:
      "All traffic, whatever the filters: a step doesn't record a run's source. The picked version's runs: Survey 2.0's, the Survey 2.0 test's Control's, or the classic survey's, whose two orders count together (a step doesn't record which).",
    tables: [
      {
        source: "production",
        table: "survey_behavior_event",
        columns: "session_id, q_id, answered, direction, created_at",
        filters: "Period (created_at). Not split by the other filters.",
      },
      ...FUNNEL_TABLES.slice(1),
    ],
    query: { lang: "SQL", text: SKIPPED },
    related: ["survey.reached", "survey.medianTime"],
  },
  "survey.answers": {
    label: "Answers",
    what: "How the people who finished the survey in the range answered this question: the share giving each answer, for everyone or by group.",
    stat: "Share",
    per: "per finished survey that answered the question",
    formula: {
      num: "Finished surveys giving the answer",
      den: "Finished surveys in the group that answered the question",
      mult: "× 100",
    },
    caveat:
      "Only finished surveys: the answers of people who left are not here. A multiple-choice question's shares add up to more than 100%. At most three groups, each of five people or more; the rest are named under the chart. By another question: a scale answer of 1 to 3 is Disagree, 4 Neutral, 5 to 7 Agree. Relationship: In a relationship is monogamous, open or polyamorous; Other or not stated is still figuring it out, undefined, or no answer. Device: the reader's price quote, else the survey's steps. The team and our test probes are left out.",
    tables: [
      {
        source: "production",
        table: "survey_submission_answer",
        columns:
          "survey_submission_id, survey_question_id, normalized_value, answer_option_id, was_skipped",
        filters: "The question picked.",
      },
      {
        source: "production",
        table: "survey_submission",
        columns: "id, status, created_date_time, user_id, utm_tracker",
        filters:
          "Period (created_date_time). Source (utm_tracker). Device, country tier (the price quote). New or returning (PostHog).",
      },
      {
        source: "production",
        table: "answer_option",
        columns: "id, option_text",
        filters: "None.",
      },
    ],
    query: { lang: "SQL", text: ANSWERS },
    related: ["survey.answersN", "survey.subs"],
  },
  "survey.answersN": {
    label: "n",
    what: "How many finished surveys in the group answered the question: what the group's shares are out of. A small n makes the shares jumpy.",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Finished surveys in the group that answered the question" },
    caveat:
      "A group needs five people to be shown. With no split it is everyone who answered; the note under the chart says how many finished surveys there were in all.",
    tables: [
      {
        source: "production",
        table: "survey_submission_answer",
        columns: "survey_submission_id, survey_question_id, was_skipped",
        filters: "The question picked; the period and filters through survey_submission.",
      },
    ],
    query: { lang: "SQL", text: ANSWERS },
    related: ["survey.answers"],
  },

  "survey.demographics": {
    label: "Core demographics",
    what: "Who finished the survey in the range (country, gender, age and device) against a benchmark: all finished surveys since launch, unless another is picked.",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys in the group",
      den: "Finished surveys in the range",
      mult: "× 100",
    },
    caveat:
      "The black tick is the benchmark's share; the figure on the right the difference in points, green or red from 2 points. Under a filter This survey follows it and the benchmark stays all traffic. While only Assessment A is live, all surveys means this survey.",
    tables: [
      {
        source: "production",
        table: "survey_submission",
        columns: "id, status, created_date_time, user_id, session_id, utm_tracker",
        filters:
          "Period (created_date_time; the benchmark from 21 Mar 2026 to yesterday, or the picked period). Source, device, country tier, new or returning: This survey only.",
      },
      {
        source: "production",
        table: "survey_submission_answer",
        columns: "survey_submission_id, survey_question_id, answer_option_id, answer_text",
        filters: "Questions 15001 (country), 15010 (gender), 15003 (age).",
      },
    ],
    query: { lang: "SQL", text: DEMO_COUNTRY },
    related: ["survey.demoN", "survey.benchN", "survey.demoCountry"],
  },
  "survey.demoN": {
    label: "This survey",
    what: "Finished surveys in the range, with the filters: the people the cards' bars are shares of.",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Surveys finished in the range" },
    caveat: "The same people as the Submissions tile.",
    tables: [
      {
        source: "production",
        table: "survey_submission",
        columns: "status, created_date_time, user_id, utm_tracker",
        filters: "Period (created_date_time). Source, device, country tier, new or returning.",
      },
    ],
    query: { lang: "SQL", text: DEMO_N },
    related: ["survey.benchN", "survey.subs"],
  },
  "survey.benchN": {
    label: "Benchmark",
    what: "The finished surveys the benchmark ticks are made of: all since launch (21 Mar 2026) to yesterday, or the same or the previous period when picked.",
    stat: "Count",
    per: "per finished survey",
    formula: { num: "Finished surveys in the benchmark" },
    caveat: "All traffic, whatever the filters. Staff accounts and our test probes are left out.",
    tables: [
      {
        source: "production",
        table: "survey_submission",
        columns: "status, created_date_time, user_id, utm_tracker",
        filters: "Period: the benchmark's own (not the filter bar's). No other filter.",
      },
    ],
    query: { lang: "SQL", text: DEMO_N },
    related: ["survey.demoN", "survey.demographics"],
  },
  "survey.demoCountry": {
    label: "Country",
    what: "Where the people who finished the survey live, as they answered the country question (15001), against the benchmark.",
    stat: "Share",
    per: "per finished survey",
    formula: {
      num: "Finished surveys from the country",
      den: "Finished surveys",
      mult: "× 100",
    },
    caveat:
      "The four largest countries by name; the rest add up to Other. The profile's country stands in only where the survey recorded none. Survey 2.0 asks no country since 19 Dec 2026, 21:10 Berlin: a run begun since answers with the country its connection came from.",
    tables: [
      {
        source: "production",
        table: "survey_submission_answer",
        columns: "survey_submission_id, survey_question_id, answer_option_id, answer_text",
        filters: "Question 15001; the period and filters through survey_submission.",
      },
      {
        source: "production",
        table: "user_profile",
        columns: "location_primary",
        filters: "Only where the survey recorded no country.",
      },
    ],
    query: { lang: "SQL", text: DEMO_COUNTRY },
    related: ["survey.demographics", "survey.demoGender"],
  },
  "survey.demoGender": {
    label: "Gender",
    what: "The gender the people who finished the survey gave (question 15010), against the benchmark.",
    stat: "Share",
    per: "per finished survey",
    formula: { num: "Finished surveys with the gender", den: "Finished surveys", mult: "× 100" },
    caveat:
      "As the survey words it: Women, Men, Non-binary, Other and Rather not label. The profile's gender stands in only where the survey recorded none.",
    tables: [
      {
        source: "production",
        table: "survey_submission_answer",
        columns: "survey_submission_id, survey_question_id, answer_option_id",
        filters: "Question 15010; the period and filters through survey_submission.",
      },
      {
        source: "production",
        table: "user_profile",
        columns: "gender",
        filters: "Only where the survey recorded no gender.",
      },
    ],
    query: { lang: "SQL", text: DEMO_GENDER },
    related: ["survey.demographics", "survey.demoAge"],
  },
  "survey.demoAge": {
    label: "Age",
    what: "The age range the people who finished the survey gave (question 15003), against the benchmark.",
    stat: "Share",
    per: "per finished survey",
    formula: { num: "Finished surveys in the age range", den: "Finished surveys", mult: "× 100" },
    caveat: "55+ is the survey's 55–64 and 65+ together.",
    tables: [
      {
        source: "production",
        table: "survey_submission_answer",
        columns: "survey_submission_id, survey_question_id, answer_option_id",
        filters: "Question 15003; the period and filters through survey_submission.",
      },
    ],
    query: { lang: "SQL", text: DEMO_AGE },
    related: ["survey.demographics", "survey.demoDevice"],
  },
  "survey.demoDevice": {
    label: "Device",
    what: "The devices the people who finished the survey used: Mobile (iPhone and Android), Desktop and Tablet, against the benchmark.",
    stat: "Share",
    per: "per finished survey",
    formula: { num: "Finished surveys on the device", den: "Finished surveys", mult: "× 100" },
    caveat:
      "The device of the reader's latest price quote (not one a reminder job made, nor, from 13 Dec 2026, one Google's ad crawler made: it opens report links as a computer), else the survey's latest step. Tablets are told apart only in ranges from 17 Oct 2026; before, a tablet counts as Mobile or Desktop. Unknown: neither recorded one.",
    tables: [
      {
        source: "production",
        table: "report_price_quote",
        columns: "survey_submission_id, device_type, created_date_time",
        filters:
          "The finished surveys of the period and filters. Not a quote Google's ad crawler made: a report session (report_session) with its user_agent within a minute of it.",
      },
      {
        source: "production",
        table: "survey_behavior_event",
        columns: "session_id, device_type, is_tablet, created_at",
        filters: "Where the reader has no price quote.",
      },
    ],
    query: { lang: "SQL", text: DEMO_DEVICE },
    related: ["survey.demographics", "survey.demoCountry"],
  },

  "survey.wizard": {
    label: "Intro wizard",
    what: "The cards people saw before question 1 (the intro, four slides and the consent) until the short guide took their place for every run on 11 Dec 2026, and how many went on, skipped, went back or left on each. Since then only the visitors who start from the landing page's question card reach the consent this way.",
    stat: "Count and share",
    per: "per visitor and day",
    formula: { num: "Visitors who reached each card that day" },
    caveat:
      "Our own visit log: every visitor from 17 Oct 2026, before it only visitors who accepted cookies; the intro and consent cards, Skip intro, Back and Exit are recorded from 17 Oct 2026. A visitor is one browser on one day. The four boxes come from PostHog for a range starting before 17 Oct 2026, and the engagement column always: PostHog's clicks are read up to 28 Nov 2026, 18:01, when the short guide began to take the intro's place for Survey 2.0's runs, as it can't tell the two apart. None of it follows the filters.",
    tables: [
      {
        source: "production",
        table: "funnel_event",
        columns: "visitor_id, day, event_type, first_seen",
        filters: "Period (day). No other filter.",
        watch: "One row per visitor, day and card.",
      },
      {
        source: "posthog",
        table: "events",
        columns: "$session_id, event, properties.$el_text, elements_chain, properties.$pathname",
        filters: "Period (timestamp). No other filter.",
      },
    ],
    query: { lang: "SQL", text: CARDS },
    related: ["survey.wizReached", "survey.introSaw", "survey.wizEngagement", "survey.guide"],
  },
  "survey.guide": {
    label: "Short guide",
    what: "The cards shown before question 1 in the intro's place (three rules, the perspective of today, privacy, then the consent) and how many go on, skip, go back or leave on each. Survey 2.0's runs see them, and every run while the switch survey_guide_all is on.",
    stat: "Count and share",
    per: "per visitor and day",
    formula: { num: "Visitors who saw a guide card that day, who reached each card" },
    caveat:
      "Our own visit log, every visitor, from Survey 2.0's first runs (its switch, survey_2). While survey_guide_all is on, every run sees the guide, each with its own version's consent, so the consent row holds both versions' consents. Only the visitors who saw a guide card that day: its consent row is theirs alone, and the intro's consent and question 1 rows leave them out, so no visitor counts in both tables. Skip intro on card 3 lands on the consent: a skip, not going on. A Back after question 1 that day is the browser's Back through the cards, not counted. The day in the description is that switch's last change while it is on: a change made by hand in the database, or a switch forced on in a deployment's settings (SYSTEM_FLAG_…), doesn't show there. None of it follows the filters.",
    tables: [
      {
        source: "production",
        table: "funnel_event",
        columns: "visitor_id, day, event_type, first_seen",
        filters: "Period (day). No other filter.",
        watch: "One row per visitor, day and card.",
      },
    ],
    query: {
      lang: "SQL",
      text: `-- The short guide (Survey 2.0's runs, and every run while survey_guide_all is on), per day
-- and step: the visitors who reached it, each one's time to
-- the next card, those who went on to it and those who left there (ap_guide_facts, the
-- function the page reads; 20261123140000_ap_guide_facts.sql has its body).
SELECT x->>'day' AS day, x->>'step' AS step, (x->>'n')::int AS visitors,
       (x->>'wentOn')::int AS went_on, (x->>'left')::int AS left_here, x->'ms' AS ms_to_next
  FROM json_array_elements(ap_guide_facts(:from::date, :to::date)) AS x
 ORDER BY 1, 2;
`,
    },
    related: ["survey.wizard", "survey.wizReached", "survey.wizContinue", "survey.guideSaw"],
  },
  "survey.guideSaw": {
    label: "Saw the guide",
    what: "How many people saw the short guide's first card in the range: the start of the way to question 1 for the runs that see the guide.",
    good: "up",
    stat: "Count",
    per: "per visitor and day",
    formula: { num: "Visitors on the guide's first card" },
    caveat: GUIDE_TILE_NOTE,
    tables: [GUIDE_LOG],
    query: { lang: "SQL", text: GUIDE_TILES },
    related: ["survey.introSaw", "survey.guide"],
  },
  "survey.guideAgreed": {
    label: "Agreed to consent",
    what: "The share of people who began on the short guide that agreed to the consent and went on to the questions.",
    good: "up",
    stat: "Share",
    per: "per visitor and day",
    formula: {
      num: "The guide's visitors on the consent who reached question 1 that day",
      den: "Visitors on the guide's first card",
      mult: "× 100",
    },
    caveat: GUIDE_TILE_NOTE,
    tables: [GUIDE_LOG],
    query: { lang: "SQL", text: GUIDE_TILES },
    related: ["survey.introAgreed", "survey.guideLeft"],
  },
  "survey.guideSkipped": {
    label: "Skipped cards",
    what: "Skip intro presses on the short guide's cards (each jumps to the consent) for every hundred people who saw its first card.",
    good: "down",
    stat: "Share",
    per: "per visitor and day",
    formula: {
      num: "Skip intro presses on cards 1 to 3",
      den: "Visitors on the guide's first card",
      mult: "× 100",
    },
    caveat: `Someone who skips on two cards counts twice. ${GUIDE_TILE_NOTE}`,
    tables: [GUIDE_LOG],
    query: { lang: "SQL", text: GUIDE_TILES },
    related: ["survey.introSkipped", "survey.wizSkip"],
  },
  "survey.guideLeft": {
    label: "Left before Q1",
    what: "The share of people who began on the short guide and left before question 1: on one of its cards or the consent.",
    good: "down",
    stat: "Share",
    per: "per visitor and day",
    formula: {
      num: "The guide's visitors whose furthest card that day was before question 1",
      den: "Visitors on the guide's first card",
      mult: "× 100",
    },
    caveat: GUIDE_TILE_NOTE,
    tables: [GUIDE_LOG],
    query: { lang: "SQL", text: GUIDE_TILES },
    related: ["survey.introLeft", "survey.guideAgreed"],
  },
  "survey.introSaw": {
    label: "Saw the intro",
    what: "How many people opened the survey's intro in the range: the start of the way to question 1.",
    good: "up",
    stat: "Count",
    per: "per visitor and day (before 17 Oct 2026, per PostHog visit to the survey page)",
    formula: {
      num: "Visitors on the intro card (before 17 Oct 2026: PostHog's visits to the survey page)",
    },
    caveat: `From 17 Oct 2026 our own log's visitors on the intro card (the wizard's first row): someone back on another day counts again. For a range starting earlier, PostHog's visits to the survey page up to ${S2_SWITCH}, when the short guide began to take the intro's place (it sees most of them, not people with a blocker). Compared with the period before only when both come from the same records, and the whole range.`,
    tables: [
      INTRO_LOG,
      {
        source: "posthog",
        table: "events",
        columns: "$session_id, properties.$pathname, properties.$host, timestamp",
        filters: "Period (timestamp), for a range starting before 17 Oct 2026. No other filter.",
      },
    ],
    query: { lang: "SQL", text: INTRO_TILES },
    related: ["survey.introAgreed", "survey.wizReached"],
  },
  "survey.introAgreed": {
    label: "Agreed to consent",
    what: "The share of people who began the survey that agreed to the consent and went on to the questions.",
    good: "up",
    stat: "Share",
    per: "per visitor and day (before 17 Oct 2026, per PostHog visit to the survey page)",
    formula: {
      num: "Visitors on the consent who reached question 1 that day (before 17 Oct 2026: visits that pressed I agree)",
      den: "Visitors who began: on the intro, or on the consent from the landing page's question card (before 17 Oct 2026: visits to the survey page)",
      mult: "× 100",
    },
    caveat:
      "From 17 Oct 2026 our own log; for a range starting earlier, PostHog's clicks over its visits to the survey page.",
    tables: [
      INTRO_LOG,
      {
        source: "posthog",
        table: "events",
        columns: "$session_id, properties.$el_text, timestamp",
        filters: "Period (timestamp), for a range starting before 17 Oct 2026. No other filter.",
      },
    ],
    query: { lang: "SQL", text: INTRO_TILES },
    related: ["survey.introSaw", "survey.introLeft", "survey.wizContinue"],
  },
  "survey.introSkipped": {
    label: "Skipped slides",
    what: "Skip intro presses on the slides (each jumps to the consent) for every hundred people who opened the intro.",
    good: "down",
    stat: "Share",
    per: "per visitor and day (before 17 Oct 2026, per PostHog visit to the survey page)",
    formula: {
      num: "Skip intro presses on slides 1 to 4 (before 17 Oct 2026: visits that pressed Skip Intro)",
      den: "Visitors on the intro card (before 17 Oct 2026: visits to the survey page)",
      mult: "× 100",
    },
    caveat:
      "From 17 Oct 2026 our own log, where someone who skips on two slides counts twice; for a range starting earlier, PostHog's visits that pressed it, leaving out the report's own pre-wizard, which has a Skip Intro too.",
    tables: [
      INTRO_LOG,
      {
        source: "posthog",
        table: "events",
        columns: "$session_id, properties.$el_text, elements_chain, timestamp",
        filters: "Period (timestamp), for a range starting before 17 Oct 2026. No other filter.",
      },
    ],
    query: { lang: "SQL", text: INTRO_TILES },
    related: ["survey.wizSkip", "survey.introSaw"],
  },
  "survey.introLeft": {
    label: "Left before Q1",
    what: "The share of people who began the survey that never reached question 1: they left during the intro, the slides or the consent.",
    good: "down",
    stat: "Share",
    per: "per visitor and day (before 17 Oct 2026, per PostHog visit to the survey page)",
    formula: {
      num: "Visitors whose furthest card that day was before question 1 (before 17 Oct 2026: visits in which the questions never started)",
      den: "Visitors who began: on the intro, or on the consent from the landing page's question card (before 17 Oct 2026: visits to the survey page)",
      mult: "× 100",
    },
    caveat:
      "From 17 Oct 2026 our own log; for a range starting earlier, PostHog's visits in which the questions never started.",
    tables: [
      INTRO_LOG,
      {
        source: "posthog",
        table: "events",
        columns: "$session_id, event, timestamp",
        filters: "Period (timestamp), for a range starting before 17 Oct 2026. No other filter.",
      },
    ],
    query: { lang: "SQL", text: INTRO_TILES },
    related: ["survey.introAgreed", "survey.wizExit"],
  },
  "survey.wizTime": {
    label: "Median time",
    what: "How long people stay on the card before reaching the next one: half are quicker, half slower.",
    stat: "Median",
    per: "per visitor and day",
    formula: { num: "Time from reaching the card to reaching the next one" },
    caveat:
      "Before 17 Oct 2026, slide 4's time ran to question 1, past the consent. Someone who skipped on slide 4 is left out of it. In whole seconds.",
    tables: [
      {
        source: "production",
        table: "funnel_event",
        columns: "visitor_id, day, event_type, first_seen",
        filters: "Period (day). No other filter.",
      },
    ],
    query: { lang: "SQL", text: CARDS },
    related: ["survey.wizReached", "survey.medianTime"],
  },
  "survey.wizReached": {
    label: "Reached",
    what: "Visitors who reached the card, and their share of the first card's (the intro; slide 1 for a range before 17 Oct 2026).",
    stat: "Count and share",
    per: "per visitor and day",
    formula: { num: "Visitors on the card", den: "Visitors on the first card", mult: "× 100" },
    caveat:
      "People who start from the landing page's question card skip the intro and land on the consent: they are left out of the consent's share (the query's from_landing_card).",
    tables: [
      {
        source: "production",
        table: "funnel_event",
        columns: "visitor_id, day, event_type",
        filters: "Period (day). No other filter.",
      },
    ],
    query: { lang: "SQL", text: CARDS },
    related: ["survey.wizContinue", "survey.wizExit"],
  },
  "survey.wizContinue": {
    label: "Continue",
    what: "Of the visitors on the card, the share who reached the next card that day.",
    good: "up",
    stat: "Share",
    per: "per visitor and day",
    formula: {
      num: "Visitors who reached the next card that day",
      den: "Visitors on the card",
      mult: "× 100",
    },
    caveat:
      "Skip intro on slide 4 lands on the consent too: that is a skip, not going on. Before the consent recorded itself (17 Oct 2026) its Continue is PostHog's: visits that pressed I agree over visits to the survey page.",
    tables: [
      {
        source: "production",
        table: "funnel_event",
        columns: "visitor_id, day, event_type, first_seen",
        filters: "Period (day). No other filter.",
      },
    ],
    query: { lang: "SQL", text: CARDS },
    related: ["survey.wizReached", "survey.introAgreed"],
  },
  "survey.wizSkip": {
    label: "Skip intro",
    what: "Of the visitors on the slide, the share who pressed Skip intro there. In red from 15%.",
    good: "down",
    stat: "Share",
    per: "per visitor and day",
    formula: {
      num: "Visitors who pressed Skip intro on the slide",
      den: "Visitors on the slide",
      mult: "× 100",
    },
    caveat: "Recorded from 17 Oct 2026. The intro and the consent have no Skip intro.",
    tables: [
      {
        source: "production",
        table: "funnel_event",
        columns: "visitor_id, day, event_type (intro_skip_1 to intro_skip_4)",
        filters: "Period (day). No other filter.",
      },
    ],
    query: { lang: "SQL", text: CARDS },
    related: ["survey.introSkipped", "survey.wizBack"],
  },
  "survey.wizBack": {
    label: "Back",
    what: "Of the visitors on the card, the share who went back from it before reaching question 1: the Back button, the arrow key, a swipe or the browser's Back.",
    good: "down",
    stat: "Share",
    per: "per visitor and day",
    formula: {
      num: "Visitors who went back from the card before reaching question 1 that day",
      den: "Visitors on the card",
      mult: "× 100",
    },
    caveat:
      "Recorded from 17 Oct 2026. Slide 1 and the consent have only the browser's Back; the intro has none. Someone who leaves the questions with the browser's Back passes back through every card in a second or two: those come after question 1 and aren't counted.",
    tables: [
      {
        source: "production",
        table: "funnel_event",
        columns: "visitor_id, day, event_type (intro_back_1 to intro_back_4, consent_back)",
        filters: "Period (day). No other filter.",
      },
    ],
    query: { lang: "SQL", text: CARDS },
    related: ["survey.wizSkip", "survey.wizExit"],
  },
  "survey.wizExit": {
    label: "Exit",
    what: "Of the visitors on the card, the share for whom it was the furthest card that day: they left the survey there. In red from 8%.",
    good: "down",
    stat: "Share",
    per: "per visitor and day",
    formula: {
      num: "Visitors whose furthest card that day was this one",
      den: "Visitors on the card",
      mult: "× 100",
    },
    caveat: "Recorded from 17 Oct 2026. Reaching question 1 is not an exit.",
    tables: [
      {
        source: "production",
        table: "funnel_event",
        columns: "visitor_id, day, event_type",
        filters: "Period (day). No other filter.",
      },
    ],
    query: { lang: "SQL", text: CARDS },
    related: ["survey.introLeft", "survey.wizContinue"],
  },
  "survey.wizEngagement": {
    label: "Engagement on card",
    what: "What people clicked on the card besides going on: the silhouette on the intro, the Trust Zone link on slide 3, Return to site and the terms links on the consent.",
    stat: "Share",
    per: "per PostHog visit to the survey page",
    formula: {
      num: "Visits that clicked it",
      den: "Visits to the survey page",
      mult: "× 100",
    },
    caveat:
      "PostHog's clicks, up to 28 Nov 2026, 18:01: from then the short guide took the intro's place for Survey 2.0's runs (for every run from 11 Dec 2026), with its own Trust Zone link and consent on the same page, and PostHog can't tell its visits from the intro's. A range from then on has none. PostHog sees most visits, not people with a blocker.",
    tables: [
      {
        source: "posthog",
        table: "events",
        columns: "$session_id, event, properties.$el_text, elements_chain",
        filters: "Period (timestamp). No other filter.",
      },
    ],
    query: { lang: "HogQL", text: INTRO_CLICKS },
    related: ["survey.wizard", "survey.introSaw"],
  },
};
