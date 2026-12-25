-- Rollback for 20261225014500_funding_draft.sql. Drafts already on a Notion page stay there; one
-- still waiting is lost. Take the code without grant drafts live first, or the scout ends red on
-- every night a grant is due.
BEGIN;
ALTER TABLE public.funding_opportunity
  DROP COLUMN IF EXISTS draft_published_at,
  DROP COLUMN IF EXISTS draft;
COMMIT;
