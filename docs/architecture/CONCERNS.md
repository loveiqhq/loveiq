# Codebase Concerns

> **Last verified:** 2026-03-15 | **Verified against:** implemented features (admin dashboard, Supabase Auth), open issues

**Analysis Date:** 2025-01-14

## Tech Debt

**Email enumeration timing (low priority):**

- Issue: Timing attack could theoretically reveal if email exists in survey submissions
- Files: `app/api/survey/route.ts`
- Current mitigation: Same success response for existing emails
- Impact: Minimal — current mitigation is adequate

## Resolved Items

**Public waitlist surface retired:** RESOLVED (2026-05)

- Was: `/waitlist` page + `/api/waitlist` route still live after the funnel moved to `/survey`
- Fix: Deleted public page, API route, signup email template, and broadcast pipeline; `/waitlist` 301-redirects to `/survey` via `next.config.js`
- `waitlist_user` table preserved (historical data only, no new inserts); the digests' channel figures and the GDPR export and erasure still read it
- Evidence: `next.config.js` redirects block, no `app/waitlist/` or `app/api/waitlist/` directories

**In-memory rate limiting:** RESOLVED (2026-01)

- Was: Rate limiting used in-memory Maps that reset across serverless instances
- Fix: Supabase-backed persistent rate limiting in `shared/http/ratelimit.ts`
- Evidence: `checkRateLimit()` writes to Supabase `rate_limits` table
- Since replaced: rate limits moved to Upstash Redis, then on 6 Dec 2026 to Redis on the AWS hosts (see `ARCHITECTURE.md`)

**Deep relative imports:** RESOLVED (2026-01)

- Was: Import paths like `../../../features/invite/emails/invite` hard to maintain
- Fix: `@/*` path alias configured in `tsconfig.json`
- Evidence: All cross-directory imports use `@/*`, `@shared/*`, `@features/*`

**Generic section naming:** RESOLVED (2026-01)

- Was: Components named `Section05` through `Section12` with no description
- Fix: Renamed to descriptive names: `S01Hero.tsx` through `S15Testimonials.tsx`
- Evidence: `features/landing/ui/S01Hero.tsx` ... `S15Testimonials.tsx`
- Since: those files were the DARK landing arm, retired 2026-06-19 and deleted. The
  live sections are `W*.tsx` under `features/landing/ui/white/`. The entry above is
  kept as the record of what was decided in January, not as a description of the tree.

**Temporary files in root:** RESOLVED (2026-01)

- Was: `tmp_index.css`, `tmp_index.js`, `tmp_loveiq.html` committed
- Fix: Files deleted and patterns added to `.gitignore`

**No CSRF protection:** RESOLVED (2026-01)

- Was: No CSRF token validation on API routes
- Fix: Double-submit cookie pattern in `shared/http/csrf.ts`, verified in all API routes
- Evidence: `verifyCsrfToken()` called in survey + contact + invite route handlers

**No tests:** RESOLVED (2026-02)

- Was: Zero test coverage
- Fix: Vitest unit tests in `__tests__/`, Playwright E2E tests in `e2e/`
- Evidence: `npm test` runs unit tests, `npm run test:e2e` runs Playwright

**No .env.example:** RESOLVED (2026-01)

- Was: No template for required environment variables
- Fix: `.env.example` created with placeholder values

**ffmpeg-static in devDependencies:** RESOLVED (2026-01)

- Was: Unusual dependency with unclear purpose
- Fix: Removed from `package.json`

**No admin dashboard:** RESOLVED (2026-03)

- Was: Cannot view survey submissions or waitlist signups without database access
- Fix: Full admin panel at `/admin/*` with dashboard, submission browser, CSV export, and survey status toggle
- Since 2026-10-16: the admin is AP-Analytics only (`/admin/ap`). The submission browser, CSV export and survey status toggle were removed; closing the survey means setting `survey.status` in the database
- Auth: one team password (since 2026-11-22), checked by Supabase Auth for the team account in the `admin_users` allowlist table
- Evidence: `app/admin/`, `app/api/admin/`, `features/admin/server/`, `features/admin/ui/`

## Known Bugs

**None detected in code review**

- Unit tests (Vitest) and E2E tests (Playwright) provide regression coverage

## Security Considerations

**Hardcoded GA tracking ID:**

- Risk: Google Analytics ID visible in source code
- File: `app/layout.tsx`
- Current mitigation: GA IDs are designed to be public
- Recommendations: Consider moving to environment variable if privacy-sensitive

## Performance Bottlenecks

**None detected:**

- Site is static/marketing focused
- No database-heavy operations
- API routes are simple form handlers

**Potential future concern:**

- If survey submissions grow very large, Supabase REST queries without pagination could slow down
- Currently not an issue for check-existence queries

## Fragile Areas

**Slack notification integration:**

- Why fragile: Webhook URLs can be revoked/changed, no retry logic
- Common failures: Webhook returns non-200, network timeout
- Files: `app/api/survey/route.ts`, `app/api/contact/route.ts`, `app/api/stripe/webhook/route.ts`
- Safe modification: Slack failures are already non-blocking (async, caught)

**CSP header configuration:**

- Why fragile: Adding new third-party scripts requires CSP updates
- Common failures: Scripts blocked silently, features break
- File: `proxy.ts`
- Safe modification: Test thoroughly in dev before deploy

## Scaling Limits

**Database (RDS PostgreSQL):**

- Current capacity: production runs on a `t4g.small` instance with 20 GB of storage that
  grows by itself up to 100 GB; staging on a `t4g.micro`, 20 GB up to 50 GB
  (`infra/lib/config.ts`). On Supabase the volume measured 8.35 GB on 2026-09-06; see the
  storage note in `docs/runbooks/COMPANY_BRAIN.md`.
- Limit: instance memory and CPU, connections, database size
- Symptoms at limit: slow queries, 503 from PostgREST, insert failures
- Scaling path: raise `dbInstanceClass` or `dbMaxAllocatedStorageGb` in `infra/lib/config.ts` and deploy the stack

**Amazon SES quota:**

- Current capacity: the account's daily sending quota and maximum send rate (SES console, account dashboard)
- Limit: Daily email quota and sends per second
- Symptoms at limit: sends refused as throttled; the senders retry them on their next run
- Scaling path: request a higher quota in the SES console

## Dependencies at Risk

**Zod 4.x:**

- Risk: Major version bump may have breaking changes
- File: `package.json` shows `^4.3.4`
- Impact: Schema validation core to API routes
- Recommendations: Review Zod changelog if updating

## Missing Critical Features

**No end-user authentication:**

- Problem: Cannot identify returning users across sessions
- Current workaround: Email-based identification on survey submission only
- Blocks: Member area, personalized content
- Implementation complexity: Medium (Supabase Auth available)
- Note: Admin panel has authentication via Supabase Auth: the team password since 2026-11-22, magic links before (see resolved item below)

**No email verification:**

- Problem: Survey signups not verified (fake emails possible)
- Current workaround: None
- Blocks: Clean email list for launches
- Implementation complexity: Low (add verification flow)

## Documentation Gaps

**None critical** — `CLAUDE.md`, `docs/runbooks/SECURITY.md`, `docs/runbooks/DEVELOPMENT.md`, `CONTRIBUTING.md`, and `docs/api.md` cover the main areas.

---

_Concerns audit: 2025-01-14_
_Last updated: 2026-03-15_
_Update as issues are fixed or new ones discovered_
