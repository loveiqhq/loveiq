-- AP-Analytics: its readings of crawlers, disputes and redirect visits fixed (AP audit, 12-13 Dec
-- 2026). ap_facts, ap_question_answers and ap_emails are replaced whole, each as production runs
-- it (20261024160000's ap_facts and ap_question_answers, 20261204150000's ap_emails) with only the
-- changes below. Every output column and type stays the same, so this can go before or after the
-- app. Each change was run read-only on production first (30 days: 12 Nov to 11 Dec 2026).
-- Rollback: supabase/rollbacks/20261213003000_ap_crawler_disputes_redirects_down.sql
--
-- ap_facts
--   * A reader's device leaves out the quotes Google's ad crawler made (crawler_q). AdsBot-Google
--     opens report links days later, is quoted as "Desktop", and was the latest quote of 54
--     finishers in those 30 days. Its quotes join the reminder job's in cron_q, so every device
--     reading leaves them out (finishers, payments, checkouts and quotes). 30 days: phones 43.4%
--     to 50.9% of finishers, desktop 49.4% to 41.9% (25 phone readers had read as Desktop).
--   * The prices table (quotes) leaves the crawler's quotes out too, unless a person's report
--     session came after one: a returning reader is shown the quotes already made. They counted
--     people who never saw a price: 30 days, 136 people quoted to 77, 103 at the paywall to 59;
--     checkouts and sales the same.
--   * A disputed payment (a chargeback) is a sale on the day it was paid until the dispute is
--     lost, then a refund in full, as a refund reads. Before, it left every figure. None so far.
--   * The visit log's rows referred by our own redirect domains (infra/lib/config.ts
--     redirectDomains) are not visits: 764 on 4-11 Dec 2026, none followed by a survey step.
--
-- ap_question_answers (the Survey page's answers)
--   * A reader's device as ap_facts reads it, the crawler's quotes left out: 30 days, phones 43.4%
--     to 50.9% of the readers answering, desktop 49.4% to 41.9%.
--
-- ap_emails
--   * "Opened the report" counts a person's report session only, as ap_facts reads one. Google's
--     ad crawler opens report links too: 43 of the 62 gift emails counted as opened in 30 days.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.ap_facts(p_from date, p_to date)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH
  b AS (
    SELECT (p_from::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
           ((p_to + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts,
           -- A visitor's source is recorded from 19 Jul 2026 (the tracker began keeping Google's
           -- click id and the utm tags): before, an untagged start or finisher is not Direct but
           -- unknown (srcKnown false below), unless their tracker holds a tag anyway.
           ('2026-07-19'::timestamp AT TIME ZONE 'Europe/Berlin') AS src_from,
           -- The price lists each quote was dealt (get_price_list_changes): Pricing 2.0's first
           -- production deploy, and Pricing 3.0's re-sync.
           timestamptz '2026-08-03 20:09:45+00' AS p2_from,
           timestamptz '2026-10-06 18:18:28.684862+00' AS p3_from
  ),
  staff AS (SELECT id FROM ap_team_user),
  -- Surveys bought before they were taken (pay to start): claimed by a completed purchase, a
  -- 100% code's EUR 0 one too, as the Pay to start page reads them. A pending checkout is bound
  -- to the survey as well (claim.ts) and its browser took the free survey like anyone: not one.
  pts_subs AS (
    SELECT DISTINCT p.consumed_submission_id AS sid
      FROM prepaid_report_access p
     WHERE p.consumed_submission_id IS NOT NULL AND p.offer IS NOT NULL
       AND p.paid_at IS NOT NULL AND p.status IN ('succeeded', 'refunded')
  ),
  -- The networks the team's own surveys came from (their steps' and drafts' IPs): an unfinished
  -- run from one is the team testing, though it has no user to tell it by (30 scripted runs on
  -- 4-5 Oct 2026). A finished one is counted or not by its user, as every finisher is.
  staff_ips AS (
    SELECT e.client_ip FROM survey_behavior_event e
      JOIN survey_submission s ON s.session_id = e.session_id
     WHERE s.user_id IN (SELECT id FROM staff) AND e.client_ip IS NOT NULL
    UNION
    SELECT d.client_ip FROM survey_partial_save d
      JOIN survey_submission s ON s.session_id = d.session_id
     WHERE s.user_id IN (SELECT id FROM staff) AND d.client_ip IS NOT NULL
  ),
  -- Quotes Google's ad crawler made (AdsBot-Google opens report links days later, as "Desktop"),
  -- by the request that records its report session (well within a minute of it).
  crawler_q AS (
    SELECT q.id
      FROM report_price_quote q
      JOIN report_session rs ON rs.personal_report_id = q.personal_report_id
     WHERE coalesce(rs.user_agent, '') ~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)'
       AND q.created_date_time BETWEEN rs.started_at - interval '1 minute' AND rs.started_at + interval '1 minute'
  ),
  -- Quotes a reminder job made for a reader who hadn't opened the report: it has no browser, so
  -- the pricing code wrote "Desktop". One plan alone (a page quotes every plan at once), over an
  -- hour after the survey. Their device says nothing about the reader.
  cron_q AS (
    SELECT q.id
      FROM report_price_quote q
      JOIN survey_submission s ON s.id = q.survey_submission_id
     WHERE q.device_type = 'Desktop'
       AND q.created_date_time > s.created_date_time + interval '1 hour'
       -- A quote someone used (the paywall seen, a checkout opened) was a person's.
       AND q.paywall_reached_at IS NULL AND q.checkout_started_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM report_price_quote o
                        WHERE o.survey_submission_id = q.survey_submission_id AND o.id <> q.id
                          AND o.created_date_time BETWEEN q.created_date_time - interval '5 minutes'
                                                      AND q.created_date_time + interval '5 minutes')
    -- And the crawler's (below): neither says anything about the reader's device.
    UNION
    SELECT id FROM crawler_q
  ),
  visits AS (
    SELECT f.day, COALESCE(f.landing_variant, 'unknown') AS arm, f.utm_source AS src, count(*) AS n
      FROM funnel_event f
     WHERE f.event_type = 'unique_visitor' AND f.day >= p_from AND f.day <= p_to
       -- Not one referred by our own redirect domains (infra/lib/config.ts): no person's visit (764
       -- rows 4-11 Dec 2026, none with a step after it).
       AND coalesce(f.referrer_host, '') NOT IN ('loveiq.org', 'loveiq.de', 'www.loveiq.de', 'myloveiq.org', 'www.myloveiq.org',
                                                 'tryloveiq.com', 'www.tryloveiq.com', 'loveiqreport.com', 'www.loveiqreport.com')
     GROUP BY 1, 2, 3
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
  -- A session the steps flag as a tablet (is_tablet, 20261014120100) is a Tablet: only these
  -- readers say so; device_type stays the price quote's class everywhere else.
  ev AS (
    SELECT e.session_id, min(e.created_at) AS first_at,
           (bool_or(e.answered IS TRUE) OR bool_or(e.direction = 'complete')) AS answered,
           CASE WHEN bool_or(e.is_tablet) AND p_from >= DATE '2026-10-17' THEN 'Tablet'
                ELSE (array_agg(e.device_type ORDER BY e.created_at DESC, e.id DESC)
                        FILTER (WHERE e.device_type IS NOT NULL))[1] END AS device,
           -- A step on the email question (00000): the run reached it (the email test, #7).
           bool_or(e.q_id = '00000') AS email_step,
           bool_or(e.client_ip IN (SELECT client_ip FROM staff_ips)) AS staff_ip
      FROM survey_behavior_event e
     WHERE e.session_id IN (SELECT session_id FROM cand)
     GROUP BY e.session_id
  ),
  dr AS (
    SELECT d.session_id, min(d.started_at) AS started_at, max(d.current_index) AS idx,
           (array_agg(d.utm_tracker ORDER BY d.saved_at DESC NULLS LAST)
              FILTER (WHERE d.utm_tracker IS NOT NULL))[1] AS tracker,
           -- A draft holding an email answer reached the email question too.
           bool_or(jsonb_typeof(d.answers) = 'object' AND d.answers ? '00000') AS email_draft,
           bool_or(d.client_ip IN (SELECT client_ip FROM staff_ips)) AS staff_ip
      FROM survey_partial_save d
     WHERE d.session_id IN (SELECT session_id FROM cand)
     GROUP BY d.session_id
  ),
  sb AS (
    SELECT DISTINCT ON (s.session_id) s.id, s.session_id, s.user_id, s.status, s.start_date_time, s.utm_tracker
      FROM survey_submission s
     WHERE s.session_id IN (SELECT session_id FROM cand)
     ORDER BY s.session_id, (s.status = 'completed') DESC, s.id
  ),
  starts AS (
    SELECT (LEAST(ev.first_at, dr.started_at, sb.start_date_time) AT TIME ZONE 'Europe/Berlin')::date AS day,
           LEAST(ev.first_at, dr.started_at, sb.start_date_time) AS started_at,
           COALESCE(sb.status = 'completed', false) AS finished,
           (dr.session_id IS NOT NULL OR sb.session_id IS NOT NULL) AS known,
           COALESCE(sb.utm_tracker, dr.tracker) AS tracker,
           ev.device,
           (COALESCE(ev.email_step, false) OR COALESCE(dr.email_draft, false)
              OR COALESCE(sb.status = 'completed', false)) AS email_reached,
           -- A buyer's run (pay to start), by its finished survey's claim; an unfinished
           -- buyer's run has nothing to tie it to the purchase and counts as the free survey's.
           COALESCE(sb.status = 'completed' AND sb.id IN (SELECT sid FROM pts_subs), false) AS pts
      FROM cand c
      LEFT JOIN ev ON ev.session_id = c.session_id
      LEFT JOIN dr ON dr.session_id = c.session_id
      LEFT JOIN sb ON sb.session_id = c.session_id
     WHERE (COALESCE(ev.answered, false) OR COALESCE(dr.idx, 0) >= 1 OR sb.status = 'completed')
       AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = sb.user_id)
       AND (sb.status = 'completed' OR NOT (COALESCE(ev.staff_ip, false) OR COALESCE(dr.staff_ip, false)))
  ),
  start_rows AS (
    SELECT st.day, st.finished, st.known, st.device, st.email_reached, t.j, st.pts,
           (st.started_at >= b.src_from OR (coalesce(t.j->>'utm_source', '') <> '' OR coalesce(t.j->>'utm_medium', '') <> ''
                 OR coalesce(t.j->>'gclid', '') <> '' OR coalesce(t.j->>'gbraid', '') <> '' OR coalesce(t.j->>'wbraid', '') <> ''
                 OR coalesce(t.j->>'fbclid', '') <> '' OR coalesce(t.j->>'referrer_host', '') <> '')) AS src_known
      FROM starts st, b,
           LATERAL (SELECT CASE WHEN st.tracker IS NOT NULL AND pg_input_is_valid(st.tracker, 'jsonb')
                                 AND jsonb_typeof(st.tracker::jsonb) = 'object'
                            THEN st.tracker::jsonb END AS j) t
     WHERE st.started_at >= b.since_ts AND st.started_at < b.until_ts
  ),
  subs AS (
    SELECT s.id, s.user_id, s.created_date_time, s.start_date_time, s.duration_ms, s.posthog_session_id AS ph,
           CASE WHEN s.utm_tracker IS NOT NULL AND pg_input_is_valid(s.utm_tracker, 'jsonb')
                     AND jsonb_typeof(s.utm_tracker::jsonb) = 'object'
                THEN s.utm_tracker::jsonb END AS j,
           (s.created_date_time >= b.src_from) AS after_src,
           -- Bought before it was taken (pay to start): the Funnel filter's "Free survey" leaves
           -- the survey and all its money out.
           (s.id IN (SELECT sid FROM pts_subs)) AS pts
      FROM survey_submission s, b
     WHERE s.status = 'completed'
       AND s.created_date_time >= b.since_ts AND s.created_date_time < b.until_ts
       AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
  ),
  rep AS (
    SELECT pr.id AS report_id, pr.survey_submission_id AS sid
      FROM personal_report pr
     WHERE pr.survey_submission_id IN (SELECT id FROM subs)
  ),
  -- Report sessions a reader starts within 30 minutes of the latest END of the ones before
  -- (a session's start when no plausible end was recorded) are one visit: a reload, a long
  -- read, a second tab or a quick reopen is not a return.
  sess0 AS (
    SELECT r.sid, rs.started_at, rs.ended_at,
           lag(rs.started_at) OVER w AS prev_start,
           max(CASE WHEN rs.ended_at > rs.started_at AND rs.ended_at - rs.started_at < interval '4 hours'
                    THEN rs.ended_at ELSE rs.started_at END)
             OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_end,
           -- The reader's first session: a later visit is a return (one window, not a re-scan
           -- of every session for each one).
           min(rs.started_at) OVER (PARTITION BY r.sid) AS first_start
      FROM report_session rs
      JOIN rep r ON r.report_id = rs.personal_report_id
     WHERE NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = rs.user_id)
       AND coalesce(rs.user_agent, '') !~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)'
    WINDOW w AS (PARTITION BY r.sid ORDER BY rs.started_at)
  ),
  sess AS (
    SELECT s.sid, s.started_at, s.ended_at, s.first_start,
           (s.prev_start IS NULL OR s.started_at - s.prev_end >= interval '30 minutes') AS new_visit
      FROM sess0 s
  ),
  reading AS (
    SELECT s.sid,
           min(s.started_at) AS opened_at,
           count(*) FILTER (WHERE s.new_visit) AS visits,
           min(s.started_at) FILTER (WHERE s.new_visit AND s.started_at > s.first_start) AS returned_at,
           -- A session counts up to 30 minutes: longer is mostly a tab left open (14 Oct 2026).
           -- One of 4 hours or more has no plausible end and counts nothing, as the core KPIs
           -- read it (counting its 30 minutes lifted the average from 7:22 to 9:01, 14 Oct).
           coalesce(sum(least(extract(epoch FROM s.ended_at - s.started_at), 1800) * 1000)
                      FILTER (WHERE s.ended_at > s.started_at AND s.ended_at - s.started_at < interval '4 hours'), 0)::bigint AS read_ms,
           count(*) FILTER (WHERE s.ended_at > s.started_at AND s.ended_at - s.started_at < interval '4 hours') AS closed,
           -- Each session as [start (epoch s), its counted ms, end recorded 1/0, began a visit 1/0],
           -- so an earlier period can be read as it stood at the same age (ageMatched).
           json_agg(json_build_array(
             floor(extract(epoch FROM s.started_at))::bigint,
             CASE WHEN s.ended_at > s.started_at AND s.ended_at - s.started_at < interval '4 hours'
                  THEN (least(extract(epoch FROM s.ended_at - s.started_at), 1800) * 1000)::bigint
                  ELSE 0 END,
             CASE WHEN s.ended_at > s.started_at AND s.ended_at - s.started_at < interval '4 hours'
                  THEN 1 ELSE 0 END,
             CASE WHEN s.new_visit THEN 1 ELSE 0 END
           ) ORDER BY s.started_at) AS sessions
      FROM sess s
     GROUP BY s.sid
  ),
  q AS (
    SELECT q.survey_submission_id AS sid,
           min(q.paywall_reached_at) AS paywall_at,
           min(q.checkout_started_at) AS checkout_at,
           (array_agg(q.device_type ORDER BY q.created_date_time DESC)
              FILTER (WHERE q.device_type IS NOT NULL AND q.id NOT IN (SELECT id FROM cron_q)))[1] AS device,
           (array_agg(q.country_tier ORDER BY q.created_date_time DESC) FILTER (WHERE q.country_tier IS NOT NULL))[1] AS tier,
           -- The arm the reader was dealt: their FIRST quote's (as the experiment readouts take
           -- it), before any re-sync moved it; a later quote can be on a newer test's list.
           (array_agg(coalesce(h0.arm, q.experiment_group) ORDER BY q.created_date_time, q.id)
              FILTER (WHERE coalesce(h0.arm, q.experiment_group) IS NOT NULL))[1] AS price_arm,
           -- When that first quote was made: a reader first quoted after a pricing test ended
           -- was priced by whatever came next, as the readouts leave them out.
           min(q.created_date_time) AS quoted_at
      FROM report_price_quote q
      LEFT JOIN LATERAL (SELECT h.old_experiment_group AS arm FROM report_price_quote_arm_history h
                          WHERE h.quote_id = q.id ORDER BY h.changed_at, h.id LIMIT 1) h0 ON true
     WHERE q.survey_submission_id IN (SELECT id FROM subs)
     GROUP BY 1
  ),
  -- The device the survey itself recorded (survey steps, from 12 Oct 2026), for readers with no
  -- price quote yet: a quote is made only when the report is opened.
  step_device AS (
    -- A tablet if any step said so, as the starts, payments and quotes read it.
    SELECT DISTINCT ON (s.id) s.id AS sid, e.device_type AS device,
           EXISTS (SELECT 1 FROM survey_behavior_event t WHERE t.session_id = s.session_id AND t.is_tablet) AS tablet
      FROM survey_submission s
      JOIN survey_behavior_event e ON e.session_id = s.session_id
     WHERE s.id IN (SELECT id FROM subs) AND e.device_type IS NOT NULL
     ORDER BY s.id, e.created_at DESC
  ),
  clicked AS (
    SELECT a.survey_submission_id AS sid, min(a.event_time) AS at
      FROM analytics_event a
     WHERE a.event_type = 'paywall_initiated' AND a.survey_submission_id IN (SELECT id FROM subs)
       AND coalesce(a.metadata->>'source', '') <> 'offer_link'
     GROUP BY 1
  ),
  -- A disputed payment (a chargeback) is a sale until its dispute is lost, then a refund in full,
  -- everywhere below: the webhook leaves 'disputed' on an open dispute and a lost one alike (a won
  -- one is 'succeeded' again), and keeps the closing event with its outcome.
  lost AS (
    SELECT w.payment_id AS id FROM payment_webhook_event w
     WHERE w.event_type = 'charge.dispute.closed' AND w.payment_id IS NOT NULL
       AND coalesce(w.event_data->>'status', '') <> 'won'
  ),
  paid AS (
    SELECT pr.survey_submission_id AS sid,
           min(coalesce(p.payment_date_time, p.created_date_time)) FILTER (WHERE p.amount > 0) AS paid_at,
           count(*) FILTER (WHERE p.amount > 0) AS sales,
           coalesce(sum(p.amount) FILTER (WHERE p.amount > 0), 0) AS revenue,
           bool_or(coalesce(p.amount, 0) = 0) AS gifted,
           (array_agg(p.metadata->>'plan' ORDER BY coalesce(p.payment_date_time, p.created_date_time)) FILTER (WHERE p.amount > 0))[1] AS plan,
           -- A full unlock: Full, Full All or Core (the top three in full), first or as an upgrade
           -- from Essentials (the plan above is the first).
           coalesce(bool_or(p.metadata->>'plan' IN ('full_report', 'all_reports', 'core')) FILTER (WHERE p.amount > 0), false) AS full_paid,
           -- The full unlocks among them, for an average full-unlock price per segment.
           count(*) FILTER (WHERE p.amount > 0 AND p.metadata->>'plan' IN ('full_report', 'all_reports', 'core')) AS full_sales,
           coalesce(sum(p.amount) FILTER (WHERE p.amount > 0 AND p.metadata->>'plan' IN ('full_report', 'all_reports', 'core')), 0) AS full_revenue,
           -- Each sale as [time (epoch s), amount, plan], so an earlier period can be read as it
           -- stood at the same age, a later upgrade left out (ageMatched).
           json_agg(json_build_array(floor(extract(epoch FROM coalesce(p.payment_date_time, p.created_date_time)))::bigint, p.amount, p.metadata->>'plan')
                    ORDER BY coalesce(p.payment_date_time, p.created_date_time), p.id) FILTER (WHERE p.amount > 0) AS pays
      FROM payment p
      JOIN personal_report pr ON pr.id = p.personal_report_id
     WHERE (p.status = 'succeeded' OR (p.status = 'disputed' AND p.id NOT IN (SELECT id FROM lost)))
       AND coalesce(p.is_test, false) = false
       AND pr.survey_submission_id IN (SELECT id FROM subs)
     GROUP BY 1
  ),
  -- Shares, votes and invites with the first one's time, so a comparison with an earlier
  -- period can count them at the same age.
  shared AS (
    SELECT r.sid, min(x.created_at) AS at
      FROM report_share x JOIN rep r ON r.report_id = x.personal_report_id
     GROUP BY 1
  ),
  votes AS (
    SELECT f.survey_submission_id AS sid, count(*) AS n, min(f.created_at) AS at
      FROM report_section_feedback f
     WHERE f.survey_submission_id IN (SELECT id FROM subs)
     GROUP BY 1
  ),
  invited AS (
    SELECT s.id AS sid, min(i.created_at) AS at
      FROM subs s
      JOIN app_user u ON u.id = s.user_id
      JOIN invite_event i ON lower(i.referrer_email) = lower(u.email) AND i.created_at >= s.created_date_time
     GROUP BY 1
  ),
  wizard AS (
    SELECT a.survey_submission_id AS sid,
           max(CASE WHEN (a.metadata->>'to_slide') ~ '^[0-5]$' THEN (a.metadata->>'to_slide')::int END)
             FILTER (WHERE a.metadata->>'direction' = 'next') AS slide
      FROM analytics_event a
     WHERE a.event_type = 'wizard_slide_advanced' AND a.survey_submission_id IN (SELECT id FROM subs)
     GROUP BY 1
  ),
  -- Each survey's own country, gender and relationship answers (15001, 15010, 15004); the
  -- profile keeps only a person's latest, so it stands in only where a survey recorded none.
  own_who AS (
    SELECT a.survey_submission_id AS sid,
           max(CASE WHEN sq.frontend_qid = '15001' THEN coalesce(ao.option_text, a.answer_text) END) AS country,
           max(CASE WHEN sq.frontend_qid = '15010' THEN ao.option_text END) AS gender,
           max(CASE WHEN sq.frontend_qid = '15004' THEN ao.option_text END) AS relationship
      FROM survey_submission_answer a
      JOIN survey_question sq ON sq.id = a.survey_question_id AND sq.frontend_qid IN ('15001', '15010', '15004')
      LEFT JOIN answer_option ao ON ao.id = a.answer_option_id
     WHERE a.survey_submission_id IN (SELECT id FROM subs)
     GROUP BY 1
  ),
  who AS (
    SELECT s.id AS sid, coalesce(o.country, up.location_primary) AS country,
           coalesce(o.gender, up.gender) AS gender,
           coalesce(o.relationship, up.relationship_status) AS relationship
      FROM subs s
      LEFT JOIN own_who o ON o.sid = s.id
      LEFT JOIN app_user u ON u.id = s.user_id
      LEFT JOIN user_profile up ON up.id = u.user_profile_id
  ),
  age AS (
    SELECT DISTINCT ON (a.survey_submission_id) a.survey_submission_id AS sid, ao.option_text AS age
      FROM survey_submission_answer a
      JOIN survey_question sq ON sq.id = a.survey_question_id AND sq.frontend_qid = '15003'
      JOIN answer_option ao ON ao.id = a.answer_option_id
     WHERE a.survey_submission_id IN (SELECT id FROM subs)
     ORDER BY a.survey_submission_id, a.id DESC
  ),
  -- The report's archetype, as the pricing readers take it (20260727002336).
  arch AS (
    SELECT DISTINCT ON (sr.survey_submission_id) sr.survey_submission_id AS sid,
           coalesce(sr.v5_primary_archetype, sr.primary_archetype) AS archetype
      FROM scoring_result sr
     WHERE sr.survey_submission_id IN (SELECT id FROM subs)
     ORDER BY sr.survey_submission_id, sr.id DESC
  ),
  -- Each finisher's history, all time: their first finished survey and how many they finished,
  -- and every sale on any of their reports (amount over 0, not a test; a full refund moves a
  -- payment to 'refunded', which is kept here only to count it). For new users, assessments per
  -- user, lifetime value and the cohorts. Staff never reach subs, so never these.
  people AS (
    SELECT s.user_id AS uid, min(s.created_date_time) AS first_at, count(*) AS subs_n
      FROM survey_submission s
     WHERE s.status = 'completed' AND s.user_id IN (SELECT user_id FROM subs)
     GROUP BY 1
  ),
  -- pts: the sale's survey was bought before it was taken, so "Free survey" can leave it out.
  people_pays AS (
    SELECT s.user_id AS uid,
           json_agg(json_build_object(
             'at', coalesce(p.payment_date_time, p.created_date_time), 'amount', p.amount, 'plan', p.metadata->>'plan',
             'refunded', (p.status = 'refunded' OR coalesce(p.refund_amount, 0) > 0 OR p.id IN (SELECT id FROM lost)),
             'pts', s.id IN (SELECT sid FROM pts_subs))
             ORDER BY coalesce(p.payment_date_time, p.created_date_time), p.id) AS pays
      FROM payment p
      JOIN personal_report pr ON pr.id = p.personal_report_id
      JOIN survey_submission s ON s.id = pr.survey_submission_id
     WHERE p.status IN ('succeeded', 'refunded', 'disputed') AND coalesce(p.is_test, false) = false AND p.amount > 0
       AND s.user_id IN (SELECT user_id FROM subs)
     GROUP BY 1
  ),
  sub_rows AS (
    SELECT s.id, s.created_date_time, s.start_date_time, s.duration_ms, s.j, s.ph, s.pts,
           (s.after_src OR (coalesce(s.j->>'utm_source', '') <> '' OR coalesce(s.j->>'utm_medium', '') <> ''
                 OR coalesce(s.j->>'gclid', '') <> '' OR coalesce(s.j->>'gbraid', '') <> '' OR coalesce(s.j->>'wbraid', '') <> ''
                 OR coalesce(s.j->>'fbclid', '') <> '' OR coalesce(s.j->>'referrer_host', '') <> '')) AS src_known,
           (s.created_date_time AT TIME ZONE 'Europe/Berlin')::date AS day,
           -- Opened: the report's first session or, where none was recorded (before 18 Sep 2026
           -- only with cookie consent), the first sign it was open: the paywall seen, a paywall
           -- click, a checkout or a payment. Never later than those, so no step after "opened"
           -- outnumbers it. A price quote is no such sign: one is made at submission.
           coalesce(r.opened_at, least(q.paywall_at, c.at, q.checkout_at, p.paid_at)) AS opened_at,
           r.visits, r.returned_at, r.read_ms, r.closed, r.sessions,
           q.paywall_at, c.at AS clicked_at, q.checkout_at,
           CASE WHEN sd.tablet AND p_from >= DATE '2026-10-17' THEN 'Tablet' ELSE coalesce(q.device, sd.device) END AS device, q.tier, q.price_arm, q.quoted_at,
           p.paid_at, p.sales, p.revenue, p.gifted, p.plan, p.full_paid, p.full_sales, p.full_revenue, p.pays,
           (sh.sid IS NOT NULL) AS shared, sh.at AS shared_at, coalesce(v.n, 0) AS votes, v.at AS voted_at,
           (iv.sid IS NOT NULL) AS invited, iv.at AS invited_at,
           w.slide AS wizard_slide,
           who.country, who.gender, who.relationship, age.age,
           s.user_id AS uid, pe.first_at AS user_first_at, pe.subs_n AS user_subs, pp.pays AS user_pays,
           ar.archetype
      FROM subs s
      LEFT JOIN reading r ON r.sid = s.id
      LEFT JOIN q ON q.sid = s.id
      LEFT JOIN step_device sd ON sd.sid = s.id
      LEFT JOIN clicked c ON c.sid = s.id
      LEFT JOIN paid p ON p.sid = s.id
      LEFT JOIN shared sh ON sh.sid = s.id
      LEFT JOIN votes v ON v.sid = s.id
      LEFT JOIN invited iv ON iv.sid = s.id
      LEFT JOIN wizard w ON w.sid = s.id
      LEFT JOIN who ON who.sid = s.id
      LEFT JOIN age ON age.sid = s.id
      LEFT JOIN people pe ON pe.uid = s.user_id
      LEFT JOIN people_pays pp ON pp.uid = s.user_id
      LEFT JOIN arch ar ON ar.sid = s.id
  ),
  money AS (
    SELECT (coalesce(p.payment_date_time, p.created_date_time) AT TIME ZONE 'Europe/Berlin')::date AS day, p.amount, s.id AS sid,
           (s.created_date_time >= b.src_from) AS after_src,
           p.metadata->>'plan' AS plan, s.posthog_session_id AS ph, s.user_id AS uid,
           -- The payment types: pay to start's own purchase carries its journey; a full unlock
           -- bought after a paid EUR 1.99 Core Archetype is its upgrade. pts: the finisher's
           -- survey was bought first, for the Funnel filter.
           p.metadata->>'journey' AS journey,
           (p.metadata->>'plan' IN ('full_report', 'all_reports', 'core') AND EXISTS (
             SELECT 1 FROM payment e
              WHERE e.personal_report_id = p.personal_report_id AND e.metadata->>'plan' = 'initial'
                AND e.amount > 0 AND e.status IN ('succeeded', 'refunded', 'disputed')
                AND coalesce(e.is_test, false) = false AND coalesce(e.payment_date_time, e.created_date_time) < coalesce(p.payment_date_time, coalesce(p.payment_date_time, p.created_date_time)))) AS upgrade,
           (s.id IN (SELECT sid FROM pts_subs)) AS pts,
           -- The price arm the checkout was made under (stamped on the payment; a quote's own arm
           -- can be re-synced later, a payment's never is).
           p.metadata->>'experimentGroup' AS price_arm,
           -- How they paid: Stripe Link or the card's brand, as Stripe reported it.
           CASE WHEN p.payment_method_type = 'card' THEN coalesce(p.card_brand, 'card')
                ELSE p.payment_method_type END AS method,
           CASE WHEN s.utm_tracker IS NOT NULL AND pg_input_is_valid(s.utm_tracker, 'jsonb')
                     AND jsonb_typeof(s.utm_tracker::jsonb) = 'object'
                THEN s.utm_tracker::jsonb END AS j,
           CASE WHEN p_from >= DATE '2026-10-17' AND EXISTS (SELECT 1 FROM survey_behavior_event e WHERE e.session_id = s.session_id AND e.is_tablet) THEN 'Tablet'
                ELSE coalesce((SELECT q2.device_type FROM report_price_quote q2
                                WHERE q2.survey_submission_id = s.id AND q2.device_type IS NOT NULL
                                  AND q2.id NOT IN (SELECT id FROM cron_q)
                                ORDER BY q2.created_date_time DESC LIMIT 1),
                              (SELECT e.device_type FROM survey_behavior_event e
                                WHERE e.session_id = s.session_id AND e.device_type IS NOT NULL
                                ORDER BY e.created_at DESC LIMIT 1)) END AS device,
           (SELECT q2.country_tier FROM report_price_quote q2 WHERE q2.survey_submission_id = s.id AND q2.country_tier IS NOT NULL ORDER BY q2.created_date_time DESC LIMIT 1) AS tier
      FROM payment p
      JOIN personal_report pr ON pr.id = p.personal_report_id
      JOIN survey_submission s ON s.id = pr.survey_submission_id, b
     WHERE (p.status = 'succeeded' OR (p.status = 'disputed' AND p.id NOT IN (SELECT id FROM lost)))
       AND coalesce(p.is_test, false) = false
       AND coalesce(p.payment_date_time, p.created_date_time) >= b.since_ts AND coalesce(p.payment_date_time, p.created_date_time) < b.until_ts
       AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
  ),
  -- The range's sales that were refunded, in full ('refunded', gone from money above) or in
  -- part (still 'succeeded' with a refund_amount), whenever the refund came.
  refunds AS (
    SELECT (coalesce(p.payment_date_time, p.created_date_time) AT TIME ZONE 'Europe/Berlin')::date AS day, s.id AS sid,
           p.metadata->>'plan' AS plan, p.amount, coalesce(p.refund_amount, p.amount) AS refund_amount, (p.status <> 'succeeded') AS full_refund,
           p.metadata->>'journey' AS journey, (p.metadata->>'plan' IN ('full_report', 'all_reports', 'core') AND EXISTS (
             SELECT 1 FROM payment e
              WHERE e.personal_report_id = p.personal_report_id AND e.metadata->>'plan' = 'initial'
                AND e.amount > 0 AND e.status IN ('succeeded', 'refunded', 'disputed')
                AND coalesce(e.is_test, false) = false AND coalesce(e.payment_date_time, e.created_date_time) < coalesce(p.payment_date_time, coalesce(p.payment_date_time, p.created_date_time)))) AS upgrade,
           (s.id IN (SELECT sid FROM pts_subs)) AS pts
      FROM payment p
      JOIN personal_report pr ON pr.id = p.personal_report_id
      JOIN survey_submission s ON s.id = pr.survey_submission_id, b
     WHERE (p.status = 'refunded' OR (p.status = 'succeeded' AND coalesce(p.refund_amount, 0) > 0)
            OR (p.status = 'disputed' AND p.id IN (SELECT id FROM lost)))
       AND coalesce(p.is_test, false) = false AND p.amount > 0
       AND coalesce(p.payment_date_time, p.created_date_time) >= b.since_ts AND coalesce(p.payment_date_time, p.created_date_time) < b.until_ts
       AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
  ),
  -- Every paid checkout opened in the range (a Stripe Checkout session, written when it was paid,
  -- failed or expired): a) reached the payment page; b) attempted, i.e. paid, or a payment method
  -- or a failure is recorded; c) paid. Free (EUR 0) unlocks are left out. Opened = created.
  -- The report's checkouts only: pay to start's own purchase was a checkout on its page before
  -- the survey, written here only once paid and claimed (its unpaid ones never are), so it is
  -- left out; the Pay to start page counts those with their unpaid ones.
  checkouts AS (
    SELECT (o.opened AT TIME ZONE 'Europe/Berlin')::date AS day, p.status, s.id AS sid, s.posthog_session_id AS ph,
           (s.created_date_time >= b.src_from) AS after_src,
           (p.status = 'succeeded' OR p.payment_method_type IS NOT NULL OR p.failure_code IS NOT NULL) AS attempted,
           p.metadata->>'plan' AS plan, p.metadata->>'experimentGroup' AS price_arm,
           (s.id IN (SELECT sid FROM pts_subs)) AS pts,
           CASE WHEN s.utm_tracker IS NOT NULL AND pg_input_is_valid(s.utm_tracker, 'jsonb')
                     AND jsonb_typeof(s.utm_tracker::jsonb) = 'object'
                THEN s.utm_tracker::jsonb END AS j,
           CASE WHEN p_from >= DATE '2026-10-17' AND EXISTS (SELECT 1 FROM survey_behavior_event e WHERE e.session_id = s.session_id AND e.is_tablet) THEN 'Tablet'
                ELSE coalesce((SELECT q2.device_type FROM report_price_quote q2
                                WHERE q2.survey_submission_id = s.id AND q2.device_type IS NOT NULL
                                  AND q2.id NOT IN (SELECT id FROM cron_q)
                                ORDER BY q2.created_date_time DESC LIMIT 1),
                              (SELECT e.device_type FROM survey_behavior_event e
                                WHERE e.session_id = s.session_id AND e.device_type IS NOT NULL
                                ORDER BY e.created_at DESC LIMIT 1)) END AS device,
           (SELECT q2.country_tier FROM report_price_quote q2 WHERE q2.survey_submission_id = s.id AND q2.country_tier IS NOT NULL ORDER BY q2.created_date_time DESC LIMIT 1) AS tier
      FROM payment p
      JOIN personal_report pr ON pr.id = p.personal_report_id
      JOIN survey_submission s ON s.id = pr.survey_submission_id
      CROSS JOIN LATERAL (SELECT CASE WHEN p.status = 'canceled' THEN p.created_date_time - interval '24 hours'
                                      ELSE p.created_date_time END AS opened) o, b
     WHERE coalesce(p.is_test, false) = false AND p.amount > 0
       AND coalesce(p.metadata->>'journey', '') <> 'pay_to_start'
       AND o.opened >= b.since_ts AND o.opened < b.until_ts
       AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
  ),
  lists AS (SELECT * FROM get_price_list_changes()),
  quotes AS (
    SELECT q.id, q.survey_submission_id AS sid, q.plan, coalesce(h0.arm, q.experiment_group) AS price_arm,
           CASE WHEN q.created_date_time < b.p2_from
                -- Before Pricing 2.0 a quote's personal price is kept only where it was paid: a free
                -- unlock or a test purchase also stamps purchased_at, so a real sale is looked for.
                THEN CASE WHEN EXISTS (SELECT 1 FROM payment p WHERE p.pricing_quote_id = q.id AND p.status = 'succeeded'
                                          AND coalesce(p.is_test, false) = false AND p.amount > 0)
                          THEN coalesce(q.initial_price, q.current_price) END
                ELSE (SELECT l.starting_price FROM lists l
                       WHERE l.arm = coalesce(h0.arm, q.experiment_group) AND l.plan = q.plan
                         AND l.changed_at <= q.created_date_time
                       ORDER BY l.changed_at DESC LIMIT 1) END AS price,
           (s.created_date_time >= b.src_from) AS after_src,
           q.checkout_started_at, q.paywall_reached_at,
           (s.id IN (SELECT sid FROM pts_subs)) AS pts,
           CASE WHEN p_from >= DATE '2026-10-17' AND EXISTS (SELECT 1 FROM survey_behavior_event e WHERE e.session_id = s.session_id AND e.is_tablet) THEN 'Tablet'
                -- A reminder job's quote takes the reader's device from their own quotes or steps.
                WHEN q.id IN (SELECT id FROM cron_q)
                THEN coalesce((SELECT q2.device_type FROM report_price_quote q2
                                WHERE q2.survey_submission_id = q.survey_submission_id AND q2.device_type IS NOT NULL
                                  AND q2.id NOT IN (SELECT id FROM cron_q)
                                ORDER BY q2.created_date_time DESC LIMIT 1),
                              (SELECT e.device_type FROM survey_behavior_event e
                                WHERE e.session_id = s.session_id AND e.device_type IS NOT NULL
                                ORDER BY e.created_at DESC LIMIT 1))
                ELSE q.device_type END AS device,
           q.country_tier AS tier,
           CASE WHEN s.utm_tracker IS NOT NULL AND pg_input_is_valid(s.utm_tracker, 'jsonb')
                     AND jsonb_typeof(s.utm_tracker::jsonb) = 'object'
                THEN s.utm_tracker::jsonb END AS j
      FROM report_price_quote q
      JOIN survey_submission s ON s.id = q.survey_submission_id
      LEFT JOIN LATERAL (SELECT h.old_experiment_group AS arm FROM report_price_quote_arm_history h
                          WHERE h.quote_id = q.id ORDER BY h.changed_at, h.id LIMIT 1) h0 ON true, b
     WHERE q.created_date_time >= b.since_ts AND q.created_date_time < b.until_ts
       AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
       AND NOT (q.plan = 'essentials' AND q.created_date_time >= b.p2_from)
       AND NOT (q.plan = 'core' AND q.created_date_time >= b.p3_from)
       -- Nor one the crawler made, unless a person's report session came after it: a reader who
       -- comes back is shown the quotes already made. Else no one saw its price or its paywall.
       AND NOT (q.id IN (SELECT id FROM crawler_q)
                AND NOT EXISTS (SELECT 1 FROM report_session h
                                 WHERE h.personal_report_id = q.personal_report_id AND h.started_at > q.created_date_time
                                   AND coalesce(h.user_agent, '') !~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)'))
  ),
  -- The cards before question 1, in order; the intro's and the consent's, and the Back and
  -- Skip steps, exist from 20261014120200. Per visitor and day, the furthest card reached is
  -- where they left, unless it is question 1.
  intro_cards (step, card) AS (
    VALUES ('intro_view', 1), ('intro_slide_1', 2), ('intro_slide_2', 3), ('intro_slide_3', 4),
           ('intro_slide_4', 5), ('consent_view', 6), ('survey_engine_mount', 7)
  ),
  intro_last AS (
    SELECT f.visitor_id, f.day, max(c.card) AS card
      FROM funnel_event f
      JOIN intro_cards c ON c.step = f.event_type
     WHERE f.day >= p_from AND f.day <= p_to
     GROUP BY 1, 2
  ),
  -- Per step and day: visitors, each one's time to the next card, those who went on to it (any
  -- time that day), those who skipped from slides 1 to 3 straight to question 1, and those who
  -- left there. Back and Skip are steps of their own, counted in n. The primary key
  -- (visitor_id, day, event_type) keeps every join to one row at most, so count(*) is still one
  -- per visitor.
  intro AS (
    SELECT f.day, f.event_type AS step,
           -- A Back after reaching question 1 that day is the browser's Back leaving the questions
           -- through the intro's pages (all five within seconds), not a card read again: a Back
           -- counts only before question 1.
           count(*) FILTER (WHERE qb.visitor_id IS NULL OR qb.first_seen > f.first_seen) AS n,
           coalesce(array_agg(round(extract(epoch FROM coalesce(nx.first_seen, q4.first_seen) - f.first_seen) * 1000)::bigint)
                      FILTER (WHERE coalesce(nx.first_seen, q4.first_seen) > f.first_seen AND s4.visitor_id IS NULL), '{}') AS ms,
           count(*) FILTER (WHERE nx.visitor_id IS NULL AND q1.visitor_id IS NOT NULL) AS skipped,
           -- Skip Intro on slide 4 also lands on the consent: that is a skip, not going on.
           count(coalesce(nx.visitor_id, q4.visitor_id)) FILTER (WHERE s4.visitor_id IS NULL) AS went_on,
           count(*) FILTER (WHERE l.card = c.card) AS exited,
           -- Consent viewers who saw no intro that day: the landing card's starters come straight
           -- to the consent, so the consent's reach is read over those who came through the intro.
           count(*) FILTER (WHERE f.event_type = 'consent_view' AND iv.visitor_id IS NULL) AS direct
      FROM funnel_event f
      LEFT JOIN intro_cards c ON c.step = f.event_type
      LEFT JOIN funnel_event nx
        ON nx.visitor_id = f.visitor_id AND nx.day = f.day
       AND nx.event_type = CASE f.event_type
                             WHEN 'intro_view' THEN 'intro_slide_1'
                             WHEN 'intro_slide_1' THEN 'intro_slide_2'
                             WHEN 'intro_slide_2' THEN 'intro_slide_3'
                             WHEN 'intro_slide_3' THEN 'intro_slide_4'
                             WHEN 'intro_slide_4' THEN 'consent_view'
                             WHEN 'consent_view' THEN 'survey_engine_mount'
                           END
      -- Slide 4 went on to question 1 where the consent left no row (before it recorded one).
      LEFT JOIN funnel_event q4
        ON f.event_type = 'intro_slide_4' AND nx.visitor_id IS NULL
       AND q4.visitor_id = f.visitor_id AND q4.day = f.day AND q4.event_type = 'survey_engine_mount'
      LEFT JOIN funnel_event q1
        ON q1.visitor_id = f.visitor_id AND q1.day = f.day
       AND q1.event_type = 'survey_engine_mount' AND q1.first_seen > f.first_seen
       AND f.event_type IN ('intro_slide_1', 'intro_slide_2', 'intro_slide_3')
      LEFT JOIN intro_last l ON l.visitor_id = f.visitor_id AND l.day = f.day
      LEFT JOIN funnel_event s4
        ON f.event_type = 'intro_slide_4' AND s4.visitor_id = f.visitor_id AND s4.day = f.day
       AND s4.event_type = 'intro_skip_4'
      LEFT JOIN funnel_event iv
        ON f.event_type = 'consent_view' AND iv.visitor_id = f.visitor_id AND iv.day = f.day
       AND iv.event_type = 'intro_view'
      LEFT JOIN funnel_event qb
        ON f.event_type IN ('intro_back_1', 'intro_back_2', 'intro_back_3', 'intro_back_4', 'consent_back')
       AND qb.visitor_id = f.visitor_id AND qb.day = f.day AND qb.event_type = 'survey_engine_mount'
     WHERE f.event_type IN ('survey_engine_mount', 'intro_view', 'intro_slide_1', 'intro_slide_2',
                            'intro_slide_3', 'intro_slide_4', 'consent_view',
                            'intro_back_1', 'intro_back_2', 'intro_back_3', 'intro_back_4',
                            'intro_skip_1', 'intro_skip_2', 'intro_skip_3', 'intro_skip_4', 'consent_back')
       AND f.day >= p_from AND f.day <= p_to
     GROUP BY 1, 2
  ),
  invites AS (
    SELECT (i.created_at AT TIME ZONE 'Europe/Berlin')::date AS day, count(*) AS n
      FROM invite_event i, b
     WHERE i.created_at >= b.since_ts AND i.created_at < b.until_ts
       AND coalesce(i.referrer_email, '') !~* '@loveiq\.org$'
       AND NOT EXISTS (SELECT 1 FROM app_user u JOIN staff ON staff.id = u.id
                        WHERE lower(u.email) = lower(i.referrer_email))
     GROUP BY 1
  ),
  quote_sales AS (
    SELECT p.pricing_quote_id AS id, count(*) AS sales, sum(p.amount) AS revenue
      FROM payment p
     WHERE (p.status = 'succeeded' OR (p.status = 'disputed' AND p.id NOT IN (SELECT id FROM lost)))
       AND coalesce(p.is_test, false) = false AND p.amount > 0
       AND p.pricing_quote_id IN (SELECT id FROM quotes)
     GROUP BY 1
  )
  SELECT json_build_object(
    'visits', (SELECT coalesce(json_agg(json_build_object('day', v.day, 'arm', v.arm, 'src', v.src, 'n', v.n)), '[]'::json) FROM visits v),
    'starts', (
      SELECT coalesce(json_agg(json_build_object(
               'day', g.day, 'known', g.known, 'src', g.src, 'med', g.med, 'ads', g.ads, 'arm', g.arm,
               'ref', g.ref, 'fb', g.fb,
               'device', g.device, 'finished', g.finished,
               'camp', g.camp, 'term', g.term, 'cq', g.cq, 'email', g.email_reached,
               'srcKnown', g.src_known, 'pts', g.pts, 'n', g.n)), '[]'::json)
        FROM (
          SELECT sr.day, sr.known, sr.j->>'utm_source' AS src, sr.j->>'utm_medium' AS med,
                 (coalesce(sr.j->>'gclid', '') <> '' OR coalesce(sr.j->>'gbraid', '') <> '' OR coalesce(sr.j->>'wbraid', '') <> '') AS ads,
                 sr.j->>'referrer_host' AS ref, coalesce(sr.j->>'fbclid', '') <> '' AS fb,
                 sr.j->>'landing_variant' AS arm, sr.device, sr.finished,
                 -- The ad's campaign and keyword as the links tag them, and the email test's arm.
                 sr.j->>'utm_campaign' AS camp, sr.j->>'utm_term' AS term,
                 sr.j->>'contact_question_arm' AS cq, sr.email_reached, sr.src_known, sr.pts, count(*) AS n
            FROM start_rows sr
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16
        ) g
    ),
    'subs', (
      -- Two objects joined: one call takes at most 100 arguments, and a finisher has more.
      SELECT coalesce(json_agg((jsonb_build_object(
               'id', x.id, 'day', x.day, 'at', x.created_date_time, 'startAt', x.start_date_time,
               'durationMs', x.duration_ms,
               'src', x.j->>'utm_source', 'med', x.j->>'utm_medium',
               'ref', x.j->>'referrer_host', 'fb', coalesce(x.j->>'fbclid', '') <> '',
               'ads', (coalesce(x.j->>'gclid', '') <> '' OR coalesce(x.j->>'gbraid', '') <> '' OR coalesce(x.j->>'wbraid', '') <> ''),
               'arm', x.j->>'landing_variant', 'srcKnown', x.src_known,
               'device', x.device, 'tier', x.tier, 'priceArm', x.price_arm, 'quotedAt', x.quoted_at,
               'country', x.country, 'gender', x.gender, 'relationship', x.relationship, 'age', x.age,
               'openedAt', x.opened_at, 'visits', coalesce(x.visits, 0), 'returnedAt', x.returned_at,
               'readMs', coalesce(x.read_ms, 0), 'closed', coalesce(x.closed, 0),
               'sessions', coalesce(x.sessions, '[]'::json)
             ) || jsonb_build_object(
               'paywallAt', x.paywall_at, 'clickedAt', x.clicked_at, 'checkoutAt', x.checkout_at,
               'paidAt', x.paid_at, 'sales', coalesce(x.sales, 0), 'revenue', coalesce(x.revenue, 0),
               'gifted', coalesce(x.gifted, false), 'plan', x.plan, 'full', coalesce(x.full_paid, false),
               'fullSales', coalesce(x.full_sales, 0), 'fullRevenue', coalesce(x.full_revenue, 0),
               'pays', coalesce(x.pays, '[]'::json),
               'shared', x.shared, 'sharedAt', x.shared_at, 'votes', x.votes, 'votedAt', x.voted_at,
               'invited', x.invited, 'invitedAt', x.invited_at, 'wizardSlide', x.wizard_slide,
               -- The visit the survey was finished in, for the new/returning filter (PostHog).
               'ph', x.ph,
               'camp', x.j->>'utm_campaign', 'term', x.j->>'utm_term', 'net', x.j->>'network',
               'cq', x.j->>'contact_question_arm', 'archetype', x.archetype, 'pts', x.pts,
               -- The person (an internal id, never shown) and their history, all time.
               'uid', x.uid, 'userFirstAt', x.user_first_at, 'userSubs', coalesce(x.user_subs, 0),
               'userPays', coalesce(x.user_pays, '[]'::json)
             )) ORDER BY x.created_date_time), '[]'::json)
        FROM sub_rows x
    ),
    'money', (
      SELECT coalesce(json_agg(json_build_object(
               'day', m.day, 'sid', m.sid, 'amount', m.amount, 'plan', m.plan,
               'src', m.j->>'utm_source', 'med', m.j->>'utm_medium',
               'ref', m.j->>'referrer_host', 'fb', coalesce(m.j->>'fbclid', '') <> '',
               'ads', (coalesce(m.j->>'gclid', '') <> '' OR coalesce(m.j->>'gbraid', '') <> '' OR coalesce(m.j->>'wbraid', '') <> ''),
               'arm', m.j->>'landing_variant', 'device', m.device, 'tier', m.tier, 'ph', m.ph,
               'uid', m.uid, 'method', m.method, 'priceArm', m.price_arm,
               'journey', m.journey, 'upgrade', m.upgrade, 'pts', m.pts,
               'srcKnown', (m.after_src OR (coalesce(m.j->>'utm_source', '') <> '' OR coalesce(m.j->>'utm_medium', '') <> ''
                 OR coalesce(m.j->>'gclid', '') <> '' OR coalesce(m.j->>'gbraid', '') <> '' OR coalesce(m.j->>'wbraid', '') <> ''
                 OR coalesce(m.j->>'fbclid', '') <> '' OR coalesce(m.j->>'referrer_host', '') <> '')),
               'camp', m.j->>'utm_campaign', 'term', m.j->>'utm_term', 'net', m.j->>'network')), '[]'::json)
        FROM money m
    ),
    'refunds', (
      SELECT coalesce(json_agg(json_build_object(
               'day', r.day, 'sid', r.sid, 'plan', r.plan, 'amount', r.amount,
               'refund', r.refund_amount, 'full', r.full_refund,
               'journey', r.journey, 'upgrade', r.upgrade, 'pts', r.pts)), '[]'::json)
        FROM refunds r
    ),
    'checkouts', (
      SELECT coalesce(json_agg(json_build_object(
               'day', g.day, 'status', g.status, 'attempted', g.attempted, 'plan', g.plan, 'priceArm', g.price_arm,
               'src', g.src, 'med', g.med, 'ads', g.ads, 'ref', g.ref, 'fb', g.fb, 'arm', g.arm,
               'device', g.device, 'tier', g.tier, 'sid', g.sid, 'ph', g.ph, 'srcKnown', g.src_known,
               'pts', g.pts, 'n', g.n)), '[]'::json)
        FROM (
          SELECT c.day, c.status, c.attempted, c.plan, c.price_arm, c.j->>'utm_source' AS src, c.j->>'utm_medium' AS med,
                 (coalesce(c.j->>'gclid', '') <> '' OR coalesce(c.j->>'gbraid', '') <> '' OR coalesce(c.j->>'wbraid', '') <> '') AS ads,
                 c.j->>'referrer_host' AS ref, coalesce(c.j->>'fbclid', '') <> '' AS fb,
                 c.j->>'landing_variant' AS arm, c.device, c.tier, c.sid, c.ph,
                 (c.after_src OR (coalesce(c.j->>'utm_source', '') <> '' OR coalesce(c.j->>'utm_medium', '') <> ''
                 OR coalesce(c.j->>'gclid', '') <> '' OR coalesce(c.j->>'gbraid', '') <> '' OR coalesce(c.j->>'wbraid', '') <> ''
                 OR coalesce(c.j->>'fbclid', '') <> '' OR coalesce(c.j->>'referrer_host', '') <> '')) AS src_known,
                 c.pts, count(*) AS n
            FROM checkouts c
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17
        ) g
    ),
    'intro', (SELECT coalesce(json_agg(json_build_object('day', x.day, 'step', x.step, 'n', x.n, 'ms', x.ms, 'skipped', x.skipped,
                                                         'wentOn', x.went_on, 'left', x.exited, 'direct', x.direct)), '[]'::json) FROM intro x),
    'invites', (SELECT coalesce(json_agg(json_build_object('day', x.day, 'n', x.n)), '[]'::json) FROM invites x),
    'quotes', (
      SELECT coalesce(json_agg(json_build_object(
               'plan', g.plan, 'priceArm', g.price_arm, 'price', g.price, 'src', g.src, 'med', g.med, 'ads', g.ads,
               'ref', g.ref, 'fb', g.fb,
               'device', g.device, 'tier', g.tier, 'srcKnown', g.src_known,
               'quoted', g.quoted, 'paywall', g.paywall, 'checkouts', g.checkouts,
               'sales', g.sales, 'revenue', g.revenue, 'pts', g.pts)), '[]'::json)
        FROM (
          SELECT qu.plan, qu.price_arm, qu.price, qu.j->>'utm_source' AS src, qu.j->>'utm_medium' AS med,
                 (coalesce(qu.j->>'gclid', '') <> '' OR coalesce(qu.j->>'gbraid', '') <> '' OR coalesce(qu.j->>'wbraid', '') <> '') AS ads,
                 qu.j->>'referrer_host' AS ref, coalesce(qu.j->>'fbclid', '') <> '' AS fb,
                 qu.device, qu.tier, (qu.after_src OR (coalesce(qu.j->>'utm_source', '') <> '' OR coalesce(qu.j->>'utm_medium', '') <> ''
                 OR coalesce(qu.j->>'gclid', '') <> '' OR coalesce(qu.j->>'gbraid', '') <> '' OR coalesce(qu.j->>'wbraid', '') <> ''
                 OR coalesce(qu.j->>'fbclid', '') <> '' OR coalesce(qu.j->>'referrer_host', '') <> '')) AS src_known,
                 qu.pts,
                 count(DISTINCT qu.sid) AS quoted,
                 -- Saw the paywall (report_price_quote.paywall_reached_at), people as quoted is.
                 count(DISTINCT qu.sid) FILTER (WHERE qu.paywall_reached_at IS NOT NULL) AS paywall,
                 count(DISTINCT qu.sid) FILTER (WHERE qu.checkout_started_at IS NOT NULL) AS checkouts,
                 -- People, as quoted and checkouts are: one person paying twice is one sale here,
                 -- so the payment CVR (sales ÷ quoted) stays a share of people.
                 count(DISTINCT qu.sid) FILTER (WHERE qs.sales > 0) AS sales,
                 coalesce(sum(qs.revenue), 0) AS revenue
            FROM quotes qu
            LEFT JOIN quote_sales qs ON qs.id = qu.id
           GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
        ) g
    )
  );
$function$;

REVOKE ALL ON FUNCTION public.ap_facts(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ap_facts(date, date) TO service_role;

CREATE OR REPLACE FUNCTION public.ap_question_answers(p_from date, p_to date, p_qid text, p_other text DEFAULT NULL)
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
  subs AS (
    SELECT s.id, s.user_id, s.utm_tracker, s.session_id, s.posthog_session_id
      FROM survey_submission s, b
     WHERE s.status = 'completed'
       AND s.created_date_time >= b.since_ts AND s.created_date_time < b.until_ts
       AND NOT EXISTS (SELECT 1 FROM ap_team_user t WHERE t.id = s.user_id)
  ),
  -- As ap_facts: a survey bought before it was taken (pay to start), for the Funnel filter.
  pts_subs AS (
    SELECT DISTINCT p.consumed_submission_id AS sid
      FROM prepaid_report_access p
     WHERE p.consumed_submission_id IS NOT NULL AND p.offer IS NOT NULL
       AND p.paid_at IS NOT NULL AND p.status IN ('succeeded', 'refunded')
  ),
  q AS (
    SELECT sq.id, sq.frontend_qid, sq.type
      FROM survey_question sq
     WHERE sq.frontend_qid IN (p_qid, p_other)
       AND (sq.type IN ('scale', 'single', 'multiple') OR sq.frontend_qid = '15001')
  ),
  answers AS (
    SELECT a.survey_submission_id AS sid, q.frontend_qid AS qid,
           CASE
             WHEN q.type = 'scale' THEN array[trim(to_char(a.normalized_value, 'FM999990'))]
             WHEN q.type = 'multiple' THEN (
               SELECT array_agg(ao.option_text ORDER BY ao.display_order, ao.id)
                 FROM survey_submission_answer_options o
                 JOIN answer_option ao ON ao.id = o.answer_option_id
                WHERE o.survey_submission_answer_id = a.id)
             WHEN a.answer_option_id IS NOT NULL THEN (SELECT array[ao.option_text] FROM answer_option ao WHERE ao.id = a.answer_option_id)
             WHEN q.frontend_qid = '15001' THEN array[a.answer_text]
           END AS vals
      FROM survey_submission_answer a
      JOIN q ON q.id = a.survey_question_id
     WHERE a.survey_submission_id IN (SELECT id FROM subs)
       AND coalesce(a.was_skipped, false) = false
  ),
  own_who AS (
    SELECT a.survey_submission_id AS sid,
           max(CASE WHEN sq.frontend_qid = '15010' THEN ao.option_text END) AS gender,
           max(CASE WHEN sq.frontend_qid = '15004' THEN ao.option_text END) AS relationship
      FROM survey_submission_answer a
      JOIN survey_question sq ON sq.id = a.survey_question_id AND sq.frontend_qid IN ('15010', '15004')
      LEFT JOIN answer_option ao ON ao.id = a.answer_option_id
     WHERE a.survey_submission_id IN (SELECT id FROM subs)
     GROUP BY 1
  ),
  -- As ap_facts: quotes a reminder job made (no browser, so "Desktop"): one plan alone, over an
  -- hour after the survey.
  cron_q AS (
    SELECT q.id
      FROM report_price_quote q
      JOIN survey_submission s ON s.id = q.survey_submission_id
     WHERE q.device_type = 'Desktop' AND s.id IN (SELECT id FROM subs)
       AND q.created_date_time > s.created_date_time + interval '1 hour'
       -- A quote someone used (the paywall seen, a checkout opened) was a person's.
       AND q.paywall_reached_at IS NULL AND q.checkout_started_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM report_price_quote o
                        WHERE o.survey_submission_id = q.survey_submission_id AND o.id <> q.id
                          AND o.created_date_time BETWEEN q.created_date_time - interval '5 minutes'
                                                      AND q.created_date_time + interval '5 minutes')
    -- And, as ap_facts from 13 Dec 2026, those Google's ad crawler made: by the request that
    -- records its report session.
    UNION
    SELECT q.id
      FROM report_price_quote q
      JOIN report_session rs ON rs.personal_report_id = q.personal_report_id
     WHERE q.survey_submission_id IN (SELECT id FROM subs)
       AND coalesce(rs.user_agent, '') ~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)'
       AND q.created_date_time BETWEEN rs.started_at - interval '1 minute' AND rs.started_at + interval '1 minute'
  )
  SELECT json_build_object(
    'rows', (
      SELECT coalesce(json_agg(json_build_object(
               'answer', mine.vals,
               'other', other.vals,
               'src', t.j->>'utm_source', 'med', t.j->>'utm_medium',
               'ads', (coalesce(t.j->>'gclid', '') <> '' OR coalesce(t.j->>'gbraid', '') <> '' OR coalesce(t.j->>'wbraid', '') <> ''),
               -- As ap_facts: the site a visit came from and Meta's click id (from 15 Oct 2026).
               'ref', t.j->>'referrer_host', 'fb', coalesce(t.j->>'fbclid', '') <> '',
               -- As ap_facts: the survey's own answers, the profile (a person's latest) only
               -- where it recorded none.
               'gender', coalesce(own.gender, up.gender), 'relationship', coalesce(own.relationship, up.relationship_status),
               -- As ap_facts: a tablet the survey steps flagged (told apart in ranges from 17 Oct
               -- 2026), else the reader's own price quotes' device (not a reminder job's), else
               -- the survey steps' (from 12 Oct 2026).
               'device', CASE WHEN p_from >= DATE '2026-10-17' AND EXISTS (SELECT 1 FROM survey_behavior_event e WHERE e.session_id = s.session_id AND e.is_tablet) THEN 'Tablet'
                 ELSE coalesce(
                   (SELECT q2.device_type FROM report_price_quote q2 WHERE q2.survey_submission_id = s.id AND q2.device_type IS NOT NULL
                       AND q2.id NOT IN (SELECT id FROM cron_q) ORDER BY q2.created_date_time DESC LIMIT 1),
                   (SELECT e.device_type FROM survey_behavior_event e WHERE e.session_id = s.session_id AND e.device_type IS NOT NULL ORDER BY e.created_at DESC LIMIT 1)) END,
               'tier', (SELECT q2.country_tier FROM report_price_quote q2 WHERE q2.survey_submission_id = s.id AND q2.country_tier IS NOT NULL ORDER BY q2.created_date_time DESC LIMIT 1),
               -- As ap_facts: the visit the survey was finished in, for the new/returning filter.
               'ph', s.posthog_session_id,
               'pts', s.id IN (SELECT sid FROM pts_subs)
             )), '[]'::json)
        FROM subs s
        JOIN answers mine ON mine.sid = s.id AND mine.qid = p_qid
        LEFT JOIN answers other ON other.sid = s.id AND other.qid = p_other
        LEFT JOIN own_who own ON own.sid = s.id
        LEFT JOIN app_user u ON u.id = s.user_id
        LEFT JOIN user_profile up ON up.id = u.user_profile_id,
        LATERAL (SELECT CASE WHEN s.utm_tracker IS NOT NULL AND pg_input_is_valid(s.utm_tracker, 'jsonb')
                              AND jsonb_typeof(s.utm_tracker::jsonb) = 'object'
                         THEN s.utm_tracker::jsonb END AS j) t
       WHERE mine.vals IS NOT NULL
    ),
    'finished', (SELECT count(*) FROM subs)
  );
$function$;

REVOKE ALL ON FUNCTION public.ap_question_answers(date, date, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ap_question_answers(date, date, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.ap_emails(p_from date, p_to date, p_goals jsonb DEFAULT '{}'::jsonb)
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
  staff AS (SELECT id FROM ap_team_user),
  -- Every email with an event in the range, with all of its events: an email sent before the
  -- range can be opened in it.
  touched AS (
    SELECT DISTINCT m.resend_id
      FROM email_message_event m, b
     WHERE m.first_at >= b.since_ts AND m.first_at < b.until_ts
  ),
  ev AS (
    SELECT m.resend_id,
           max(m.stage) AS stage,
           max(m.variant) AS variant,
           max(m.survey_submission_id) AS sid,
           min(m.first_at) FILTER (WHERE m.event_type = 'sent') AS sent_ev_at,
           min(m.first_at) AS first_at,
           min(m.first_at) FILTER (WHERE m.event_type = 'delivered') AS delivered_at,
           min(m.first_at) FILTER (WHERE m.event_type = 'opened') AS opened_at,
           min(m.first_at) FILTER (WHERE m.event_type = 'clicked') AS clicked_at,
           min(m.first_at) FILTER (WHERE m.event_type = 'clicked_main') AS clicked_main_at,
           min(m.first_at) FILTER (WHERE m.event_type = 'clicked_other') AS clicked_other_at,
           min(m.first_at) FILTER (WHERE m.event_type = 'bounced') AS bounced_at,
           min(m.first_at) FILTER (WHERE m.event_type = 'complained') AS complained_at
      FROM email_message_event m
     WHERE m.resend_id IN (SELECT resend_id FROM touched)
     GROUP BY m.resend_id
  ),
  -- The unlock question's own send log: its sends Resend refused (an address on Resend's own
  -- list) left no event, and its subject version is kept there from its first send.
  uf_log AS (
    SELECT uf.resend_id, uf.sent_at, uf.subject_arm, uf.survey_submission_id AS sid
      FROM unlock_feedback uf, b
     WHERE uf.resend_id IS NOT NULL AND uf.sent_at IS NOT NULL
       AND (uf.resend_id IN (SELECT resend_id FROM touched)
            OR (uf.sent_at >= b.since_ts AND uf.sent_at < b.until_ts))
  ),
  -- When it was sent: Resend's `sent` (kept from 10 Nov 2026), else the email's own log, else its
  -- first event (a delivery comes seconds after the send).
  msg AS (
    SELECT coalesce(e.resend_id, u.resend_id) AS resend_id,
           coalesce(e.stage, 'unlock_feedback') AS stage,
           coalesce(e.variant, u.subject_arm) AS variant,
           coalesce(e.sid, u.sid) AS sid,
           coalesce(e.sent_ev_at, u.sent_at, e.first_at) AS sent_at,
           e.delivered_at, e.opened_at, e.clicked_at, e.bounced_at, e.complained_at,
           e.clicked_main_at, e.clicked_other_at
      FROM ev e
      FULL JOIN uf_log u ON u.resend_id = e.resend_id
  ),
  readers AS (
    SELECT g.*, s.user_id, p_goals->>g.stage AS goal,
           CASE WHEN s.utm_tracker IS NOT NULL AND pg_input_is_valid(s.utm_tracker, 'jsonb')
                     AND jsonb_typeof(s.utm_tracker::jsonb) = 'object'
                THEN s.utm_tracker::jsonb END AS j
      FROM msg g
      JOIN survey_submission s ON s.id = g.sid
     WHERE NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
  ),
  -- The goal, once, in the 7 days after the send. A report opened (a session, not the team's own
  -- look at it), a paid purchase (EUR 0 gifts and codes are no purchase), the unlock question
  -- answered (its reason too: the page counts an answer as that page does), an invite sent, the
  -- report shared.
  goals AS (
    SELECT r.resend_id,
           CASE r.goal
             WHEN 'open_report' THEN (
               SELECT min(rs.started_at)
                 FROM personal_report pr
                 JOIN report_session rs ON rs.personal_report_id = pr.id
                WHERE pr.survey_submission_id = r.sid
                  AND rs.started_at >= r.sent_at AND rs.started_at < r.sent_at + interval '7 days'
                  AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = rs.user_id)
                  -- A person's visit, as ap_facts reads one: Google's ad crawler (AdsBot-Google)
                  -- opens report links too, and was most of the gift email's opens (13 Dec 2026).
                  AND coalesce(rs.user_agent, '') !~* '(adsbot|headless|bot[/;) ]|crawler|spider|^curl/|^wget/|python-requests|go-http-client|okhttp|node-fetch|axios/)')
             WHEN 'buy_full' THEN (
               SELECT min(coalesce(p.payment_date_time, p.created_date_time))
                 FROM personal_report pr
                 JOIN payment p ON p.personal_report_id = pr.id
                WHERE pr.survey_submission_id = r.sid
                  AND p.status = 'succeeded' AND coalesce(p.is_test, false) = false AND p.amount > 0
                  AND p.metadata->>'plan' IN ('full_report', 'all_reports')
                  AND coalesce(p.payment_date_time, p.created_date_time) >= r.sent_at
                  AND coalesce(p.payment_date_time, p.created_date_time) < r.sent_at + interval '7 days')
             WHEN 'buy_core' THEN (
               SELECT min(coalesce(p.payment_date_time, p.created_date_time))
                 FROM personal_report pr
                 JOIN payment p ON p.personal_report_id = pr.id
                WHERE pr.survey_submission_id = r.sid
                  AND p.status = 'succeeded' AND coalesce(p.is_test, false) = false AND p.amount > 0
                  AND p.metadata->>'plan' = 'initial'
                  AND coalesce(p.payment_date_time, p.created_date_time) >= r.sent_at
                  AND coalesce(p.payment_date_time, p.created_date_time) < r.sent_at + interval '7 days')
             WHEN 'answer' THEN (
               SELECT min(uf.answered_at)
                 FROM unlock_feedback uf
                WHERE uf.survey_submission_id = r.sid
                  AND uf.answered_at >= r.sent_at AND uf.answered_at < r.sent_at + interval '7 days')
             WHEN 'invite' THEN (
               SELECT min(i.created_at)
                 FROM app_user u
                 JOIN invite_event i ON lower(btrim(i.referrer_email)) = lower(btrim(u.email))
                WHERE u.id = r.user_id
                  AND i.created_at >= r.sent_at AND i.created_at < r.sent_at + interval '7 days')
             WHEN 'share' THEN (
               SELECT min(x.created_at)
                 FROM personal_report pr
                 JOIN report_share x ON x.personal_report_id = pr.id
                WHERE pr.survey_submission_id = r.sid
                  AND x.created_at >= r.sent_at AND x.created_at < r.sent_at + interval '7 days')
           END AS goal_at,
           CASE WHEN r.goal = 'answer' THEN (
             SELECT uf.reason FROM unlock_feedback uf
              WHERE uf.survey_submission_id = r.sid AND uf.answered_at IS NOT NULL
              ORDER BY uf.answered_at LIMIT 1)
           END AS goal_reason
      FROM readers r
  ),
  team_addr AS (
    SELECT lower(btrim(u.email)) AS addr
      FROM app_user u
     WHERE u.id IN (SELECT id FROM staff)
  )
  SELECT json_build_object(
    'msgs', (
      SELECT coalesce(json_agg(json_build_object(
               'stage', r.stage, 'variant', r.variant, 'sent_at', r.sent_at,
               'delivered_at', r.delivered_at, 'opened_at', r.opened_at,
               'clicked_at', r.clicked_at, 'bounced_at', r.bounced_at,
               'complained_at', r.complained_at,
               'clicked_main_at', r.clicked_main_at, 'clicked_other_at', r.clicked_other_at,
               'src', r.j->>'utm_source', 'med', r.j->>'utm_medium',
               'goal_at', g.goal_at, 'goal_reason', g.goal_reason
             ) ORDER BY r.sent_at), '[]'::json)
        FROM readers r
        JOIN goals g ON g.resend_id = r.resend_id
    ),
    'tallies', (
      SELECT coalesce(json_agg(json_build_object(
               'experiment', t.experiment, 'arm', t.arm, 'day', t.day,
               'event', t.event_type, 'n', t.n
             ) ORDER BY t.day, t.experiment, t.arm, t.event_type), '[]'::json)
        FROM email_experiment_event t
       WHERE t.day >= p_from AND t.day <= p_to
    ),
    'unsubs', (
      SELECT coalesce(json_agg(json_build_object('campaign', x.campaign, 'day', x.day, 'n', x.n)
                               ORDER BY x.day, x.campaign), '[]'::json)
        FROM (
          SELECT es.source_campaign AS campaign,
                 (es.created_at AT TIME ZONE 'Europe/Berlin')::date AS day,
                 count(*) AS n
            FROM email_suppression es, b
           WHERE es.reason = 'unsubscribed'
             AND es.created_at >= b.since_ts AND es.created_at < b.until_ts
             AND NOT EXISTS (SELECT 1 FROM team_addr t WHERE t.addr = lower(btrim(es.email)))
             AND split_part(lower(btrim(es.email)), '@', 2) <> 'loveiq.org'
           GROUP BY 1, 2
        ) x
    ),
    'finished', (
      SELECT coalesce(json_agg(json_build_object('day', f.day, 'src', f.src, 'med', f.med, 'n', f.n)
                               ORDER BY f.day), '[]'::json)
        FROM (
          SELECT (s.created_date_time AT TIME ZONE 'Europe/Berlin')::date AS day,
                 CASE WHEN s.utm_tracker IS NOT NULL AND pg_input_is_valid(s.utm_tracker, 'jsonb')
                           AND jsonb_typeof(s.utm_tracker::jsonb) = 'object'
                      THEN s.utm_tracker::jsonb->>'utm_source' END AS src,
                 CASE WHEN s.utm_tracker IS NOT NULL AND pg_input_is_valid(s.utm_tracker, 'jsonb')
                           AND jsonb_typeof(s.utm_tracker::jsonb) = 'object'
                      THEN s.utm_tracker::jsonb->>'utm_medium' END AS med,
                 count(*) AS n
            FROM survey_submission s, b
           WHERE s.status = 'completed'
             AND s.created_date_time >= b.since_ts AND s.created_date_time < b.until_ts
             AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
           GROUP BY 1, 2, 3
        ) f
    )
  );
$function$;

REVOKE ALL ON FUNCTION public.ap_emails(date, date, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ap_emails(date, date, jsonb) TO service_role;

COMMIT;
