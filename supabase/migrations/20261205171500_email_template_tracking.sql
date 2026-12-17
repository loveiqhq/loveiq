-- Every email counted by its template (Eman, 5 Dec 2026: "track everything possible, clicks and
-- so on"). Each send names its email in a `template` tag (shared/emails/mailer.ts), and Amazon SES
-- and Resend echo the tags on every event of that email.
--
-- 1. resend_webhook_event, the replay guard (one row per provider event), also keeps from now on
--    which email the event is about: message_id, the provider's id of the email (SES's
--    mail.messageId, Resend's email_id), and template, its template tag (else its stage or
--    campaign tag; NULL for a test address). Ids and a name only: no address, IP, user agent or
--    link. Nullable, no default, no backfill: older rows stay NULL.
-- 2. ap_email_templates(p_from, p_to): AP-Analytics' "All emails by template". Each email whose
--    send event arrived in the range (Berlin days), grouped by its template and what has happened
--    to it since (delivered, opened, clicked, bounced, complained), with how many. The counting
--    is in features/admin/server/ap/emails.ts. It runs as its caller, the service role.
--
-- Apply it before the code that writes the columns: PostgREST refuses an insert naming a column
-- it doesn't know. Until then the webhook writes each claim again without them
-- (shared/emails/events.ts), so only the two names are lost.
-- Rollback: supabase/rollbacks/20261205171500_email_template_tracking_down.sql

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.resend_webhook_event
  ADD COLUMN IF NOT EXISTS message_id text,
  ADD COLUMN IF NOT EXISTS template text;

COMMENT ON COLUMN public.resend_webhook_event.message_id IS
  'The provider''s id of the email the event is about (SES mail.messageId, Resend email_id).';
COMMENT ON COLUMN public.resend_webhook_event.template IS
  'Which email: its send''s template tag, else its stage or campaign tag; NULL for a test address.';

CREATE OR REPLACE FUNCTION public.ap_email_templates(p_from date, p_to date)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH
  b AS (
    SELECT (p_from::timestamp AT TIME ZONE 'Europe/Berlin') AS since_ts,
           ((p_to + 1)::timestamp AT TIME ZONE 'Europe/Berlin') AS until_ts
  ),
  -- Each email sent in the range (its send event), under its template.
  sent AS (
    SELECT w.message_id, max(w.template) AS template
      FROM resend_webhook_event w, b
     WHERE w.event_type = 'email.sent'
       AND w.message_id IS NOT NULL AND w.template IS NOT NULL
       AND w.received_at >= b.since_ts AND w.received_at < b.until_ts
     GROUP BY w.message_id
  ),
  -- What has happened to each of them since. A day before the range too: SNS keeps no order, so
  -- an email's delivery can arrive just before its send.
  msg AS (
    SELECT s.template,
           bool_or(w.event_type = 'email.delivered') AS delivered,
           bool_or(w.event_type = 'email.opened') AS opened,
           bool_or(w.event_type = 'email.clicked') AS clicked,
           bool_or(w.event_type = 'email.bounced') AS bounced,
           bool_or(w.event_type = 'email.complained') AS complained
      FROM sent s
      JOIN resend_webhook_event w ON w.message_id = s.message_id
      CROSS JOIN b
     WHERE w.received_at >= b.since_ts - interval '1 day'
     GROUP BY s.message_id, s.template
  )
  SELECT coalesce(json_agg(json_build_object(
           'template', g.template, 'delivered', g.delivered, 'opened', g.opened,
           'clicked', g.clicked, 'bounced', g.bounced, 'complained', g.complained, 'n', g.n
         ) ORDER BY g.template), '[]'::json)
    FROM (
      SELECT template, delivered, opened, clicked, bounced, complained, count(*) AS n
        FROM msg
       GROUP BY 1, 2, 3, 4, 5, 6
    ) g;
$function$;

REVOKE ALL ON FUNCTION public.ap_email_templates(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ap_email_templates(date, date) TO service_role;

COMMENT ON FUNCTION public.ap_email_templates(date, date) IS
  'AP-Analytics Emails page, All emails by template: each email whose send event arrived in the range (Berlin days), grouped by template and by whether it was delivered, opened, clicked, bounced or complained about since, with how many. Ids and names only, no address.';

NOTIFY pgrst, 'reload schema';

COMMIT;
