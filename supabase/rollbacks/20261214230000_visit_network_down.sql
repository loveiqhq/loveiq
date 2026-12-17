-- Rollback of 20261214230000_visit_network. Deploy code that no longer writes the two columns first: until
-- then each visit's insert is refused once and written again without them (recordVisit.ts), a
-- warning per visit.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.funnel_event
  DROP COLUMN IF EXISTS asn,
  DROP COLUMN IF EXISTS country;

COMMIT;
