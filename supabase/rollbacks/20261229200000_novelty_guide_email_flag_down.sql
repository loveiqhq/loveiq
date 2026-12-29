-- Rollback: remove the `email_nl_7` switch's row, and give `guide_paywall` its earlier description.
-- Without the row the Novelty and Play guide's email is off.
BEGIN;
DELETE FROM public.system_flags WHERE key = 'email_nl_7';
UPDATE public.system_flags
   SET description = 'The body confidence guide is sold: only buyers read /mira/guide, everyone else gets its landing page. Off makes it free.'
 WHERE key = 'guide_paywall';
COMMIT;
