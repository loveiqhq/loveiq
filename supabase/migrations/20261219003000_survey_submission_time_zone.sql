-- The reader's time zone, from their browser (Intl), sent with the survey since the details page
-- stopped asking for the country and the postal code (Mark, 16 Dec 2026: fewer questions, fewer
-- readers lost on that page). The postal code's one job was the newsletter's send hour in the US,
-- Canada and Australia; the browser's zone does it for everyone, with no typing.
--
-- features/newsletter/server/reader.ts reads it first; rows from before keep the zone their
-- country and postal code answers give. Written by the consent PATCH in
-- features/survey/server/server.ts, which drops it (and stamps consent without it) while this
-- column is missing, so the order of deploy and migration can't cost a consent record.
--
-- Apply with SET lock_timeout = '5s' (infra/db/README.md). A nullable column with no default is a
-- catalog change only: no table rewrite.

ALTER TABLE public.survey_submission ADD COLUMN IF NOT EXISTS time_zone text;

COMMENT ON COLUMN public.survey_submission.time_zone IS
  'The browser''s IANA time zone when the survey was sent (Intl), e.g. Europe/Berlin. NULL before 19 Dec 2026 or when the browser gave none. Times the newsletter.';
