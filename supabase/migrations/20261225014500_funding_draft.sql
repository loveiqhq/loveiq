-- Grant drafts (features/funding/logic/draft.ts): a first draft of each application a person marked
-- as "Drafting". The nightly scout leaves it in draft; the hourly sync puts it on the grant's own
-- Notion page, empties draft and stamps draft_published_at, so it is never written a second time.
-- Text, not jsonb: the team's data export stops at JSON keys it does not know.
--
-- Rollback: supabase/rollbacks/20261225014500_funding_draft_down.sql.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.funding_opportunity
  ADD COLUMN IF NOT EXISTS draft text,
  ADD COLUMN IF NOT EXISTS draft_published_at timestamptz;

COMMENT ON COLUMN public.funding_opportunity.draft IS
  'Funding Radar: the first draft of the application (Notion blocks as JSON) until the hourly sync puts it on the grant''s page.';
COMMENT ON COLUMN public.funding_opportunity.draft_published_at IS
  'Funding Radar: when the first draft went onto the grant''s Notion page. It is a person''s from then on.';

COMMIT;
