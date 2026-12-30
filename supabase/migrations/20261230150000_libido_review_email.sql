-- Libido Blueprint: C5, the request for a Trustpilot review (Mark's board of 29 Dec 2026; the profile is
-- LoveIQ's, Mark, 30 Dec 2026). Its switch, OFF until Mark has seen a trial and the data protection
-- officer agreed to it: the words under "hints and insights" don't name a review request yet.
-- Any order with the deploy: a missing switch reads as off.
-- Rollback: supabase/rollbacks/20261230150000_libido_review_email_down.sql

BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.system_flags (key, enabled, description) VALUES
  ('email_libido_c5', false,
    'Libido Blueprint, C5 "Write a review": a week after the full report was bought, a link to LoveIQ''s Trustpilot page. To every buyer who wants our emails, also after a refund or a dispute: Trustpilot forbids choosing whom to ask.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
