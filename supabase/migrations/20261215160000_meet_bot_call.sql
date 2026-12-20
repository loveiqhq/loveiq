-- The Meet bot (features/meet, 15 Dec 2026). One row per call it joined, written by the bot when
-- the call ends through the brain's record_meet_call tool, read by AP's Meet bot page: the
-- meeting's title, counts and timings only, never anything anyone said. Plus its off switch: the
-- bot asks meet_bot_switch before it joins a call (read default ON, so no row is needed; this
-- one lets AP flip it).
--
-- Rollback: supabase/rollbacks/20261215160000_meet_bot_call_down.sql.
--
-- migration-lint: ignore. The only index is on the table this migration creates, still empty, so a
-- plain CREATE INDEX holds no lock anyone waits on; CONCURRENTLY cannot run inside the transaction.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.meet_bot_call (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at            timestamptz NOT NULL,
  ended_at              timestamptz NOT NULL DEFAULT now(),
  meeting               text NOT NULL CHECK (length(meeting) BETWEEN 1 AND 200),
  questions             integer NOT NULL DEFAULT 0 CHECK (questions >= 0),
  answers               integer NOT NULL DEFAULT 0 CHECK (answers >= 0 AND answers <= questions),
  median_first_sound_ms integer CHECK (median_first_sound_ms >= 0),
  remarks               integer NOT NULL DEFAULT 0 CHECK (remarks >= 0),
  liked                 integer NOT NULL DEFAULT 0 CHECK (liked >= 0),
  disliked              integer NOT NULL DEFAULT 0 CHECK (disliked >= 0),
  errors                integer NOT NULL DEFAULT 0 CHECK (errors >= 0),
  version               text
);

CREATE INDEX IF NOT EXISTS meet_bot_call_started_at_idx ON public.meet_bot_call (started_at DESC);

ALTER TABLE public.meet_bot_call ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS meet_bot_call_service_only ON public.meet_bot_call;
CREATE POLICY meet_bot_call_service_only ON public.meet_bot_call
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.meet_bot_call FROM anon, authenticated;

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('meet_bot', true, 'The Meet bot joins the calls it is invited to. OFF: it joins none.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
