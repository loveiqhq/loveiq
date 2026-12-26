-- Rollback for 20261219100000_libido_blueprint_state_of_desire.sql. Dropping the columns loses every
-- State of Desire tick and the words it was given under, the consent behind the code Mark sends:
-- export them first. Roll the code back first: the submit writes these columns for a ticked box.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.libido_blueprint_contact
  DROP COLUMN IF EXISTS state_of_desire_opt_in_version,
  DROP COLUMN IF EXISTS state_of_desire_opt_in_at;
COMMIT;
