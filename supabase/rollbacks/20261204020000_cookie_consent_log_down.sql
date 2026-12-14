-- Rollback of 20261204020000_cookie_consent_log.sql: the banner's answers and AP's reader.
-- Export the table first: it is our proof of consent, and this deletes every row of it.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.ap_cookie_consent(date, date);
DROP TABLE IF EXISTS public.cookie_consent_log;
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261204020000';

NOTIFY pgrst, 'reload schema';

COMMIT;
