-- Rollback of 20261130120000_visit_referrer_and_ai_robot_fetches. Deploy code that no longer
-- writes the three visit columns first: until then each visit's insert is refused once and
-- written again without them (recordVisit.ts), a warning per visit. The AI-robot counter's
-- calls fail quietly too (a warning per robot fetch) until its code is gone.

BEGIN;

DROP FUNCTION IF EXISTS public.record_ai_robot_fetch(date, text, text);
DROP TABLE IF EXISTS public.ai_robot_fetch;

ALTER TABLE public.funnel_event
  DROP COLUMN IF EXISTS referrer_host,
  DROP COLUMN IF EXISTS utm_medium,
  DROP COLUMN IF EXISTS utm_campaign;

NOTIFY pgrst, 'reload schema';

COMMIT;
