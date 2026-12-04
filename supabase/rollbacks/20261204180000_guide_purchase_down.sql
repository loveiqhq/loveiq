-- Rollback of 20261204180000_guide_purchase.sql: the paid guides' purchases. Only safe while no
-- guide has been sold: the rows are the buyers' only record of what they paid for. Turn the
-- guide_paywall switch off first, so the guide is free again and nothing reads the table.

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS public.guide_purchase;

COMMIT;
