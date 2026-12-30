-- Rollback for 20261230150000_libido_review_email. A missing switch reads as off. Its rows in
-- email_journey_send stay, so that applying this again asks nobody twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

DELETE FROM public.system_flags WHERE key = 'email_libido_c5';

COMMIT;
