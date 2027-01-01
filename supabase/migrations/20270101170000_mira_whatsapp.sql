-- Mira on WhatsApp (1 Jan 2027, features/mira/server/whatsapp.ts). Additive only. Rollback:
-- supabase/rollbacks/20270101170000_mira_whatsapp_down.sql
--
-- mira_whatsapp: one row per account that asked to talk to Mira on WhatsApp.
--   consent_at, consent_version: the yes to sending these messages through WhatsApp, and the
--     wording it was given to (Settings > WhatsApp).
--   code_hash, code_expires_at: the one-time code the person sends from their WhatsApp to connect
--     it (SHA-256 only, 15 minutes, gone once used).
--   pending_wa_user: who sent the code, while Mira asks them whether the account is theirs (until
--     they answer, at most 15 minutes, then cleared by api/cron/mira-memory). Anyone can be sent
--     somebody else's link, so the code alone never connects.
--   wa_user: the id WhatsApp gives that person for our business, such as DE.13491208655302741918.
--     NULL until the code arrives. Never a phone number: we don't keep one.
--   chat_id: the chat their messages are kept in, an ordinary mira_chat of the account's. NULL
--     again when the person deletes that chat; the next message starts a new one.
-- The row goes with the account (ON DELETE CASCADE), on Disconnect and when they write STOP.
--
-- Service role only, like every other Mira object.
-- migration-lint: ignore (the index is created on a table created empty in this same file)

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.mira_whatsapp (
  user_id         uuid PRIMARY KEY REFERENCES public.mira_user (id) ON DELETE CASCADE,
  consent_at      timestamptz NOT NULL DEFAULT now(),
  consent_version text NOT NULL CHECK (char_length(consent_version) <= 40),
  code_hash       text UNIQUE CHECK (char_length(code_hash) = 64),
  code_expires_at timestamptz,
  wa_user         text UNIQUE CHECK (wa_user ~ '^[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$'),
  pending_wa_user text UNIQUE CHECK (pending_wa_user ~ '^[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$'),
  linked_at       timestamptz,
  chat_id         uuid REFERENCES public.mira_chat (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS mira_whatsapp_chat_idx ON public.mira_whatsapp (chat_id);

ALTER TABLE public.mira_whatsapp ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mira_whatsapp FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mira_whatsapp TO service_role;
DROP POLICY IF EXISTS "Service role only" ON public.mira_whatsapp;
CREATE POLICY "Service role only" ON public.mira_whatsapp
  FOR ALL TO service_role USING (true) WITH CHECK (true);

COMMENT ON TABLE public.mira_whatsapp IS
  'An account that talks to Mira on WhatsApp (features/mira/server/whatsapp.ts): the consent and its wording, the one-time connecting code (hash only), the id WhatsApp gives the person for our business (never a phone number) and the chat the messages are kept in.';

COMMIT;
