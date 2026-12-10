-- Rollback: remove the `guide_paywall` switch's row.
-- The code reads the switch with the default OFF, so without the row the guide is free and whole
-- again. To keep the row and still open the guide, set enabled = false (the same effect).
BEGIN;
DELETE FROM public.system_flags WHERE key = 'guide_paywall';
COMMIT;
