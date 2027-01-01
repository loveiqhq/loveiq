-- Rollback of 20270101170000_mira_whatsapp.sql: every WhatsApp connection goes. Take the WHATSAPP_*
-- settings away first, so nothing reads the table. The chats stay as ordinary chats; people who
-- want WhatsApp back connect again.
--
-- Apply: psql "$DATABASE_URL" -f supabase/rollbacks/20270101170000_mira_whatsapp_down.sql

BEGIN;

SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS public.mira_whatsapp;

COMMIT;
