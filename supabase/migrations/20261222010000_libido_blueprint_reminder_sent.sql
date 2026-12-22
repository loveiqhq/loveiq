-- Libido Blueprint: when a retake reminder's email went out, so /api/cron/libido-reminders sends each
-- one once (Amazon SES has no once-only key). Staging only until launch.
--
-- Apply before the deploy: saving a reminder or a notify me writes this column, and fails without it.
-- Rollback: supabase/rollbacks/20261222010000_libido_blueprint_reminder_sent_down.sql

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.libido_blueprint_request
  ADD COLUMN IF NOT EXISTS sent_at timestamptz;

COMMENT ON COLUMN public.libido_blueprint_request.sent_at IS
  'retake_reminder: when its email was claimed for sending. Null: not sent yet, or asked for again.';

COMMIT;
