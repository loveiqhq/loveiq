-- GEO phase 1, Software Board "Visit log: referrer, campaign tags and AI-robot fetches": the
-- visit log keeps where a visit came from, and AI robots' fetches are counted per page.
--
-- funnel_event, on the server's visit rows (unique_visitor), from the day the code ships:
--   referrer_host  the referring site's host, never its address, by the survey tracker's rule
--                  (shared/url/utm.ts hostOfReferrer): NULL with no referrer, or from our own
--                  sites and Stripe's checkout. An untagged visit from an AI assistant, a search
--                  engine, an email or a social site can then be told from Direct, by the rules
--                  AP-Analytics already applies to the survey's referrer (ap/referrers.ts).
--   utm_medium     the link's utm_medium, and
--   utm_campaign   its utm_campaign: cleaned like utm_source (lowercase, at most 64
--                  characters). NULL when the link has none.
--
-- ai_robot_fetch: per Berlin day, AI robot (shared/http/ai-robot.ts) and page, how many times
-- that robot fetched that page. proxy.ts adds one per fetch after the response, through
-- record_ai_robot_fetch. A page that names a reader (a report's token) is counted under its
-- prefix only (/report/*), so no row holds a token, and no row is a person.
--
-- Additive only. Apply it before the code that writes it: PostgREST refuses a whole insert that
-- names a column it does not know (recordVisit.ts then writes the visit again without its tags,
-- so the visit survives but its tags are lost), and the counter's calls fail until the function
-- exists (a warning in the logs per robot fetch).
-- Rollback: supabase/rollbacks/20261130120000_visit_referrer_and_ai_robot_fetches_down.sql

BEGIN;

ALTER TABLE public.funnel_event
  ADD COLUMN IF NOT EXISTS referrer_host text,
  ADD COLUMN IF NOT EXISTS utm_medium text,
  ADD COLUMN IF NOT EXISTS utm_campaign text;

COMMENT ON COLUMN public.funnel_event.referrer_host IS
  'A server visit row''s referring site (host only); NULL with none or from our own sites.';
COMMENT ON COLUMN public.funnel_event.utm_medium IS 'A server visit row''s link utm_medium.';
COMMENT ON COLUMN public.funnel_event.utm_campaign IS 'A server visit row''s link utm_campaign.';

CREATE TABLE IF NOT EXISTS public.ai_robot_fetch (
  day date NOT NULL,
  robot text NOT NULL CHECK (char_length(robot) BETWEEN 1 AND 40),
  path text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 120),
  fetches integer NOT NULL DEFAULT 0 CHECK (fetches >= 0),
  PRIMARY KEY (day, robot, path)
);

COMMENT ON TABLE public.ai_robot_fetch IS
  'AI robots'' page fetches per Berlin day, robot and page (proxy.ts). No person in it.';

-- Our server writes and reads it with the service role; nobody else may.
ALTER TABLE public.ai_robot_fetch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_robot_fetch FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_robot_fetch TO service_role;

CREATE OR REPLACE FUNCTION public.record_ai_robot_fetch(p_day date, p_robot text, p_path text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  INSERT INTO public.ai_robot_fetch AS f (day, robot, path, fetches)
  VALUES (p_day, p_robot, p_path, 1)
  ON CONFLICT (day, robot, path) DO UPDATE SET fetches = f.fetches + 1;
$function$;

REVOKE ALL ON FUNCTION public.record_ai_robot_fetch(date, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_ai_robot_fetch(date, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
