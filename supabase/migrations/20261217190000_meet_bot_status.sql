-- The Meet bot's state right now (features/meet, 17 Dec 2026): one row, the latest it reported
-- (idle, paused, joining, in_call, stuck), with the meeting's title, a short reason and since when.
-- Written by the bot through the brain's report_meet_status tool, read by AP's Meet bot page.
-- Never anything anyone said.
--
-- Rollback: supabase/rollbacks/20261217190000_meet_bot_status_down.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.meet_bot_status (
  id         smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  state      text NOT NULL CHECK (state IN ('idle', 'paused', 'joining', 'in_call', 'stuck')),
  meeting    text CHECK (length(meeting) <= 200),
  detail     text CHECK (length(detail) <= 300),
  version    text CHECK (length(version) <= 40),
  since      timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.meet_bot_status ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS meet_bot_status_service_only ON public.meet_bot_status;
CREATE POLICY meet_bot_status_service_only ON public.meet_bot_status
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.meet_bot_status FROM anon, authenticated;

COMMIT;
