-- The LoveIQ newsletter (Mark's "post opt-in series", ready for development 4 Dec 2026): who gets
-- it, where each reader is in the first six emails, and what they chose on the email preferences
-- page (Mark's opt-out flow). Rollback: supabase/rollbacks/20261204150000_newsletter_down.sql
--
-- 1. newsletter_subscriber: one row per person (app_user) who said yes to the hints-and-insights
--    question (16015) and was enrolled by /api/cron/newsletter: a new opt-in within 3 days of it,
--    or one of the earlier opt-ins in weekly batches (source 'backlog'). The series runs from it:
--    series_step is the last of the six emails sent (or given up on), series_sent_at when. The
--    send hour is the timing test's arm (10:00 or 20:00 in time_zone, which comes from the
--    country and postcode answers). frequency, topics and paused_until are the reader's own
--    choices; unsubscribed_at, unsubscribe_reason and unsubscribe_note their "Tell us why".
--    No address is kept here: it stays on app_user.
-- 2. newsletter_preference_event: every change made on the preferences page, append-only, so
--    AP-Analytics can count exits saved by "less, not nothing" and the reasons people leave.
-- 3. ap_emails() returns two more times per email: the first click on its main call to action
--    and the first on any other link (event types clicked_main and clicked_other, written by
--    the Resend webhook for newsletter emails only). Everything else is unchanged.
-- 4. ap_newsletter(): the newsletter's subscribers, enrolments, preference changes and unsubscribe
--    reasons per range, the team left out.
-- 5. One switch per email (email_nl_1 to email_nl_6) and one for the backlog, all off.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.newsletter_subscriber (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL UNIQUE REFERENCES public.app_user(id) ON DELETE CASCADE,
  survey_submission_id bigint NOT NULL REFERENCES public.survey_submission(id) ON DELETE CASCADE,
  newsletter text NOT NULL DEFAULT 'loveiq' CHECK (newsletter IN ('loveiq')),
  source text NOT NULL CHECK (source IN ('optin', 'backlog')),
  opted_in_at timestamptz NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  send_hour smallint NOT NULL CHECK (send_hour IN (10, 20)),
  time_zone text NOT NULL CHECK (time_zone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$'),
  series_step smallint NOT NULL DEFAULT 0 CHECK (series_step BETWEEN 0 AND 6),
  series_sent_at timestamptz,
  frequency text NOT NULL DEFAULT 'all' CHECK (frequency IN ('all', 'weekly')),
  topics text[] NOT NULL DEFAULT ARRAY['sexuality']::text[]
    CHECK (topics <@ ARRAY['sexuality', 'anxiety', 'assessments', 'guides', 'product']::text[]),
  paused_until timestamptz,
  unsubscribed_at timestamptz,
  unsubscribe_reason text CHECK (unsubscribe_reason IN (
    'too_many', 'not_relevant', 'not_useful', 'dont_remember', 'other_channel', 'something_else')),
  unsubscribe_note text CHECK (char_length(unsubscribe_note) <= 1000),
  resubscribed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.newsletter_subscriber IS
  'The LoveIQ newsletter: one row per person enrolled (16015 = yes), where they are in the six-email series and their choices on the email preferences page. No address (it stays on app_user). Written by /api/cron/newsletter and /api/email-preferences.';
COMMENT ON COLUMN public.newsletter_subscriber.series_step IS
  'The last of the six series emails sent or given up on (0 = none yet).';
COMMENT ON COLUMN public.newsletter_subscriber.send_hour IS
  'The timing test''s arm: emails 2 to 6 go out at this hour in time_zone (10 or 20).';
COMMENT ON COLUMN public.newsletter_subscriber.unsubscribe_note IS
  'The reader''s own words under "Anything else?" when they left. Masked in the team''s copy.';

CREATE TABLE IF NOT EXISTS public.newsletter_preference_event (
  id bigserial PRIMARY KEY,
  subscriber_id bigint NOT NULL REFERENCES public.newsletter_subscriber(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('saved', 'paused', 'unsubscribed', 'resubscribed')),
  frequency text CHECK (frequency IN ('all', 'weekly')),
  topics text[] CHECK (topics <@ ARRAY['sexuality', 'anxiety', 'assessments', 'guides', 'product']::text[]),
  reason text CHECK (reason IN (
    'too_many', 'not_relevant', 'not_useful', 'dont_remember', 'other_channel', 'something_else')),
  campaign text CHECK (campaign ~ '^[a-z0-9_]{1,40}$')
);

COMMENT ON TABLE public.newsletter_preference_event IS
  'Every change on the email preferences page (saved, paused, unsubscribed, resubscribed), append-only: the email it came from (campaign), the choice and the reason. No free text, no address.';

ALTER TABLE public.newsletter_subscriber ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.newsletter_preference_event ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.newsletter_subscriber FROM anon, authenticated;
REVOKE ALL ON public.newsletter_preference_event FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.newsletter_subscriber_id_seq FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.newsletter_preference_event_id_seq FROM anon, authenticated;

-- Production's default privileges give posthog_readonly SELECT on every new table. These hold a
-- reader's own words (unsubscribe_note) and their email choices: AP-Analytics reads them with the
-- service key, PostHog does not. The role exists on production only, hence the guard.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'posthog_readonly') THEN
    REVOKE ALL ON public.newsletter_subscriber, public.newsletter_preference_event
      FROM posthog_readonly;
    REVOKE ALL ON SEQUENCE public.newsletter_subscriber_id_seq,
      public.newsletter_preference_event_id_seq FROM posthog_readonly;
  END IF;
END
$$;

-- The switches: each email on its own, and the earlier opt-ins' weekly batches. All off until
-- Mark has approved the trials (Eman, 4 Dec 2026).
INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('email_nl_1', false, 'Newsletter email 1 (welcome), and enrolling new opt-ins'),
  ('email_nl_2', false, 'Newsletter email 2 (what 2,000+ people told us)'),
  ('email_nl_3', false, 'Newsletter email 3 (two pedals of desire)'),
  ('email_nl_4', false, 'Newsletter email 4 (Body Confidence Guide): on once the paid guide is live'),
  ('email_nl_5', false, 'Newsletter email 5 (reading and listening picks)'),
  ('email_nl_6', false, 'Newsletter email 6 (State of Desire): on once the report has a destination'),
  ('newsletter_backlog', false, 'Newsletter: enrol the earlier opt-ins, one batch a week')
ON CONFLICT (key) DO NOTHING;

-- 3. ap_emails: as in 20261110090000, plus clicked_main_at and clicked_other_at.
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
                  AND NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = rs.user_id))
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

COMMENT ON COLUMN public.email_message_event.event_type IS
  'sent, delivered, opened, clicked, bounced or complained; for newsletter emails also clicked_main (first click on its main call to action) and clicked_other (first click on any other link).';

-- 4. ap_newsletter
CREATE OR REPLACE FUNCTION public.ap_newsletter(p_from date, p_to date)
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
  -- Left: unsubscribed on the preferences page, on any suppression list entry (a one-click
  -- unsubscribe from the mail app, another email's unsubscribe, a bounce or a complaint), or a
  -- retake whose latest answer to 16015 is no (the series stops for them: run.ts, consent.ts).
  subs AS (
    SELECT s.id, s.newsletter, s.source, s.enrolled_at, s.paused_until,
           coalesce(s.unsubscribed_at,
                    (SELECT min(es.created_at) FROM email_suppression es
                      WHERE es.email = lower(btrim(u.email))),
                    (SELECT CASE WHEN NOT ss.marketing_opt_in
                                 THEN coalesce(ss.created_date_time, s.enrolled_at) END
                       FROM survey_submission ss
                      WHERE ss.user_id = s.user_id AND ss.marketing_opt_in IS NOT NULL
                      ORDER BY ss.id DESC
                      LIMIT 1)) AS left_at
      FROM newsletter_subscriber s
      JOIN app_user u ON u.id = s.user_id
     WHERE NOT EXISTS (SELECT 1 FROM staff WHERE staff.id = s.user_id)
  )
  SELECT json_build_object(
    'subscribers', (
      SELECT coalesce(json_agg(json_build_object(
               'newsletter', x.newsletter, 'active', x.active, 'paused', x.paused,
               'unsubscribed', x.unsubscribed) ORDER BY x.newsletter), '[]'::json)
        FROM (
          SELECT newsletter,
                 count(*) FILTER (WHERE left_at IS NULL) AS active,
                 count(*) FILTER (WHERE left_at IS NULL AND paused_until > now()) AS paused,
                 count(*) FILTER (WHERE left_at IS NOT NULL) AS unsubscribed
            FROM subs
           GROUP BY newsletter
        ) x
    ),
    'enrolled', (
      SELECT coalesce(json_agg(json_build_object(
               'newsletter', x.newsletter, 'source', x.source, 'n', x.n) ORDER BY x.newsletter, x.source),
             '[]'::json)
        FROM (
          SELECT s.newsletter, s.source, count(*) AS n
            FROM subs s, b
           WHERE s.enrolled_at >= b.since_ts AND s.enrolled_at < b.until_ts
           GROUP BY 1, 2
        ) x
    ),
    'events', (
      SELECT coalesce(json_agg(json_build_object(
               'newsletter', x.newsletter, 'kind', x.kind, 'reason', x.reason,
               'campaign', x.campaign, 'n', x.n) ORDER BY x.newsletter, x.kind, x.reason), '[]'::json)
        FROM (
          SELECT s.newsletter, e.kind, e.reason, e.campaign, count(*) AS n
            FROM newsletter_preference_event e
            JOIN subs s ON s.id = e.subscriber_id, b
           WHERE e.created_at >= b.since_ts AND e.created_at < b.until_ts
           GROUP BY 1, 2, 3, 4
        ) x
    )
  );
$function$;

REVOKE ALL ON FUNCTION public.ap_newsletter(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ap_newsletter(date, date) TO service_role;

COMMENT ON FUNCTION public.ap_newsletter(date, date) IS
  'AP-Analytics Emails page, By newsletter: subscribers per newsletter now (active, paused, unsubscribed), enrolments per source and preference-page changes per kind, reason and email in the range. The team left out; no address, no free text.';

NOTIFY pgrst, 'reload schema';

COMMIT;
