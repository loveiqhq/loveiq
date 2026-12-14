-- Rollback of 20261214220100_short_link_click.sql: short_link_click(p_code) as 20261030010000 made it, without the
-- two-argument function, the click rows or short_link.clicks_logged_from. The clicks recorded
-- with their time are lost; the running count (short_link.clicks) keeps every one.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.short_link_click(p_code text)
RETURNS TABLE (influencer text, platform text, placement text)
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.short_link AS s
     SET clicks = s.clicks + 1,
         first_click_at = COALESCE(s.first_click_at, now()),
         last_click_at = now()
   WHERE s.code = p_code
  RETURNING s.influencer, s.platform, s.placement;
$$;

DROP FUNCTION IF EXISTS public.short_link_click(text, boolean);
DROP TABLE IF EXISTS public.short_link_click;
ALTER TABLE public.short_link DROP COLUMN IF EXISTS clicks_logged_from;

COMMIT;
