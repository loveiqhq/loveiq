# FILE_INDEX.md — Task-Based File Lookup

> Find the right file in one step: pick your task, find the file.

---

## Forms & User Input

| Task                        | Files                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| Contact form UI             | `features/about/ui/ContactSection.tsx` (embedded in About page)                               |
| Contact form API endpoint   | `app/api/contact/route.ts`                                                                    |
| Survey UI & question flow   | `features/survey/ui/SurveyEngine.tsx`, `features/survey/ui/SurveyPage.tsx`                    |
| Survey completion wizard    | `features/survey/ui/PreReportWizard.tsx`                                                      |
| Survey confirmation UI      | `features/survey/ui/SurveyConfirmation.tsx`                                                   |
| Survey question types       | `features/survey/ui/questions/*.tsx` (SingleChoice, Scale, MultipleChoice, etc.)              |
| Survey submission logic     | `features/survey/ui/hooks/useSubmitSurvey.ts`                                                 |
| Survey API endpoint         | `app/api/survey/route.ts`                                                                     |
| Survey behavioral tracking  | `features/survey/ui/hooks/useSurveyTracking.ts`, `app/api/survey-tracking/route.ts`           |
| Survey answer state         | `features/survey/ui/hooks/useSurveyState.ts`                                                  |
| Survey questions data       | `data/survey-data.ts` (compiled from `data/survey-source.csv` via `scripts/update-survey.js`) |
| Country dropdown data       | `data/countries.ts`                                                                           |
| Invite email sending        | `app/api/invite/route.ts`                                                                     |
| Invite share tracking       | `app/api/invite-tracking/route.ts`                                                            |
| Survey partial save (draft) | `app/api/survey-partial/route.ts`                                                             |

## Scoring Engine

| Task                      | Files                                                        |
| ------------------------- | ------------------------------------------------------------ |
| Scoring algorithm         | `features/scoring/logic/engine.ts`                           |
| Scoring types             | `features/scoring/logic/types.ts`                            |
| Scoring config loader     | `features/scoring/logic/config.ts`                           |
| Scoring public API        | `features/scoring/logic/index.ts`                            |
| Scoring config data       | `data/scoring-config.ts` (auto-generated — do not hand-edit) |
| Scoring config CSVs       | `data/scoring-config/*.csv` (12 source files)                |
| Regenerate scoring config | `node scripts/update-scoring-config.js`                      |
| Scoring DB migration      | `supabase/migrations/20260310164528_scoring_result.sql`      |

## Security

| Task                     | Files                                |
| ------------------------ | ------------------------------------ |
| CSRF server verification | `shared/http/csrf.ts`                |
| CSRF client token reader | `shared/http/csrf-client.ts`         |
| Rate limiting            | `shared/http/ratelimit.ts`           |
| CSP headers / middleware | `proxy.ts`                           |
| CSRF cookie setup        | `proxy.ts` (generates + sets cookie) |
| Security documentation   | `docs/runbooks/SECURITY.md`          |
| Somebody leaves the team | `scripts/leaver-checklist.ts`        |
| Security checklist       | `.github/SECURITY_CHECKLIST.md`      |
| Incident response        | `.github/INCIDENT_RESPONSE_AGENT.md` |

## Admin Panel

> Since 16 Oct 2026 the admin is AP-Analytics only (`/admin/ap`).

| Task                                     | Files                                                                                                                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin route router                       | `docs/admin/AGENT_README.md`, `docs/admin/domains/AGENT_README.md`                                                                                                      |
| AP-Analytics pages and shell             | `docs/admin-dashboard.md`, `app/admin/ap/**`, `features/admin/ui/ap/**`, `features/admin/ui/ap/nav.ts`                                                                  |
| AP-Analytics figures and API             | `features/admin/server/ap/**`, `app/api/admin/ap/**`, `docs/admin-api.md`                                                                                               |
| One submission, GDPR, closing the survey | `docs/admin/domains/submissions.md`, `app/api/admin/submissions/[id]/route.ts`, `app/api/admin/data-subject/route.ts`                                                   |
| Admin area indexes                       | `app/admin/AGENT_README.md`, `app/api/admin/AGENT_README.md`, `features/admin/ui/AGENT_README.md`, `features/admin/server/AGENT_README.md`                              |
| Admin auth entrypoints                   | `features/admin/ui/AdminLoginForm.tsx`, `app/admin/login/page.tsx`, `app/api/admin/login/route.ts`, `app/api/admin/logout/route.ts`, `app/admin/auth/callback/route.ts` |

## Landing Page

> The landing page is Marcus's new pain-point page at `features/landing/ui/painpoint/`
> (`pain_point_c`: Q10003, the privacy line under the film), the winner of round 4's 50/50 test
> (`shared/experiments/landingVariant.ts`, ended `LANDING_PAIN_POINT_C_LAST_DAY`) against the white
> design at `features/landing/ui/white/` with the presenter video in the hero (`video`, still
> rendered for `?variant=video`); B (`pain_point`) was paused on 2026-11-26. Round 3's question-card page (`white_card`) still renders for
> `?variant=white_card`. `features/landing/ui/white-v1/` is the white landing from before the
> 2026-08-10 rebuild, round 2's retired arm (round 1, white-vs-dark, concluded
> 2026-06-19 and the dark sections were deleted). `S06Archetypes.tsx`
> is kept outside `white/` because `WArchetypeCards` imports its `ArchetypeCard` +
> `archetypes`. `FooterSection`/`ScrollAnimator`/`NavSection` are shared with other routes.

| Task                     | Files                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Skip the landing page    | `proxy.ts` (`resolveLandingVariant`), `shared/experiments/landingVariant.ts`, switch `landing_skip_test`; its logo: `features/survey/ui/SurveyGuide.tsx`       |
| Landing page composition | `features/landing/ui/white/LandingPageWhite.tsx` (arm A), `features/landing/ui/painpoint/LandingPagePainPoint.tsx` (arm B)                                     |
| New page (arm B)         | `features/landing/ui/painpoint/` (`P*.tsx`; copy `painPointContent.ts`, classes `ppStyles.ts`, button `PCta.tsx`; image `public/images/painpoint/`)            |
| Shared landing logic     | `features/landing/logic/landingPick.ts` (question 1's pick), `liveTakers.ts` (the live number), `faqHash.ts` (`faq_expanded`'s key)                            |
| Navigation               | `features/landing/ui/white/WNavSection.tsx`                                                                                                                    |
| Footer                   | `features/landing/ui/white/WFooterSection.tsx`                                                                                                                 |
| Scroll animations        | `features/landing/ui/ScrollAnimator.tsx`                                                                                                                       |
| Hero section             | `features/landing/ui/white/WHero.tsx`                                                                                                                          |
| Question-1 widget        | `features/landing/ui/white/WQuestionCard.tsx` (hero + closing CTA)                                                                                             |
| Hero video (arm B)       | `features/landing/ui/white/WHeroVideo.tsx` (files: `public/videos/white/`, poster `public/images/white/emma-poster.*.jpg`)                                     |
| Trust strip              | `features/landing/ui/white/WTrustStrip.tsx`                                                                                                                    |
| What you'll find out     | `features/landing/ui/white/WDiscover.tsx`                                                                                                                      |
| The language / vocab     | `features/landing/ui/white/WVocab.tsx`                                                                                                                         |
| Free vs locked teaser    | `features/landing/ui/white/WFindOut.tsx`                                                                                                                       |
| Why it matters (stats)   | `features/landing/ui/white/WWowStats.tsx`                                                                                                                      |
| Locked result teaser     | `features/landing/ui/white/WResultTeaser.tsx`                                                                                                                  |
| Archetypes               | `features/landing/ui/white/WArchetypeCards.tsx`, `S06Archetypes.tsx` (data)                                                                                    |
| Foundation / board       | `features/landing/ui/white/WFoundation.tsx`                                                                                                                    |
| Email-capture band       | `features/landing/ui/white/WCapBand.tsx` (API: `app/api/test-link/route.ts`)                                                                                   |
| FAQ                      | `features/landing/ui/white/WFAQ.tsx` (data: `data/faqs.ts`)                                                                                                    |
| CTA                      | `features/landing/ui/white/WCTA.tsx`                                                                                                                           |
| Sticky bottom CTA        | `features/landing/ui/white/WStickyBar.tsx`                                                                                                                     |
| Testimonials             | `features/landing/ui/white/WTestimonials.tsx`                                                                                                                  |
| Off-page (kept, unused)  | `WHowItWorks`, `WPerfectFor`, `WProblemValue`, `WArchetypes`, `WReportPreview`, `WAcademicBoard`, `WGlossary`, `WTrustRow`, `WInlineCTA`, `WHeroConstellation` |

## Pay to Start

| Task                                   | Files                                                                                                                                               |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assessment page (`/sexual-archetype`)  | `app/sexual-archetype/page.tsx`, `features/pay-to-start/ui/landing/PayToStartLanding.tsx`                                                           |
| Initial report's page (EUR 1.99)       | `app/sexual-archetype/initial/page.tsx`, `PTS_INITIAL` in `features/pay-to-start/ui/landing/payToStartContent.ts`                                   |
| Its copy, verbatim from Figma          | `features/pay-to-start/ui/landing/payToStartContent.ts`                                                                                             |
| Its header (the site's own nav)        | `features/pay-to-start/ui/landing/PtsHeader.tsx`, `features/landing/ui/white/WNavSection.tsx`                                                       |
| Its buttons' checkout                  | `features/pay-to-start/ui/landing/PtsCheckout.tsx`, `app/api/stripe/pay-to-start/route.ts`, `features/pay-to-start/server/checkout.ts`              |
| Checkout status page                   | `app/sexual-archetype/checkout/page.tsx`, `features/pay-to-start/ui/status/PayToStartStatusPage.tsx`, `app/api/stripe/pay-to-start/status/route.ts` |
| Confirmation email + continue link     | `features/pay-to-start/server/emails/confirmation.ts`, `app/sexual-archetype/continue/route.ts`, `features/pay-to-start/server/reportLink.ts`       |
| Entitlement store                      | `features/pay-to-start/server/entitlement.ts`, `supabase/migrations/20261018120000_pay_to_start_entitlement.sql`                                    |
| Payment confirmation + sweep           | `features/pay-to-start/server/confirm.ts`, `features/checkout/server/fulfillment.ts`, `features/pay-to-start/server/sweep.ts`                       |
| Survey claim                           | `features/pay-to-start/server/claim.ts`, `app/api/survey/route.ts`                                                                                  |
| Price setting                          | `features/pay-to-start/server/offer.ts`, `features/pay-to-start/logic/offer.ts`                                                                     |
| Initial unlock and its €10 credit      | `features/report/logic/initialUnlock.ts`, `features/pricing/logic/reportPricing.ts`, `app/api/report/route.ts`                                      |
| Kept out of the free funnel's readouts | `supabase/migrations/20261018130000_pay_to_start_out_of_free_funnel_readouts.sql`, `features/admin/server/experiment-readouts.ts`                   |
| Retired: both pages go to the survey   | `proxy.ts` (`PAY_TO_START_OFFER_PAGES`, while `pay_to_start_checkout` is off)                                                                       |
| Runbook                                | `docs/runbooks/PAY_TO_START.md`                                                                                                                     |

## Pre-Unlock (the EUR 1.99 gate)

| Task                                                        | Files                                                                                                                              |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Who meets the gate                                          | `features/report/logic/initialUnlockGate.ts`, `features/report/server/initialUnlockGate.ts`, `app/api/report/route.ts`             |
| Cohort and first-view stamps, flags                         | `features/report/server/initialGateState.ts`, `supabase/migrations/20261020090000_initial_unlock_gate.sql`                         |
| The gate page                                               | `features/report/ui/gate/`, `features/report/ui/ReportPage.tsx`, `features/report/ui/hooks/useReportData.ts`                       |
| The EUR 1.99 checkout and its return                        | `app/api/stripe/initial-unlock/route.ts`, `features/checkout/server/fulfillment.ts`, `features/checkout/ui/CheckoutReturnPage.tsx` |
| E06 and E07                                                 | `features/report/server/emails/initial-unlock.ts`, `features/report/server/emails/initial-unlock-gift.ts`                          |
| The day-1 gift and its holdout                              | `app/api/cron/initial-unlock-gift/route.ts`, `features/report/server/initialUnlockGift.ts`, `shared/experiments/initialGiftArm.ts` |
| Pricing for the gate's readers (A3, the EUR 10 on the line) | `features/pricing/logic/reportPricing.ts`, `app/api/stripe/checkout-session/route.ts`                                              |
| The success KPI                                             | `features/admin/server/ap/focus.ts`, `features/admin/server/ap/payment.ts`, `features/admin/server/ap/landing.ts`                  |
| Runbook                                                     | `docs/runbooks/PRE_UNLOCK.md`                                                                                                      |

## About Page

| Task                   | Files                                          |
| ---------------------- | ---------------------------------------------- |
| About page composition | `features/about/ui/AboutPage.tsx`              |
| About navigation       | `features/landing/ui/white/WNavSection.tsx`    |
| About hero             | `features/about/ui/HeroSection.tsx`            |
| Challenge & Vision     | `features/about/ui/ChallengeVisionSection.tsx` |
| Solution               | `features/about/ui/SolutionSection.tsx`        |
| Process                | `features/about/ui/ProcessSection.tsx`         |
| Team                   | `features/about/ui/TeamSection.tsx`            |
| Publications           | `features/about/ui/PublicationsSection.tsx`    |
| Contact form           | `features/about/ui/ContactSection.tsx`         |

## Styling

| Task                                  | Files                |
| ------------------------------------- | -------------------- |
| CSS custom properties / design tokens | `app/globals.css`    |
| Tailwind config (extends tokens)      | `tailwind.config.js` |

## Email Templates

| Task                          | Files                                                              |
| ----------------------------- | ------------------------------------------------------------------ |
| Admin sign-in (team password) | `app/api/admin/login/route.ts`, `features/admin/server/sign-in.ts` |
| Invite email template         | `features/invite/emails/invite.ts`                                 |

## Newsletter

| Task                                                            | Files                                                                                                                                                                                                         |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The six emails' words                                           | `features/newsletter/emails/series.ts`                                                                                                                                                                        |
| Their design blocks (Mark's component library)                  | `features/newsletter/emails/kit.ts`                                                                                                                                                                           |
| The emails' order, switches, stage tags and backlog batch sizes | `features/newsletter/logic/catalog.ts`                                                                                                                                                                        |
| When each email goes (Tuesdays, in the reader's own time zone)  | `features/newsletter/logic/schedule.ts`, `features/newsletter/logic/time-zone.ts`                                                                                                                             |
| The job: enrol, then send                                       | `app/api/cron/newsletter/route.ts`, `features/newsletter/server/run.ts`                                                                                                                                       |
| The preferences page (topics, pause, unsubscribe, undo)         | `app/email-preferences/page.tsx`, `features/newsletter/ui/EmailPreferences.tsx`, `app/api/email-preferences/route.ts`, `app/api/email-preferences/open/route.ts`, `features/newsletter/server/preferences.ts` |
| Link tags, and the main and other click counts                  | `features/newsletter/logic/links.ts`, `shared/emails/events.ts`                                                                                                                                               |
| Tables, switches and AP-Analytics' numbers                      | `supabase/migrations/20261204150000_newsletter.sql`                                                                                                                                                           |
| Rules, and the checklist before a switch goes on                | `features/newsletter/AGENT_README.md`                                                                                                                                                                         |

## Glossary

| Task                | Files                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| Glossary data       | `data/glossary-data.ts` (edited directly; checked by `__tests__/app/glossary-integrity.test.ts`) |
| Glossary index page | `features/glossary/ui/GlossaryPage.tsx`                                                          |
| Glossary term page  | `features/glossary/ui/GlossaryTermPage.tsx`                                                      |
| Glossary navigation | shared white nav `features/landing/ui/white/WNavSection.tsx`                                     |

## Database

| Task                               | Files                                      |
| ---------------------------------- | ------------------------------------------ |
| Supabase migrations                | `supabase/migrations/*.sql`                |
| Supabase middleware client         | `shared/auth/supabase-middleware.ts`       |
| Supabase admin server client       | `features/admin/server/supabase-server.ts` |
| Supabase admin REST helper         | `features/admin/server/supabase.ts`        |
| Restore the database from a backup | `docs/runbooks/DISASTER_RECOVERY.md` (§1)  |

## Mira (AI coach, beta)

| Task                                 | Files                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Change what Mira says or may not say | `features/mira/content/system-prompt.ts`, `features/mira/content/mira-config.json`                                                                                             |
| The body confidence guide            | `features/mira/content/guide.ts`, `app/mira/guide/`                                                                                                                            |
| Add or fix an evidence card          | `features/mira/content/evidence-cards.json`, `features/mira/server/cards.ts`                                                                                                   |
| Support lines by country             | `features/mira/content/crisis-lines.json`, `features/mira/server/crisis.ts`                                                                                                    |
| Free replies, model, consent version | `features/mira/server/config.ts`                                                                                                                                               |
| Daily nudge emails and unsubscribe   | `features/mira/server/nudges.ts`, `features/mira/server/nudge-prefs.ts`, `features/mira/content/nudges.json`, `app/api/cron/mira-nudges/`, `app/mira/nudges/`                  |
| 12-month memory limit                | `app/api/cron/mira-memory/`, `supabase/migrations/20261118210000_mira_nudges_and_memory.sql`                                                                                   |
| The chat, sign-up, home, settings    | `features/mira/ui/`, `app/mira/`                                                                                                                                               |
| Mira's API routes                    | `app/api/mira/`                                                                                                                                                                |
| Mira's tables                        | `supabase/migrations/20261118120000_mira_mvp.sql`, `supabase/migrations/20261118130000_mira_sign_in_code.sql`, `supabase/migrations/20261118210000_mira_nudges_and_memory.sql` |

## Company Brain

| Task                            | Files                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Ask a question (answer core)    | `features/brain/server/answer.ts`                                                                                        |
| Change retrieval / ranking      | `features/brain/server/retrieve.ts`, `supabase/migrations/*brain_search*`                                                |
| Swap the language model         | `features/brain/server/llm.ts` (`BRAIN_LLM_BASE_URL`, `BRAIN_LLM_MODEL`)                                                 |
| Slack front door                | `app/api/slack/events/route.ts`, `features/brain/server/slack.ts`                                                        |
| Nightly ingest (Notion/GA4/GSC) | `app/api/cron/brain-ingest/route.ts`, `features/brain/server/ingest/`                                                    |
| Connect Claude (MCP server)     | `app/api/mcp/route.ts` (`LOVEIQ_MCP_TOKEN`)                                                                              |
| Jarvis sign-in (per person)     | `features/brain/server/sign-in.ts`, `features/brain/server/connect.ts`, `app/jarvis/connect/page.tsx`, `app/api/jarvis/` |
| Notion board + pages ingest     | `features/brain/server/ingest/notion.ts` (`NOTION_TOKEN`)                                                                |
| Refuse to index a credential    | `features/brain/server/ingest/upsert.ts` (`credentialKind`)                                                              |
| Operator runbook                | `docs/runbooks/COMPANY_BRAIN.md`                                                                                         |
| Docs + commits ingest           | `scripts/brain-ingest-repo.mjs`, `.github/workflows/brain-ingest.yml`                                                    |
| Business-number chunks          | `features/brain/server/ingest/analytics.ts`, `supabase/migrations/*rollup*`                                              |
| Ask from the CLI                | `scripts/brain-ask.ts`                                                                                                   |
| Adversarial question battery    | `scripts/brain-battery.ts`                                                                                               |

## Funding Radar

| Task                                 | Files                                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| How it works, rules, by-hand jobs    | `features/funding/AGENT_README.md`                                                                                      |
| Nightly scout (leads, plans, passes) | `app/api/cron/brain-funding/route.ts`, `features/funding/server/scout.ts`, `.../collect.ts`                             |
| What the scout is told, and parsing  | `features/funding/logic/scout.ts`                                                                                       |
| Merge findings, same-programme rules | `features/funding/logic/merge.ts`                                                                                       |
| Hourly Sheet + Notion sync, emails   | `app/api/cron/funding-sync/route.ts`, `features/funding/server/sync.ts`                                                 |
| Sheet columns and views              | `features/funding/logic/sheet.ts`, `features/funding/server/sheet-api.ts`                                               |
| Notion Funding Tracker mapping       | `features/funding/logic/notion-map.ts`                                                                                  |
| Ajna's edits from both surfaces      | `features/funding/logic/human.ts`                                                                                       |
| Email rules and copy                 | `features/funding/logic/alerts.ts`, `features/funding/logic/emails.ts`                                                  |
| Setup, seed, link, preview           | `scripts/funding-admin.ts`                                                                                              |
| Funders' feeds, pages, newsletters   | `features/funding/logic/sources.ts`, `features/funding/server/collect.ts`                                               |
| Coverage grid, context step, audit   | `features/funding/logic/scout.ts`, `app/api/cron/brain-funding-audit/route.ts`                                          |
| Calendar feed for Ajna               | `app/api/funding/calendar/route.ts`, `features/funding/logic/calendar.ts`                                               |
| Pages to check by hand               | `features/funding/logic/manual.ts`, `features/funding/logic/sources.ts` (`classifyBlock`)                               |
| Funders' replies from the mail       | `features/funding/logic/outcomes.ts`, `features/funding/server/scout.ts` (`runReplies`)                                 |
| Best value, unlocks, results         | `features/funding/logic/insights.ts`                                                                                    |
| Relevance review, Ruled out          | `features/funding/logic/review.ts`, `features/funding/logic/types.ts` (`isRuledOut`)                                    |
| First drafts of applications         | `features/funding/logic/draft.ts`, `features/funding/server/scout.ts` (`runDrafts`)                                     |
| Tables                               | `supabase/migrations/20261128220000_funding_radar.sql`, `supabase/migrations/20261129010000_funding_radar_coverage.sql` |

## Testing

| Task                                      | Files                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------- |
| Unit test config                          | `vitest.config.ts`                                                                    |
| Unit test setup                           | `__tests__/setup.ts`                                                                  |
| Unit tests                                | colocated `*/tests/` + `__tests__/` (see `__tests__/AGENT_README.md`)                 |
| E2E test config                           | `playwright.config.ts`                                                                |
| E2E tests                                 | `e2e/*.spec.ts`                                                                       |
| Device probes (real finger, real browser) | `scripts/probes/` — read its `README.md` first: exit 0/1/3 contract and the trap list |
| Verify an AI UX finding                   | `scripts/verify-ux-findings.mjs` (maps a finding to a criterion, runs its probe)      |
| UX review criteria                        | `.agents/skills/replay-triage/references/review-protocol.md`                          |
| UX review benchmark                       | `scripts/replay-bench/` — fixtures, scorer, committed `results/`                      |
| UX review triage workflow                 | `.agents/skills/replay-triage/SKILL.md`                                               |
| PostHog scanner prompts                   | `features/ux-review/server/scanners.ts` (see `features/ux-review/AGENT_README.md`)    |

## CI/CD & Infrastructure

| Task                                     | Files                                                          |
| ---------------------------------------- | -------------------------------------------------------------- |
| CI pipeline (build + lint + test)        | `.github/workflows/ci.yml`                                     |
| Security scanning                        | `.github/workflows/security.yml`                               |
| CodeQL analysis                          | `.github/workflows/codeql.yml`                                 |
| Health monitoring                        | `.github/workflows/health-monitor.yml`                         |
| Lighthouse CI                            | `.github/workflows/lighthouse.yml`                             |
| Load testing                             | `.github/workflows/load-test.yml`                              |
| Release workflow                         | `.github/workflows/release.yml`                                |
| Documentation truth validation           | `.github/workflows/docs-truth.yml`                             |
| Commit Slack notifications               | `.github/workflows/slack-commits.yml`                          |
| Visual regression testing                | `.github/workflows/visual-regression.yml`                      |
| Weekly database backup (S3, Object Lock) | `.github/workflows/db-backup.yml`, `infra/lib/backup-stack.ts` |

## Miscellaneous

| Task                   | Files                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------- |
| Staging login gate     | `features/staging/ui/StagingLoginForm.tsx`, `app/api/staging-login/route.ts`        |
| 404 page               | `features/not-found/ui/NotFoundPage.tsx`                                            |
| Trust Zone page        | `features/trust-zone/ui/TrustZonePage.tsx`                                          |
| Legal page navigation  | `features/landing/ui/white/WNavSection.tsx`                                         |
| Analytics helpers      | `features/analytics/client.ts`                                                      |
| Structured logging     | `shared/observability/logger.ts`                                                    |
| Circuit breaker        | `shared/http/circuit-breaker.ts`                                                    |
| Fetch with timeout     | `shared/http/fetch-with-timeout.ts`                                                 |
| reCAPTCHA check        | `shared/http/recaptcha.ts`                                                          |
| UTM parameter handling | `shared/url/utm.ts`                                                                 |
| Nonce provider (CSP)   | `shared/ui/NonceProvider.tsx`                                                       |
| Hydration marker       | `shared/ui/HydrationMarker.tsx`                                                     |
| Smooth scroll          | `shared/ui/SmoothScroll.tsx`                                                        |
| Report guided tour     | `features/report/ui/v3/V4GuidedTour.tsx`, `features/report/logic/guidedTour.ts`     |
| Favicon / icons        | `public/favicon.svg`, `public/apple-touch-icon.png`, `public/images/LoveiqLogo.svg` |

## Documentation

| Task                       | Files                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Public API docs            | `docs/api.md`, `app/api/**/route.ts` outside `app/api/admin/**`                                                                                                    |
| Survey flow docs           | `docs/survey.md`, `app/survey/page.tsx`, `features/survey/ui/**`, `app/api/survey/route.ts`, `app/api/survey-partial/route.ts`, `app/api/survey-tracking/route.ts` |
| Admin domain router        | `docs/admin/AGENT_README.md`, `docs/admin/domains/AGENT_README.md`                                                                                                 |
| Admin API docs             | `docs/admin-api.md`, `app/api/admin/**/route.ts`, `features/admin/server/roles.ts`                                                                                 |
| Admin shell/dashboard docs | `docs/admin-dashboard.md`, `app/admin/**`, `features/admin/ui/**`, `next.config.js`                                                                                |
| Pinned versions            | `docs/versions.md`, `package.json`, `.github/workflows/ci.yml`                                                                                                     |
| Doc inventory              | `docs/doc-inventory.md`, `.github/CODEOWNERS`                                                                                                                      |
| Documentation ledger       | `docs/knowledge-ledger.md`                                                                                                                                         |
| Docs truth automation      | `scripts/check-docs-truth.mjs`, `.github/workflows/docs-truth.yml`                                                                                                 |
| Docs impact PR gate        | `scripts/check-docs-impact.sh`, `.github/workflows/ci.yml`, `.github/pull_request_template.md`                                                                     |
