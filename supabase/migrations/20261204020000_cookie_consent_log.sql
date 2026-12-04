-- Cookie consent log (4 Dec 2026): every answer to our own cookie banner, which replaces CookieYes
-- on loveiq.org and novutalent.com. It is our proof of consent (Art. 7(1) GDPR), the record
-- CookieYes kept for us until now, and AP-Analytics reads the banner's numbers from it.
-- Rollback: supabase/rollbacks/20261204020000_cookie_consent_log_down.sql
--
-- One row per answer: Accept all, Reject all or a visitor's own choice, and every later change
-- made in "Cookie settings". consent_id is the random id kept in the visitor's own consent cookie
-- (still named cookieyes-consent, so the answers given to CookieYes keep counting), so a row can
-- be tied to a browser only by whoever holds that cookie. path is the first segment of the page
-- only (a report link carries its access token further on). No IP address, no user agent.
-- Written only by /api/consent with the service role; a probe run writes nothing.
-- appliedpsychometrics.org is allowed so that site can follow without a schema change.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.cookie_consent_log (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  site text NOT NULL CHECK (site IN ('loveiq.org', 'novutalent.com', 'appliedpsychometrics.org')),
  consent_id text NOT NULL CHECK (consent_id ~ '^[A-Za-z0-9+/_-]{16,64}$'),
  choice text NOT NULL CHECK (choice IN ('accept_all', 'reject_all', 'custom')),
  functional boolean NOT NULL,
  analytics boolean NOT NULL,
  advertisement boolean NOT NULL,
  banner_version text NOT NULL CHECK (banner_version ~ '^[a-z0-9.-]{1,32}$'),
  path text CHECK (path IS NULL OR path ~ '^/[a-z0-9-]{0,64}$'),
  country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$')
);

COMMENT ON TABLE public.cookie_consent_log IS
  'Every answer to the cookie banner (our proof of consent, Art. 7(1) GDPR; CookieYes kept it until 4 Dec 2026). consent_id = the id in the visitor''s consent cookie. No IP, no user agent. Written by /api/consent.';

ALTER TABLE public.cookie_consent_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.cookie_consent_log FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.cookie_consent_log_id_seq FROM anon, authenticated;

-- AP-Analytics: the banner's answers per Berlin day and site. A browser's first answer is counted
-- by what it chose; its later changes (Cookie settings) are counted apart, so the shares are of
-- people, not of clicks.
CREATE OR REPLACE FUNCTION public.ap_cookie_consent(p_from date, p_to date)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH ranked AS (
    SELECT l.site, l.choice, l.analytics, l.advertisement,
           (l.created_at AT TIME ZONE 'Europe/Berlin')::date AS day,
           row_number() OVER (PARTITION BY l.site, l.consent_id ORDER BY l.id) = 1 AS first
      FROM cookie_consent_log l
  )
  SELECT coalesce(json_agg(json_build_object(
           'day', d.day, 'site', d.site, 'first', d.first_answers, 'changes', d.changes,
           'acceptAll', d.accept_all, 'rejectAll', d.reject_all, 'custom', d.custom,
           'analytics', d.analytics, 'advertisement', d.advertisement) ORDER BY d.day, d.site),
         '[]'::json)
    FROM (
      SELECT day, site,
             count(*) FILTER (WHERE first) AS first_answers,
             count(*) FILTER (WHERE NOT first) AS changes,
             count(*) FILTER (WHERE first AND choice = 'accept_all') AS accept_all,
             count(*) FILTER (WHERE first AND choice = 'reject_all') AS reject_all,
             count(*) FILTER (WHERE first AND choice = 'custom') AS custom,
             count(*) FILTER (WHERE first AND analytics) AS analytics,
             count(*) FILTER (WHERE first AND advertisement) AS advertisement
        FROM ranked
       WHERE day >= p_from AND day <= p_to
       GROUP BY day, site
    ) d;
$function$;

REVOKE ALL ON FUNCTION public.ap_cookie_consent(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ap_cookie_consent(date, date) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
