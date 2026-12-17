-- Short links' clicks, each with its time (AP-Analytics leftovers, 14 Dec 2026). A link kept only a
-- running count (short_link.clicks) and its first and last click, so the AI influencer table on
-- AP's Traffic page couldn't follow the chosen dates: every range showed every click so far
-- (production on 14 Dec: 4 links, 14 clicks from 20 Nov to 11 Dec 2026). From this migration on,
-- each click proxy.ts counts is also a row of short_link_click: the link, the time, and whether it
-- came from a teammate's browser (loveiq_team=1, shared/http/team-cookie.ts; our probes are never
-- counted). Nothing about the person: no IP, no browser.
--
-- Clicks before it have no time of their own. short_link.clicks_logged_from says from when each
-- link's are recorded: this migration's time for the links made before it, NULL for a later link
-- (every click of it is). The running count stays as it was, for Seedlane's API and AP's all-time
-- column.
--
-- A person's click still calls short_link_click(p_code), so the app before this change works on it
-- as before; a teammate's calls short_link_click(p_code, p_team). Neither has a default, so
-- PostgREST never has two to choose from.
--
-- Rollback: supabase/rollbacks/20261214220100_short_link_click_down.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.short_link_click (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code       text NOT NULL REFERENCES public.short_link (code) ON DELETE CASCADE,
  clicked_at timestamptz NOT NULL DEFAULT now(),
  team       boolean NOT NULL DEFAULT false
);

ALTER TABLE public.short_link_click ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS short_link_click_service_only ON public.short_link_click;
CREATE POLICY short_link_click_service_only ON public.short_link_click
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.short_link_click FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.short_link_click TO service_role;

-- The links made before now get this migration's time (a default is read once for the rows a
-- column is added to); a later link gets none.
ALTER TABLE public.short_link ADD COLUMN IF NOT EXISTS clicks_logged_from timestamptz DEFAULT now();
ALTER TABLE public.short_link ALTER COLUMN clicks_logged_from DROP DEFAULT;

-- One click: counted, recorded with its time, and the link returned in one statement, so two
-- clicks at the same moment both count. proxy.ts calls it for a person's click only (a preview or
-- a probe reads the row instead); p_team for a teammate's browser.
CREATE OR REPLACE FUNCTION public.short_link_click(p_code text, p_team boolean)
RETURNS TABLE (influencer text, platform text, placement text)
LANGUAGE sql
SET search_path = public
AS $$
  WITH s AS (
    UPDATE public.short_link AS s
       SET clicks = s.clicks + 1,
           first_click_at = COALESCE(s.first_click_at, now()),
           last_click_at = now()
     WHERE s.code = p_code
    RETURNING s.code, s.influencer, s.platform, s.placement
  ), logged AS (
    INSERT INTO public.short_link_click (code, team)
    SELECT s.code, coalesce(p_team, false) FROM s
  )
  SELECT s.influencer, s.platform, s.placement FROM s;
$$;

REVOKE ALL ON FUNCTION public.short_link_click(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.short_link_click(text, boolean) TO service_role;

-- A person's click, as the app has always called it.
CREATE OR REPLACE FUNCTION public.short_link_click(p_code text)
RETURNS TABLE (influencer text, platform text, placement text)
LANGUAGE sql
SET search_path = public
AS $$
  SELECT * FROM public.short_link_click(p_code, false);
$$;

REVOKE ALL ON FUNCTION public.short_link_click(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.short_link_click(text) TO service_role;

COMMENT ON TABLE public.short_link_click IS
  'One row per short-link click proxy.ts counts (a person''s; previews and our probes are not), from 14 Dec 2026: the link, the time, and whether a teammate''s browser made it. Nothing about the person.';
COMMENT ON COLUMN public.short_link_click.team IS 'A teammate''s browser (loveiq_team=1): AP leaves these out of the range''s clicks.';
COMMENT ON COLUMN public.short_link.clicks_logged_from IS
  'From when each of this link''s clicks is also a row of short_link_click: the change''s release for a link made before it; NULL for a later link, every click of which is.';

COMMIT;
