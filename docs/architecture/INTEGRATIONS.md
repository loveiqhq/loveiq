# External Integrations

> **Last verified:** 2026-10-27 | **Verified against:** `origin/main` at `3ca54753`: API routes, `shared/`, `features/`, `proxy.ts`, `.github/workflows/`, `.env.example`, Supabase migrations

## APIs & External Services

**Payments:**

- Stripe - Checkout sessions, promotion codes, automatic tax and signed webhooks
  - SDK/Client: `stripe` npm package (exact version in `package.json`)
  - Auth: `STRIPE_SECRET_KEY` (server), `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (browser), `STRIPE_WEBHOOK_SECRET` (webhook signature)
  - Used in: `app/api/stripe/`, `features/checkout/server/`, `features/pay-to-start/`
  - The price and any discount code are checked on the server. A payment counts once. A full refund or a dispute locks the report again (`features/checkout/server/fulfillment.ts`)
  - Tax: `automatic_tax` is switched on in `features/checkout/server/stripeCheckout.ts` when Stripe Tax is active

**Email Service:**

- Amazon SES - every email, since 5 Dec 2026
  - SDK/Client: `@aws-sdk/client-sesv2`, behind `shared/emails/mailer.ts`
  - Auth: `SES_ACCESS_KEY_ID` / `SES_SECRET_ACCESS_KEY` (a send-only IAM user)
  - Configuration set `SES_CONFIGURATION_SET` (default `loveiq`), region `SES_REGION`
  - From address: `RESEND_FROM` env var (default: `LoveIQ <hello@loveiq.org>`), reply-to:
    `RESEND_REPLY_TO` (default: `hello@loveiq.org`); the names are from Resend's time
  - Used in: `app/api/contact/route.ts`, `app/api/invite/route.ts`, `app/api/admin/login/route.ts`
- Resend - sent our emails until 5 Dec 2026; the account was closed on 6 Dec 2026

**Spam Protection:**

- Google reCAPTCHA - Contact form and novutalent.com brief form spam protection
  - Integration method: Server-side verification via REST API (`shared/http/recaptcha.ts`)
  - Auth: Secret key in `RECAPTCHA_SECRET_KEY` env var
  - Used in: `app/api/contact/route.ts`, `app/api/novutalent/brief/route.ts`

**Notifications:**

- Slack Webhooks - Team notifications for surveys, contacts, and payments
  - Contact webhook: `SLACK_CONTACT_WEBHOOK_URL` env var
  - Survey webhook: `SLACK_SURVEY_WEBHOOK_URL` env var
  - Payments webhook: `SLACK_PAYMENTS_WEBHOOK_URL` env var
  - Ops webhook: `SLACK_OPS_WEBHOOK_URL` env var (5xx errors, failed cron runs, Stripe disputes and refunds, daily digest)
  - Journey bot: `SLACK_BOT_TOKEN` + `SLACK_JOURNEY_CHANNEL_ID` (the live-updating #incoming-surveys message and its "Came back" replies); `SLACK_REACTIVATIONS_CHANNEL_ID` adds #report-reactivations, one post per reader who comes back to their report and reads it for a minute; `SLACK_EXPERT_TALKS_CHANNEL_ID` adds the private #expert-talks, one post per Survey 2.0 run that asks for a free talk with an expert, with the phone number to call, and one per Libido Blueprint reader who asks for a therapist, with the name and email
  - Used in: `app/api/contact/route.ts`, `app/api/survey/route.ts`, `app/api/stripe/webhook/route.ts`

**Cookie Consent:**

- Our own cookie banner (replaced CookieYes on 2026-12-04)
  - Code: `shared/ui/consent/` (banner, footer "Cookie settings" button), `shared/consent/` (cookie parser, what an answer does)
  - Proof of consent: `POST /api/consent` writes `cookie_consent_log` (no IP, no user agent)
  - CSP: no cookie banner host is allowed in `proxy.ts`
  - Decides: GA4 and Google Ads follow the banner. Clarity and PostHog run on all visits, except on the company's site, where all but Ads wait for a yes (PostHog not in the Libido Blueprint's survey and report, whose own consent names it) and Ads never loads (see "Measuring" in [`ARCHITECTURE.md`](ARCHITECTURE.md))

## Data Storage

**Databases:**

- PostgreSQL 17 on AWS RDS (one instance per stage), behind PostgREST and GoTrue
  - Connection: REST API via `SUPABASE_URL` env var (on AWS, the host's gateway)
  - Auth: Service role key in `SUPABASE_SERVICE_ROLE_KEY` env var
  - Tables: about 100, created in `supabase/migrations/`. Main groups: survey (`survey_submission`, `survey_submission_answer`, `survey_partial_save`, `survey_behavior_event`), scoring (`scoring_result`), report (`personal_report`, `personal_report_section`, `report_price_quote`, `report_session`), payments (`payment`, `payment_item`, `payment_webhook_event`), email (`email_message_event`, `email_suppression`, `resend_webhook_event`, `invite_event`), analytics (`analytics_event`, `funnel_event`), company brain (`brain_chunk`, `brain_person`, `brain_query`), feature switches (`system_flags`), admin (`admin_users`), plus `waitlist_user` (historical waitlist signups, retired surface)
  - Used in: `app/api/survey/route.ts`, `features/admin/server/supabase.ts`, and every feature that stores data
  - Staging has its own RDS instance (see [`docs/runbooks/STAGING_DATABASE.md`](../runbooks/STAGING_DATABASE.md))
  - Note: Direct REST API calls, no ORM; also used via `@supabase/supabase-js` + `@supabase/ssr` for admin auth

**File Storage:**

- Not detected (static assets only in `public/`)

**Caching and counters:**

- Redis on each AWS host, behind srh (serverless-redis-http: Upstash's REST API, so `@upstash/redis` is unchanged; Upstash itself until 6 Dec 2026)
  - Auth: `KV_REST_API_URL` and `KV_REST_API_TOKEN`
  - Used for: rate limits (`shared/http/ratelimit.ts`) and the counters the security-storm detector reads (`shared/http/csrf.ts`)
  - Fails open on Redis errors, and falls back to in-memory limits when unset (local development and the staging project)

## Authentication & Identity

**Admin Auth:**

- Supabase Auth - Password authentication for the admin panel: one team account, `ap-team@loveiq.org` (since 2026-11-22)
  - SDK/Client: `@supabase/supabase-js` + `@supabase/ssr`
  - Flow: Admin enters the team password → `POST /api/admin/login` → `signInWithPassword` → session cookie set
  - Access control: the admin opens only for the team account (`ap-team@loveiq.org`, the team password), which must be in the `admin_users` table
  - Session management: Server-side via `@supabase/ssr` cookie helpers (`features/admin/server/supabase-server.ts`, `shared/auth/supabase-middleware.ts`)
  - Role support: `features/admin/server/roles.ts` (role-based access control)
  - Audit logging: `features/admin/server/audit.ts`
  - Used in: `app/admin/`, `app/api/admin/`, `features/admin/server/`

**End-User Auth:**

- None: there are no customer accounts. A report opens through its private link, and sharing a report uses a signed recipient cookie (`SHARE_VERIFY_SECRET`)

**Staging Auth:**

- Staging environment uses basic password auth (`app/api/staging-login/route.ts`)

**OAuth Integrations:**

- Not applicable (a password sign-in, not OAuth)

## Monitoring & Observability

**Analytics:**

- Google Analytics 4 - Page views and event tracking
  - Measurement ID: `G-QTYY69L46N` (hardcoded in `app/layout.tsx`)
  - Integration: Google Tag Manager via `next/script`
  - Custom events via `features/analytics/client.ts`:
    - `cta_click` - CTA button tracking
    - `survey_started` / `survey_progress` / `survey_completed` - Funnel tracking
    - `report_viewed` / `paywall_initiated` / `begin_checkout` - Report engagement (note: `paywall_view` retained for back-compat but no longer fired; user-initiated clicks emit `paywall_initiated`)
  - **Server-side `purchase`** via GA4 Measurement Protocol (`features/analytics/server/ga4.ts`), sent from the Stripe webhook (`features/checkout/server/fulfillment.ts`) so GA4's purchase count matches real payments — the client-side `purchase` event is lossy (ad blockers, closed tabs, consent, GTM). Same `transaction_id` (Stripe session id) as the client event, so GA4 dedupes to one purchase. Consent-gated via the `_ga`/consent captured at checkout. Requires `GA4_API_SECRET`.

**Session recordings and heatmaps:**

- PostHog - Product events, session recordings and client error capture
  - SDK/Client: `posthog-js` (`features/analytics/client.ts`)
  - Runs on all visits, not behind the cookie banner, except on the company's site (see "Measuring" in [`ARCHITECTURE.md`](ARCHITECTURE.md))
- Microsoft Clarity - Heatmaps and session recordings
  - Script: `public/clarity-init.js`, emitted on production only; runs on all visits, except on the company's site

**Error Tracking:**

- No dedicated error-tracking service
- Client errors go to PostHog (`posthog.captureException` in `app/error.tsx` and `app/global-error.tsx`)
- Server 5xx errors, failed cron runs, refunds and disputes post to the Slack ops channel (`SLACK_OPS_WEBHOOK_URL`)

**Logs:**

- pino structured logging (`shared/observability/logger.ts`)
- @vercel/otel for OpenTelemetry integration
- Slack notifications for important events

**CI Pipeline:**

- GitHub Actions - 22 workflows in `.github/workflows/`. GitHub's own schedule starts jobs hours late, so an hourly cron on the AWS host (`/api/cron/start-github-jobs`) starts the ones that are due:
  - Checks: `ci.yml` (lint, test, integration, migration drift, browser tests, build, docs impact; a smoke test runs after a push to main; the migration drift and PostgREST column checks read production's schema, so they run only on main and on PRs into main), `security.yml`, `codeql.yml`, `docs-truth.yml`, `lighthouse.yml`, `load-test.yml`, `visual-regression.yml`, `health-monitor.yml`, `probe-guard.yml`, `cloud-setup-smoke.yml`
  - Company brain: `brain-ingest.yml`, `brain-embed.yml`, `brain-daily.yml`
  - UX review and fix proofs: `persona-walkers.yml`, `ux-review-verify.yml`, `ux-digest-audit.yml`, `generate-fix.yml`, `prove-fix.yml`, `sync-vision-scanners.yml`
  - Release and housekeeping: `release.yml`, `slack-commits.yml` (posts each push to main to the commits channel, and the first sentence of each "For Marcus:" line to #release-notes once `SLACK_RELEASE_NOTES_WEBHOOK_URL` is set; skips cleanly without it), `survey-db-sync.yml`

## Environment Configuration

**Development:**

- Required env vars:
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
  - `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY`
  - `RECAPTCHA_SECRET_KEY`
  - `NEXT_PUBLIC_SITE_URL`
- Optional env vars:
  - `RESEND_FROM`, `RESEND_REPLY_TO`
  - `SLACK_CONTACT_WEBHOOK_URL`, `SLACK_SURVEY_WEBHOOK_URL`, `SLACK_PAYMENTS_WEBHOOK_URL`
  - `CONTACT_TO_EMAIL`
- Secrets location: `.env.local` (gitignored)
- Template: `.env.example`

**Staging:**

- Deployed on AWS on every push to the `staging` branch
- Protected by staging login gate

**Production:**

- Secrets management: AWS SSM Parameter Store, one SecureString per key under `/loveiq/prod/app/` (and `/loveiq/staging/app/`)
- Security headers: Configured in `proxy.ts`

## Webhooks & Callbacks

**Incoming:**

Three routes receive them. Each verifies a signature before doing any work, and each
is idempotent on a replay:

- `app/api/stripe/webhook/route.ts` — payment lifecycle, refunds and disputes. Signed
  with `STRIPE_WEBHOOK_SECRET`; a disputed payment re-locks the report.
- `app/api/ses/webhook/route.ts` — email delivery, opens, clicks, bounces and complaints from
  Amazon SES, through SNS; a bounce, a complaint or a refused send suppresses the address. SNS
  message signature, and only `SES_SNS_TOPIC_ARN`'s messages.
- `app/api/slack/events/route.ts` — inbound Slack events for the company brain. Slack
  signing secret plus a workspace check, so another workspace's events are refused.

Also inbound, and checked another way:

- `app/api/cron/*` — scheduled jobs, started by the cron runner on the AWS host. Each checks `Authorization: Bearer ${CRON_SECRET}`.
- `app/api/mcp/route.ts` — the company brain's MCP endpoint, which Claude connects to. Access rules are in [`docs/runbooks/COMPANY_BRAIN.md`](../runbooks/COMPANY_BRAIN.md).

**Outgoing:**

- Slack notifications for survey submissions (`app/api/survey/route.ts`)
- Slack notifications for contact submissions (`app/api/contact/route.ts`)
- Slack notifications for Stripe payments (`app/api/stripe/webhook/route.ts`)
- Stripe API: Checkout sessions and promotion codes (`features/checkout/server/`)
- Amazon SES API: sends from the app and from the scheduled jobs
- GA4 Measurement Protocol: server-side `purchase` (`features/analytics/server/ga4.ts`)
- GitHub API: the hourly workflow dispatch (`app/api/cron/start-github-jobs/route.ts`)

## Third-Party Script CSP

`proxy.ts` builds the Content Security Policy and is the source of truth. It allows, by purpose:

- Google Tag Manager, Google Analytics and Google Ads tags (`googletagmanager.com`, `google-analytics.com`, `doubleclick.net`, `googleadservices.com`)
- reCAPTCHA (`google.com/recaptcha`, `gstatic.com/recaptcha`)
- Microsoft Clarity and Bing (`clarity.ms`, `c.bing.com`)
- Meta and TikTok hosts (`connect.facebook.net`, `analytics.tiktok.com`); no tag for them is in this repo
- Trustpilot (`trustpilot.com`; the widget is off by default)
- Stripe (`js.stripe.com`, `api.stripe.com`, `checkout.stripe.com`, `hooks.stripe.com`)
- Images (`images.unsplash.com`, `flagcdn.com`)

---

_Last updated: 2026-10-27_
_Update when adding/removing external services_
