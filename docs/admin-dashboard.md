# Admin Pages and Shell

> Owner: CODEOWNERS default
> Last verified: 2026-10-16
> Verified against: `app/admin/**`, `features/admin/ui/**`, `next.config.js`, `proxy.ts`, `features/admin/server/auth.ts`, `features/admin/server/roles.ts`
> Canonical source: Product-surface reference for the `/admin` pages and their shell; route contracts live in [admin-api.md](admin-api.md).

Since 16 Oct 2026 the admin is AP-Analytics only (owner decision). The old dark shell
(sidebar, header, command palette) and its pages were removed: Overview (`/admin`), Core
KPIs, Data Explorer, User Journey, Funnels & Cohorts, Answer Explorer, Submissions (list,
detail, compare, partial drafts) and Survey Status, along with older dashboards nothing
rendered any more, such as the Command Center. `/admin` and those pages' old addresses
redirect to `/admin/ap` (`next.config.js`, not permanent).

For fastest cross-root lookup, start with [docs/admin/AGENT_README.md](admin/AGENT_README.md).

## Access Model

- Sign-in is by one team password (since 22 Nov 2026), as on staging's `/login`. [`/admin/login`](../app/admin/login/page.tsx) renders [`AdminLoginForm`](../features/admin/ui/AdminLoginForm.tsx) in AP's light design and posts to [`POST /api/admin/login`](admin-api.md#sign-in-gdpr-submissions-and-kill-switch), where Supabase Auth checks it as the password of the team account (`ap-team@loveiq.org`, an admin in `admin_users`). Everyone signed in is that account: roles, the audit log and saved filters are its. A sign-in never ends the other sessions.
- An operator's one-time link (minted with the service key, never emailed) opens [`/admin/auth/callback`](../app/admin/auth/callback/route.ts), which sets the session and lands on `/admin/ap`.
- `proxy.ts` sends a signed-out visitor to `/admin/login`, and after 30 minutes without activity to `/admin/login?error=idle_timeout`, where the form says why.
- API routes check the session again through [`verifyAdminSession()`](../features/admin/server/auth.ts) and map the email to its role in `admin_users`. The role hierarchy lives in [`features/admin/server/roles.ts`](../features/admin/server/roles.ts): `viewer`, `editor`, `admin`.
- "Sign out" in AP's sidebar posts to [`/api/admin/logout`](../app/api/admin/logout/route.ts) with a CSRF token, then returns to `/admin/login`.

## Shell

| Layer        | Backing file(s)                                                                                                                                | Notes                                                                                                                                                                                                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Admin layout | [`app/admin/layout.tsx`](../app/admin/layout.tsx)                                                                                              | Draws nothing. It identifies the signed-in admin to PostHog from the `admin_posthog_distinct_id` cookie the callback sets.                                                                                                                                                                       |
| AP shell     | [`app/admin/ap/layout.tsx`](../app/admin/ap/layout.tsx), [`features/admin/ui/ap/ApShell.tsx`](../features/admin/ui/ap/ApShell.tsx)             | The light frame around every `/admin/ap` page. It reads who is signed in and how fresh the sources are (`/api/admin/ap/status`). The page starts at the sidebar and takes the whole width, with no maximum (Marcus, 10 and 11 Nov 2026), where the design's boards draw a centred 1160px column. |
| Sidebar      | [`features/admin/ui/ap/ApSidebar.tsx`](../features/admin/ui/ap/ApSidebar.tsx), [`features/admin/ui/ap/nav.ts`](../features/admin/ui/ap/nav.ts) | The page list (`NAV`), the active link and "Sign out". Links between report pages keep the filters.                                                                                                                                                                                              |
| Filter bar   | [`features/admin/ui/ap/ApFilterBar.tsx`](../features/admin/ui/ap/ApFilterBar.tsx)                                                              | Period and narrowing on the report pages, with saved filters (`/api/admin/ap/saved-filters`).                                                                                                                                                                                                    |
| Error box    | [`features/admin/ui/DashboardErrorBoundary.tsx`](../features/admin/ui/DashboardErrorBoundary.tsx)                                              | Wraps each page, so one failing page shows its own error in AP's colors instead of blanking the app.                                                                                                                                                                                             |

## Pages

| Page                   | Route                                    | Component                                                              | Feed                                                                              |
| ---------------------- | ---------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Dashboard              | `/admin/ap`                              | [`ApFocus.tsx`](../features/admin/ui/ap/ApFocus.tsx)                   | `GET /api/admin/ap/focus`                                                         |
| Emails (every email)   | `/admin/ap/emails`                       | [`ApEmails.tsx`](../features/admin/ui/ap/ApEmails.tsx)                 | `GET /api/admin/ap/emails?scope=overall`                                          |
| Assessment A dashboard | `/admin/ap/assessment-a`                 | [`ApDashboard.tsx`](../features/admin/ui/ap/ApDashboard.tsx)           | `GET /api/admin/ap/assessment`                                                    |
| Traffic                | `/admin/ap/assessment-a/traffic`         | [`ApTraffic.tsx`](../features/admin/ui/ap/ApTraffic.tsx)               | `GET /api/admin/ap/traffic`                                                       |
| Landing page           | `/admin/ap/assessment-a/landing`         | [`ApLanding.tsx`](../features/admin/ui/ap/ApLanding.tsx)               | `GET /api/admin/ap/landing` (the sidebar's "Assessment page" is a section of it)  |
| Survey                 | `/admin/ap/assessment-a/survey`          | [`ApSurvey.tsx`](../features/admin/ui/ap/ApSurvey.tsx)                 | `GET /api/admin/ap/survey`, `GET /api/admin/ap/survey/answers`                    |
| Report                 | `/admin/ap/assessment-a/report`          | [`ApReport.tsx`](../features/admin/ui/ap/ApReport.tsx)                 | `GET /api/admin/ap/report`                                                        |
| Payment                | `/admin/ap/assessment-a/payment`         | [`ApPayment.tsx`](../features/admin/ui/ap/ApPayment.tsx)               | `GET /api/admin/ap/payment`                                                       |
| Funnel and paywall     | `/admin/ap/assessment-a/pay-to-start`    | [`ApPayToStart.tsx`](../features/admin/ui/ap/ApPayToStart.tsx)         | `GET /api/admin/ap/pay-to-start`                                                  |
| Unlock feedback        | `/admin/ap/assessment-a/unlock-feedback` | [`ApUnlockFeedback.tsx`](../features/admin/ui/ap/ApUnlockFeedback.tsx) | `GET /api/admin/ap/unlock-feedback`                                               |
| Mira (beta)            | `/admin/ap/mira`                         | [`ApMira.tsx`](../features/admin/ui/ap/ApMira.tsx)                     | `GET /api/admin/ap/mira`                                                          |
| Emails (Assessment A)  | `/admin/ap/assessment-a/emails`          | [`ApEmails.tsx`](../features/admin/ui/ap/ApEmails.tsx)                 | `GET /api/admin/ap/emails?scope=assessment`                                       |
| Catalog (data sources) | `/admin/ap/sources`                      | [`ApSources.tsx`](../features/admin/ui/ap/ApSources.tsx)               | `GET`/`PUT /api/admin/ap/catalog`, `GET /api/admin/ap/catalog/rows`               |
| Raw data explorer      | `/admin/ap/explorer`                     | [`ApExplorer.tsx`](../features/admin/ui/ap/ApExplorer.tsx)             | `GET /api/admin/ap/explorer`, `POST /api/admin/ap/explorer/unlock`, saved filters |

Funnel and paywall is the Pay to start page, renamed by Marcus on 19 Nov 2026 when pay to start
was paused. The running paywall test (#11) sits on top, with the same readout as Payment's. Under
it, the free funnel before the paywall (1–22 Oct 2026, whatever the range) and the €1.99 page's
funnel over the range: each funnel's steps as funnel bands, with the market's reference rate
beside ours where a source exists (named under the cards), its money with profit per paying
customer and per survey completion (Traffic's formula), and an info card on every figure. The
pay-to-start funnels are still built (`payToStartFor`) for the Dashboard and Landing.

Survey shows Mark's sheets between the questions (his Survey copy board, 17–18 Nov 2026): a
Sheets section above the demographics, each sheet's row in the question funnel (in survey order),
and numbered pins on the time and drop-out charts. Their figures come from the sheets' own PostHog
events (`survey_sheet_shown`, `survey_sheet_closed`), sent by every browser that doesn't block
PostHog. The opt-in's "Sure you want to miss out?" sheet is the seventh (since 25 Nov 2026), from
its own events (`survey_optin_sheet_shown`, `survey_optin_sheet_closed`, whose `outcome` `yes` is
its tap). The page's CSV carries the Sheets table too, one per question order in the range. The
question funnel sorts by two columns, and Question detail has a question dropdown.
Landing's pay-to-start table counts "Started survey" from `prepaid_report_access.survey_started_at`,
recorded from 28 Oct 2026. Landing ends with the Cookie banner section: loveiq.org's answers to our
own cookie banner from 4 Dec 2026 (`ap_cookie_consent`), each browser's first answer by its choice
and what it allowed, and the later changes made in Cookie settings. Above them, its reach from
PostHog (since the afternoon of 4 Dec 2026): the people who saw the banner (`consent_banner_shown`,
once per page load before an answer) and the shares of them who answered it and who chose Accept
all (`consent_banner_answer`, its `choice`). Traffic shows each search ad
as searchers see it, with its keywords' spend, cost per survey, payment rate and revenue per survey.

Traffic's AI influencer section is the pilot's KPI table (Seedlane, from 30 Oct
2026; [`influencers.ts`](../features/admin/server/ap/influencers.ts)): one row per influencer
(utm_campaign `ai_<name>`), or one per platform and placement, which the link's code (utm_term)
finds in `short_link`. Its short-link clicks are each link's running count, for the links made by
the range's last day; its visitors are each platform's counted visits, split by PostHog's visits
from that platform. The cost columns show only once `marketing_spend` holds spend for a channel
`ai_<name>` in the range.

Its counted visits column is the visit log's own count (`funnel_event`, `utm_campaign`). The log
began keeping the campaign and the referring site at 10:57 (Berlin) on 4 Dec 2026 (#841), so the
column is complete only from 5 Dec 2026: a range that starts earlier leaves it blank.

Traffic's Search & AI section ([`search-ai.ts`](../features/admin/server/ap/search-ai.ts)) shows AI
visits (a `utm_source` of chatgpt.com or another AI name, or a referrer matching `AI_HOST`) and search
visits (`SEARCH_HOST`) from the visit log by host, with the survey starts and finishes of the same
hosts; the landing pages of those visits from PostHog (the log keeps no page); AI-robot fetches per
page and robot per week from `ai_robot_fetch` (never a visit); Google searches from the Search Console
reader (`search_console_daily`); and a KPI line of AI visits and robot fetches per week. Referrers and
robot fetches are counted from 10:57 on 4 Dec 2026, so the KPI line's two rates are over whole days
from 5 Dec 2026. An untagged ChatGPT visit with no referrer reads as Direct and is not guessed. The
Glossary block beside it reads PostHog's `$pageview` on `/glossary/<term>` (the visit log keeps no
page) for views and visits per day (a visit once) and per term, and the share of visits that began
on a term and started the survey in the same visit.

Emails (Marcus's board, LoveIQ Sync 5 Nov 2026) lists every email we send with its test versions
under it: sent, delivered, bounced, opened, clicked, unsubscribed and its goal reached within 7
days. The registry in `features/admin/server/ap/email-registry.ts` says how each email is counted:
per reader (`email_message_event`, kept by the email webhooks from the stage and sub tags) or from
the daily email tallies (`email_experiment_event`). Survey done, the receipts and the pay-to-start
report emails count from `EMAIL_TAGS_FROM` (11 Nov 2026): before, their tallies also held staging's
test emails, which reached production's webhook through the same Resend account. "Promotional
emails" is in the sidebar as "soon" until the first campaign; a send under its own stage shows on
Emails, under "Not tied to an assessment", from its first send. The overall page's All emails by
template counts every send by the `template` tag each one names (`resend_webhook_event`, read by
`ap_email_templates`): sent, delivered, opened, clicked, bounced and spam complaints, by the day
each email was sent, the team's own emails included and test addresses left out.

Mira (beta) lays out Marcus's four "MVP success" boards from Mira's own tables, with the
design's definitions. A conversation is a person's messages split wherever more than 30 minutes
pass between two, each part with 3 or more messages, counted when its 3rd is sent. The sign-up
rate is of the people who chatted signed out, converted by an account created after that chat.
Daily time spent adds the gaps of 5 minutes or less between an account's messages, per day.
Nudge opens and unsubscribes are per delivered nudge (the email webhooks fill
`mira_nudge.delivered_at` and `opened_at`; Apple Mail's privacy opens are included), and an
unsubscribe or pause counts against the person's last nudge before it. What nothing records yet
(body image, three of profile depth's five areas, topics, referrals) says "Not measured yet"
and why.

Each page is a thin wrapper in `app/admin/ap/**/page.tsx` that renders its component
inside `DashboardErrorBoundary`. The components load their data through
[`useAdminFetch`](../features/admin/ui/hooks/useAdminFetch.ts). "Assessment B" and
"Assessment C" are in the sidebar as "soon", with no page yet, and so is "Promotional emails".

Use [admin-api.md](admin-api.md) for each route's methods and roles.

## How numbers are written

Every rate on every AP page has exactly one decimal (Marcus, 29–30 Oct 2026): tiles, tables,
charts, their axes and the info texts all go through `fmt("pct")` in
[`features/admin/server/ap/format.ts`](../features/admin/server/ap/format.ts), which ignores any
`digits` a caller passes.

- Rounded half up on the figure as written, so 68.35% reads 68.4%.
- A rate above zero never reads "0.0%" (it reads "<0.1%"), and one short of everyone never reads
  "100.0%" (it reads ">99.9%").
- Changes are points with one decimal ("+0.5 pt"); one that rounds to nothing reads "±0.0 pt",
  in grey.
- Highlights follow the figure shown (`tenths()`): the Survey page's "over 5%" flag, in its
  charts and its funnel table, marks a drop-out that reads above 5.0%, so "5.0%" is not flagged.
- Not rates, so unchanged: counts, euros, times, confidence, threshold labels ("Scroll 25%") and
  the CSV exports, which keep two decimals for spreadsheets.

## What the admin no longer does

- **Submissions:** there is no submissions page. One submission can still be read,
  corrected or deleted through the API-only `/api/admin/submissions/[id]`; see
  [docs/admin/domains/submissions.md](admin/domains/submissions.md).
- **Closing the survey:** there is no switch. Set `survey.status` in the database.

## Related Coverage

- Admin auth utility: [`features/admin/tests/admin-auth-lib.test.ts`](../features/admin/tests/admin-auth-lib.test.ts)
- Admin login route: [`features/admin/tests/admin-login.test.ts`](../features/admin/tests/admin-login.test.ts)
- Sign-in form: [`features/admin/tests/AdminLoginForm.test.tsx`](../features/admin/tests/AdminLoginForm.test.tsx)
- Password sign-in: [`features/admin/tests/admin-login.test.ts`](../features/admin/tests/admin-login.test.ts); one-time link callback: [`features/admin/tests/admin-auth-callback.test.ts`](../features/admin/tests/admin-auth-callback.test.ts)
- AP route guard and explorer routes: [`features/admin/tests/ap-routes.test.ts`](../features/admin/tests/ap-routes.test.ts)
- Shared admin fetch hook: [`features/admin/tests/admin-hooks/useAdminFetch.test.ts`](../features/admin/tests/admin-hooks/useAdminFetch.test.ts)
- End-to-end sign-in page and signed-out redirect: [`e2e/admin.spec.ts`](../e2e/admin.spec.ts)
