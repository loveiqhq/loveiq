-- AP-Analytics Emails: a goal for an email that sells the body confidence guide (newsletter email 4;
-- Eman, 14 Dec 2026: AP should show "sales from email 4"). buy_guide is a paid guide within 7 days
-- of the send, bought with the address the reader took the test with: a guide buyer takes no
-- survey, so guide_purchase.customer_email is the only link. A buyer who pays with another address
-- still shows on the Payment page, by the tracker their purchase kept (guide-sales.ts).
-- Replaces ap_emails of 20261213003000 with the same signature: CREATE OR REPLACE keeps its owner
-- and grants (service_role only).
-- Rollback: supabase/rollbacks/20261214100000_ap_emails_guide_goal_down.sql

BEGIN;

SET LOCAL lock_timeout = '5s';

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
             -- The body confidence guide bought (newsletter email 4): a guide buyer takes no survey,
             -- so the address they took the test with is the only link (Eman, 14 Dec 2026).
             WHEN 'buy_guide' THEN (
               SELECT min(gp.paid_at)
                 FROM app_user u
                 JOIN guide_purchase gp ON lower(btrim(gp.customer_email)) = lower(btrim(u.email))
                WHERE u.id = r.user_id
                  AND gp.status = 'paid' AND gp.is_test = false AND coalesce(gp.amount_cents, 0) > 0
                  AND gp.paid_at >= r.sent_at AND gp.paid_at < r.sent_at + interval '7 days')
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

COMMENT ON FUNCTION public.ap_emails(date, date, jsonb) IS 'AP-Analytics Emails pages: each email kept per reader with an event in the range (team left out, goal within 7 days of the send by p_goals {stage: open_report|buy_full|buy_core|answer|invite|share|buy_guide}), Resend''s daily tallies per test version, unsubscribes per campaign and day, and finished surveys per day. No address is returned.';

COMMIT;
