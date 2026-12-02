-- Funding Radar (28 Nov 2026): every grant, credit, perk, prize and programme that fits or could
-- fit Applied Psychometrics, kept current every day, for Ajna to apply to by hand.
-- Rollback: supabase/rollbacks/20261128220000_funding_radar_down.sql
--
-- funding_opportunity is the one source of truth behind both surfaces Ajna works in: the Google
-- Sheet "LoveIQ Funding Radar" and her Notion Funding Tracker (features/funding). The nightly
-- scout (GitHub Actions, brain-daily.yml job brain-funding) writes the radar's own columns; the
-- hourly sync (Vercel, /api/cron/funding-sync) reads Ajna's own columns back from both surfaces,
-- republishes, and sends her emails: new or closing within 14 days (once a day), and a last call
-- 24 hours before a deadline she has not submitted.
--
-- funding_watch keeps a fingerprint of each programme page the scout re-reads, so a changed page
-- (a new deadline, a closed call) is re-checked the same night. funding_run logs each scout and
-- sync run.
--
-- Public programme facts only, no personal data. Service role only, like every internal table.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.funding_opportunity (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{1,118}[a-z0-9]$'),
  name text NOT NULL,
  funder text,
  category text NOT NULL CHECK (category IN (
    'grant', 'tax_credit', 'subsidy', 'loan', 'voucher', 'competition_prize',
    'accelerator_non_dilutive', 'equity_investment', 'cloud_ai_credits', 'software_perks',
    'research_collaboration', 'other')),
  level text,
  what_we_get text,
  value_text text,
  value_eur_max numeric,
  funding_rate text,
  deadline_at timestamptz,
  deadline_kind text NOT NULL DEFAULT 'unknown' CHECK (deadline_kind IN (
    'fixed', 'cutoffs', 'rolling', 'annual', 'closed', 'unknown')),
  deadline_note text,
  radar_status text NOT NULL DEFAULT 'unknown' CHECK (radar_status IN (
    'open', 'forthcoming', 'closed', 'unknown')),
  eligibility text NOT NULL DEFAULT 'unknown' CHECK (eligibility IN (
    'clear', 'likely', 'gated', 'needs_other_entity', 'not_eligible', 'unknown')),
  eligibility_reason text,
  unlocked_by text,
  fit_score smallint CHECK (fit_score BETWEEN 0 AND 10),
  fit_reason text,
  effort text CHECK (effort IS NULL OR effort IN ('low', 'medium', 'high')),
  what_we_need text,
  apply_url text,
  source_url text,
  evidence text,
  checked_on date,
  discovered_via text,
  -- Ajna's own columns, edited in the Sheet or in Notion and merged back every hour.
  ajna_status text,
  owner text,
  notes text,
  our_deadline date,
  applied_on date,
  human_updated_at timestamptz,
  human_source text,
  -- Where it lives in each surface, and what was last published there (to tell her edits apart).
  notion_page_id text UNIQUE,
  published_human jsonb NOT NULL DEFAULT '{}'::jsonb,
  published_at timestamptz,
  -- Change history of the radar's own facts: [{at, field, from, to}], newest last.
  change_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz,
  last_changed_at timestamptz,
  -- Emails: each item is announced as new once. Its deadline is announced once as it enters
  -- 14, 7 and 3 days left (the daily email) and once 24 hours before it (the hourly last call,
  -- bucket 1), unless Ajna is done with it. A moved deadline starts the buckets again.
  alerted_new_at timestamptz,
  deadline_alert_for timestamptz,
  deadline_bucket_sent smallint CHECK (deadline_bucket_sent IN (14, 7, 3, 1)),
  deadline_alert_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.funding_opportunity IS
  'Funding Radar: one row per funding opportunity (features/funding). Radar columns are written by the nightly scout; ajna_status, owner, notes, our_deadline and applied_on are Ajna''s, synced from the Sheet and Notion.';

-- migration-lint: ignore. A plain index, not CONCURRENTLY: the table is created empty just
-- above, so there is nothing to lock, and CONCURRENTLY cannot run in this migration's
-- transaction.
CREATE INDEX IF NOT EXISTS funding_opportunity_deadline_idx
  ON public.funding_opportunity (deadline_at) WHERE active;

CREATE TABLE IF NOT EXISTS public.funding_watch (
  url text PRIMARY KEY,
  opportunity_id text REFERENCES public.funding_opportunity (id) ON DELETE SET NULL,
  content_hash text,
  last_fetched_at timestamptz,
  last_changed_at timestamptz,
  last_status integer,
  title text,
  dismissed_reason text
);

COMMENT ON TABLE public.funding_watch IS
  'Funding Radar: every page the nightly scout knows that is not a row of its own. A programme page it re-reads (content_hash: a fingerprint of its dates, amounts and status words, so a changed page is re-checked that night), or a lead it looked at and set aside (dismissed_reason), so it is never proposed again.';

CREATE TABLE IF NOT EXISTS public.funding_run (
  id bigserial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('scout', 'sync')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  ok boolean,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text
);

COMMENT ON TABLE public.funding_run IS
  'Funding Radar: one row per scout (nightly) or sync (hourly) run, with its counts.';

ALTER TABLE public.funding_opportunity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.funding_watch ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.funding_run ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.funding_opportunity, public.funding_watch, public.funding_run FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.funding_run_id_seq FROM anon, authenticated;

COMMIT;
