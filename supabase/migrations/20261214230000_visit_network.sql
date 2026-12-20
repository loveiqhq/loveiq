-- Visits from cloud-hosting networks, step 1: measure (Eman, 14 Dec 2026: "leave out visits from
-- cloud-hosting networks, after a week of measuring per network"). Nothing is filtered.
--
-- funnel_event, on the server's visit rows (unique_visitor), from the release that writes them:
--   asn      the visitor's network: its autonomous system number, from CloudFront's
--            CloudFront-Viewer-ASN (the site's origin request policy, AllViewerExceptHostHeader,
--            forwards it, and CloudFront overwrites a copy the visitor sends). bigint: an AS number
--            is unsigned 32-bit, beyond integer's range.
--   country  the visitor's country, CloudFront-Viewer-Country (ISO 3166-1 alpha-2): PostHog's
--            visits can be set beside the visit log's by country, never by network.
-- Never the address. NULL when CloudFront sends none, and on every row before the release.
--
-- Additive only: two nullable columns with no default, so no rewrite, only a brief lock. Apply it
-- before the code that writes them: until then recordVisit.ts writes each visit again without them.
-- Rollback: supabase/rollbacks/20261214230000_visit_network_down.sql

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.funnel_event
  ADD COLUMN IF NOT EXISTS asn bigint,
  ADD COLUMN IF NOT EXISTS country text;

COMMENT ON COLUMN public.funnel_event.asn IS
  'A server visit row''s network: the visitor''s AS number (CloudFront-Viewer-ASN); NULL with none.';
COMMENT ON COLUMN public.funnel_event.country IS
  'A server visit row''s country (CloudFront-Viewer-Country, ISO 3166-1 alpha-2); NULL with none.';

COMMIT;
