-- The survey's sheets in our own database (Eman, 17 Dec 2026: every click is tracked and stored here,
-- not only in PostHog). One row each time a sheet opens or closes: Mark's sheets between the
-- questions (features/survey/surveySheets.ts) and the opt-in's miss-out sheet, as PostHog gets them
-- (survey_sheet_shown / survey_sheet_closed, survey_optin_sheet_shown / survey_optin_sheet_closed):
-- how it closed, whether its box was ticked (State of Desire) or premium picked (the upsell's
-- click-through), the opt-in's outcome, and how long it was open. Keyed by the survey session, as
-- survey_behavior_event is, so a run's sheets join its questions and, once submitted, its
-- survey_submission. Written by app/api/survey-sheet-event; erased with the person's other survey
-- rows (features/admin/server/data-subject.ts).
--
-- Rollback: supabase/rollbacks/20261217190000_survey_sheet_event_down.sql.
--
-- migration-lint: ignore. The only indexes are on the table this migration creates, still empty, so
-- a plain CREATE INDEX holds no lock anyone waits on; CONCURRENTLY cannot run inside the transaction.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.survey_sheet_event (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id  uuid NOT NULL,
  sheet       text NOT NULL CHECK (length(sheet) BETWEEN 1 AND 32),
  question_id text NOT NULL CHECK (length(question_id) BETWEEN 1 AND 10),
  event       text NOT NULL CHECK (event IN ('shown', 'closed')),
  via         text CHECK (length(via) <= 32),
  outcome     text CHECK (outcome IN ('yes', 'not_now', 'dismissed')),
  ticked      boolean,
  ms_open     integer CHECK (ms_open >= 0),
  device_type text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS survey_sheet_event_session_idx ON public.survey_sheet_event (session_id);
CREATE INDEX IF NOT EXISTS survey_sheet_event_sheet_created_idx
  ON public.survey_sheet_event (sheet, created_at);

ALTER TABLE public.survey_sheet_event ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS survey_sheet_event_service_only ON public.survey_sheet_event;
CREATE POLICY survey_sheet_event_service_only ON public.survey_sheet_event
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.survey_sheet_event FROM anon, authenticated;

COMMENT ON TABLE public.survey_sheet_event IS
  'One row each time a survey sheet opens (shown) or closes (closed), from 17 Dec 2026: Mark''s sheets between the questions and the opt-in''s miss-out sheet (missOut). via: how it closed; ticked: State of Desire''s box, or premium picked on the upsell; outcome: the opt-in sheet''s answer; ms_open: how long it was open. Keyed by the survey session, as survey_behavior_event. PostHog has the same events from 16 Nov 2026.';

COMMIT;
