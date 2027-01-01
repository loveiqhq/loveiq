# Admin Pages and Shell

> Owner: CODEOWNERS default
> Last verified: 2026-12-13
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

- Sign-in is by one team password (since 22 Nov 2026), as on staging's `/login`. [`/admin/login`](../app/admin/login/page.tsx) renders [`AdminLoginForm`](../features/admin/ui/AdminLoginForm.tsx) in AP's light design and posts to [`POST /api/admin/login`](admin-api.md#sign-in-gdpr-submissions-and-kill-switch), where our auth server (the Supabase Auth software, on our own AWS host since 4 Dec 2026) checks it as the password of the team account (`ap-team@loveiq.org`, an admin in `admin_users`). Everyone signed in is that account: roles, the audit log and saved filters are its. A sign-in never ends the other sessions.
- An operator's one-time link (minted with the service key, never emailed) opens [`/admin/auth/callback`](../app/admin/auth/callback/route.ts), which sets the session and lands on `/admin/ap`.
- `proxy.ts` sends a signed-out visitor to `/admin/login`, and after 30 minutes without activity to `/admin/login?error=idle_timeout`, where the form says why.
- API routes check the session again through [`verifyAdminSession()`](../features/admin/server/auth.ts) and map the email to its role in `admin_users`. The role hierarchy lives in [`features/admin/server/roles.ts`](../features/admin/server/roles.ts): `viewer`, `editor`, `admin`.
- "Sign out" in AP's sidebar posts to [`/api/admin/logout`](../app/api/admin/logout/route.ts) with a CSRF token, then returns to `/admin/login`.

## Shell

| Layer        | Backing file(s)                                                                                                                                | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin layout | [`app/admin/layout.tsx`](../app/admin/layout.tsx)                                                                                              | Draws nothing. It identifies the signed-in admin to PostHog from the `admin_posthog_distinct_id` cookie the callback sets.                                                                                                                                                                                                                                                                                                                                                                         |
| AP shell     | [`app/admin/ap/layout.tsx`](../app/admin/ap/layout.tsx), [`features/admin/ui/ap/ApShell.tsx`](../features/admin/ui/ap/ApShell.tsx)             | The light frame around every `/admin/ap` page. It reads who is signed in and how fresh the sources are (`/api/admin/ap/status`), and shows one amber line, "AP may be out of date: …", while the test registry or a switch disagrees with what AP's pages assume ([`state-check.ts`](../features/admin/server/ap/state-check.ts)). The page starts at the sidebar and takes the whole width, with no maximum (Marcus, 10 and 11 Nov 2026), where the design's boards draw a centred 1160px column. |
| Sidebar      | [`features/admin/ui/ap/ApSidebar.tsx`](../features/admin/ui/ap/ApSidebar.tsx), [`features/admin/ui/ap/nav.ts`](../features/admin/ui/ap/nav.ts) | The page list (`NAV`), the active link and "Sign out". Links between report pages keep the filters.                                                                                                                                                                                                                                                                                                                                                                                                |
| Filter bar   | [`features/admin/ui/ap/ApFilterBar.tsx`](../features/admin/ui/ap/ApFilterBar.tsx)                                                              | Period and narrowing on the report pages, with saved filters (`/api/admin/ap/saved-filters`).                                                                                                                                                                                                                                                                                                                                                                                                      |
| Error box    | [`features/admin/ui/DashboardErrorBoundary.tsx`](../features/admin/ui/DashboardErrorBoundary.tsx)                                              | Wraps each page, so one failing page shows its own error in AP's colors instead of blanking the app.                                                                                                                                                                                                                                                                                                                                                                                               |

## Pages

| Page                   | Route                                    | Component                                                              | Feed                                                                                 |
| ---------------------- | ---------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Dashboard              | `/admin/ap`                              | [`ApFocus.tsx`](../features/admin/ui/ap/ApFocus.tsx)                   | `GET /api/admin/ap/focus`                                                            |
| Emails (every email)   | `/admin/ap/emails`                       | [`ApEmails.tsx`](../features/admin/ui/ap/ApEmails.tsx)                 | `GET /api/admin/ap/emails?scope=overall`                                             |
| User opt-ins           | `/admin/ap/opt-ins`                      | [`ApOptIns.tsx`](../features/admin/ui/ap/ApOptIns.tsx)                 | `GET /api/admin/ap/opt-ins`                                                          |
| Assessment A dashboard | `/admin/ap/assessment-a`                 | [`ApDashboard.tsx`](../features/admin/ui/ap/ApDashboard.tsx)           | `GET /api/admin/ap/assessment`                                                       |
| Traffic                | `/admin/ap/assessment-a/traffic`         | [`ApTraffic.tsx`](../features/admin/ui/ap/ApTraffic.tsx)               | `GET /api/admin/ap/traffic`                                                          |
| Landing page           | `/admin/ap/assessment-a/landing`         | [`ApLanding.tsx`](../features/admin/ui/ap/ApLanding.tsx)               | `GET /api/admin/ap/landing` (the sidebar's "Assessment page" is a section of it)     |
| Survey                 | `/admin/ap/assessment-a/survey`          | [`ApSurvey.tsx`](../features/admin/ui/ap/ApSurvey.tsx)                 | `GET /api/admin/ap/survey`, `GET /api/admin/ap/survey/answers`                       |
| Report                 | `/admin/ap/assessment-a/report`          | [`ApReport.tsx`](../features/admin/ui/ap/ApReport.tsx)                 | `GET /api/admin/ap/report`                                                           |
| Payment                | `/admin/ap/assessment-a/payment`         | [`ApPayment.tsx`](../features/admin/ui/ap/ApPayment.tsx)               | `GET /api/admin/ap/payment`                                                          |
| Funnel and paywall     | `/admin/ap/assessment-a/pay-to-start`    | [`ApPayToStart.tsx`](../features/admin/ui/ap/ApPayToStart.tsx)         | `GET /api/admin/ap/pay-to-start`                                                     |
| Unlock feedback        | `/admin/ap/assessment-a/unlock-feedback` | [`ApUnlockFeedback.tsx`](../features/admin/ui/ap/ApUnlockFeedback.tsx) | `GET /api/admin/ap/unlock-feedback`                                                  |
| Mira (beta)            | `/admin/ap/mira`                         | [`ApMira.tsx`](../features/admin/ui/ap/ApMira.tsx)                     | `GET /api/admin/ap/mira`, `/api/admin/ap/mira/reviews`, `/api/admin/ap/team-browser` |
| Coach studio           | `/admin/ap/mira/studio`                  | [`ApCoachStudio.tsx`](../features/admin/ui/ap/ApCoachStudio.tsx)       | `GET`/`POST /api/admin/ap/mira/studio`, `POST /api/admin/ap/mira/studio/test`        |
| Emails (Assessment A)  | `/admin/ap/assessment-a/emails`          | [`ApEmails.tsx`](../features/admin/ui/ap/ApEmails.tsx)                 | `GET /api/admin/ap/emails?scope=assessment`                                          |
| Catalog (data sources) | `/admin/ap/sources`                      | [`ApSources.tsx`](../features/admin/ui/ap/ApSources.tsx)               | `GET`/`PUT /api/admin/ap/catalog`, `GET /api/admin/ap/catalog/rows`                  |
| Raw data explorer      | `/admin/ap/explorer`                     | [`ApExplorer.tsx`](../features/admin/ui/ap/ApExplorer.tsx)             | `GET /api/admin/ap/explorer`, `POST /api/admin/ap/explorer/unlock`, saved filters    |

The Dashboard's Revenue tile counts the reports' sales and, from 11 Dec 2026, the body
confidence guide's (`guide_purchase`), as Payment does: under All funnels with no source, device,
tier or visitor filter, since the guide's buyers take no survey. When the guide's sales can't be
read, Revenue leaves them out and a note under the page says so. Its funnel comparison sets only
the funnels that ran in the range against each other.

From 13 Dec 2026 (`20261213003000`) AP reads four things differently, for every range. A reader's
device leaves out the price quotes Google's ad crawler made (it opens report links as a computer),
on the Survey page's answers too, and the prices table leaves those quotes out unless the reader
came back after one.
A disputed payment is a sale on the day it was paid until the dispute is lost, then a refund in
full. The visit log's rows referred by our own redirect domains (`REDIRECT_HOSTS` in
[`referrers.ts`](../features/admin/server/ap/referrers.ts), as `infra/lib/config.ts` lists them)
are not visits. An email's "opened the report" goal counts a person's report session only, not the
crawler's.

From 14 Dec 2026 (`20261214220000`) the Survey page's median time, went back and skipped are each
version's own (`ap_survey_steps` gives `versions`): Survey 2.0's, the Survey 2.0 test's
Control's and the classic survey's, whose two orders count together in a range that reaches back
into the question order test.

From 15 Dec 2026 (`20261215150000`) a "paywall reached" mark made by a crawler (Google's ad crawler
above all) is kept apart from readers': `/api/price` writes it to
`report_price_quote.crawler_paywall_reached_at` and leaves the Slack journey alone, and the crawler
gets the same page and price as a person. The ad crawler had opened 5 people's reports in 30 days
after they had read them, and its mark took their place. Its earlier marks are moved there too, so
the funnel's paywall step and the prices table read the same figures, and none of its marks is
counted.

From 17 Dec 2026 Survey 2.0 is the survey for everyone but pay to start's buyers: it won its test
(#14), closed in code at
`SURVEY_2_TEST_END` ([`questionOrderArm.ts`](../shared/experiments/questionOrderArm.ts)). The Survey
2.0 test's readout and its two halves count the runs begun before that end, the Survey page opens on
Survey 2.0 for a range that reaches the test's last day, the dashboard's header counts Survey 2.0's
61 questions, and the state check no longer lists #14 among the running tests.

The test of Survey 2.0's last questions (Mark's A/B test, switch `survey_2_details`) gets the Survey
page's "Last questions test" section ([`details-test.ts`](../features/admin/server/ap/details-test.ts)):
Before (Survey 2.0's runs with today's last page, from 19 Dec 2026, 21:10 Berlin, when it took its
current form, to the switch-on), Version A and
Version B, counted from the switch's first switch-on on the admin page (`admin_audit_log`) to its
switch-off, so the result stays once the switch is off. The main number is the share of the runs
that reached the last questions that went on to finish, with completion from question 1 and
newsletter yeses beside it, each against Before; CSV included. A run counts in the version it was
asked, read from the last screens it reached; one that left before them, in the version its session
drew while the switch was on. Version A and B get a pill and a funnel each, and the page opens on
version A for a range ending between the switch-on and the switch-off. The Sheets section shows all
Survey 2.0 runs together under those pills: PostHog can't tell the version of a run that left early.
From `20261218120000` AP's step reader (`ap_survey_steps`) knows a classic run by its name question
only among its first 10 questions, so version A's runs, which ask the name last, aren't filed under
the classic survey. The state check expects the switch off; the switch-on's follow-up turns that
round and adds the test to the running tests.

The micro-rewards test (Mark's six statistics after an answer, switch `survey_2_micro_rewards`) gets
the Survey page's "Micro-rewards test" section
([`micro-rewards-test.ts`](../features/admin/server/ap/micro-rewards-test.ts)): With against
Without. Each Survey 2.0 run begun while the switch was on, from its first switch-on to its
switch-off but not while it was off in between (`switchSpell`'s gaps), is placed by its session's
draw (`assignMicroRewardsArm`; nothing is stamped on the submission). The main number is the share
of the runs that answered question 1 that reached question 10, the same ten questions in both
halves, with lift, chance to beat, confidence and a verdict; completion and the paid pre-unlock rate
of each half's finished surveys are read beside it, and its three tables go into the CSV. The runs
with micro-rewards ask three questions later, so they get funnels in their own order, one per
version of the last questions, as pills in a "Micro-rewards test" row; Survey 2.0's and the
versions' pills keep the runs without them. Time, went back and skipped stay pooled over both halves
(`ap_survey_steps` has no half), and the funnels say so. The explanations' SQL draws the half with
`micro_rewards_arm()` (`20261219120000`). The state check expects the switch off.

"Skip the landing page" (of the people who arrive, a third see the page, a third go straight to
the survey and a third straight to its first question, switch `landing_skip_test`) is the first of
Landing's tests and of Traffic's landing tests, from `LANDING_TEST_START_DAY`
([`landingVariant.ts`](../shared/experiments/landingVariant.ts)). It is decided on finished surveys
per visit, each version that skips the page against the one that shows it. Every version's visits
are counted on `/`, before anyone is sent on; the two that skip the page have no bounce, time, CTA
clicks or scroll, because they haven't seen it. In all three a start is a first question answered:
in the third, everyone who arrives has opened the survey. That one asks for the consent after the
name, so the Survey page's intro and consent cards leave it out, and the sheets that ask for
something (newsletter, State of Desire, upsell) count its readers only once they have agreed. The
state check expects its switch on, so AP shows an amber line from the deploy until the switch goes
on.

Funnel and paywall is the Pay to start page, renamed by Marcus on 19 Nov 2026; pay to start was
retired on 27 Nov 2026 and isn't shown there. On top are Payment's own cards for the paywall tests:
the running Choose your price test (#1015, from 9 Dec 2026, decision 22 Dec 2026), then #13 (Choose
your price against the fixed €1.99 page: called for Choose your price on 7 Dec 2026, ended when the
picker test began on 9 Dec 2026). Under them, #11 (Mark's Core Archetype €1.99 page, ended 26 Nov
2026 without a call), frozen at its end. Then the free funnel before the paywall (1–22 Oct 2026,
whatever the range) and the pre-unlock page's funnel over the range: each funnel's steps as funnel
bands, with the market's reference rate beside ours where a source exists (named under the cards),
its money with profit per paying customer and per survey completion (Traffic's formula), and an info
card on every figure. The pay-to-start funnels are still built (`payToStartFor`) for the Dashboard's
comparison and Landing, as history.

Survey shows Mark's sheets between the questions (his Survey copy board, 17–18 Nov 2026): a
Sheets section above the demographics, each sheet's row in the question funnel (in survey order),
and numbered pins on the time and drop-out charts. Their figures come from the sheets' own PostHog
events (`survey_sheet_shown`, `survey_sheet_closed`), sent by every browser that doesn't block
PostHog. The opt-in's "Sure you want to miss out?" sheet is the last (since 25 Nov 2026; sheet 8
since the premium survey upsell became sheet 7 in December 2026), from its own events
(`survey_optin_sheet_shown`, `survey_optin_sheet_closed`, whose `outcome` `yes` is its tap). The
upsell's Conversion is its click-through (picked premium and pressed Next), on its own row: the
Conversion tile pools only the State of Desire and miss-out taps. The micro-rewards test's six
statistics follow, "Micro-Reward 1 · 11003" to "Micro-Reward 6 · 09013", listed from their switch's
first switch-on, without a number or a Conversion and outside the tiles; their spots are in the
funnels with micro-rewards only, and Science's only in those without them. The page's CSV carries the Sheets table too, one per question order in the range. The
question funnel sorts by two columns, and Question detail has a question dropdown.
Landing's pay-to-start table (history: pay to start was retired on 27 Nov 2026) counts "Started
survey" from `prepaid_report_access.survey_started_at`, recorded from 28 Oct 2026. Landing ends with the Cookie banner section: loveiq.org's answers to our
own cookie banner from 4 Dec 2026 (`ap_cookie_consent`), each browser's first answer by its choice
and what it allowed, and the later changes made in Cookie settings. Above them, its reach from
PostHog (since the afternoon of 4 Dec 2026): the people who saw the banner (`consent_banner_shown`,
once per page load before an answer) and the shares of them who answered it and who chose Accept
all (`consent_banner_answer`, its `choice`). Traffic shows each search ad
as searchers see it, with its keywords' spend, cost per survey, payment rate and revenue per survey.

Traffic's AI influencer section is the pilot's KPI table (Seedlane, from 30 Oct
2026; [`influencers.ts`](../features/admin/server/ap/influencers.ts)): one row per influencer
(utm_campaign `ai_<name>`), or one per platform and placement, which the link's code (utm_term)
finds in `short_link`. Its short-link clicks are the range's, each on its own day
(`short_link_click`, from `20261214220100`; a teammate's browser's left out), blank for a range
that starts before the first full day of them; its all-time clicks are each link's running count,
for the links made by the range's last day. Its visitors are each platform's counted visits, split
by PostHog's visits from that platform. The cost columns show only once `marketing_spend` holds spend for a channel
`ai_<name>` in the range.

Its counted visits column is the visit log's own count (`funnel_event`, `utm_campaign`). The log
began keeping the campaign and the referring site at 10:57 (Berlin) on 4 Dec 2026 (#841), so the
column is complete only from 5 Dec 2026: a range that starts earlier leaves it blank.

Traffic's Search & AI section ([`search-ai.ts`](../features/admin/server/ap/search-ai.ts)) shows AI
visits (a `utm_source` of chatgpt.com or another AI name, or a referrer matching `AI_HOST`) and search
visits (`SEARCH_HOST`) from the visit log by host, with the survey starts and finishes of the same
hosts; the landing pages of those visits from PostHog (the log keeps no page); AI-robot fetches per
page and robot per week from `ai_robot_fetch` (never a visit); Google searches from the Search Console
reader per day and search (`search_console_query_daily`: a search that showed several of our pages
counts once, as Search Console counts it; `search_console_daily` keeps the page too); and a KPI line
of AI visits and robot fetches per week. Referrers and
robot fetches are counted from 10:57 on 4 Dec 2026, so the KPI line's two rates are over whole days
from 5 Dec 2026. An untagged ChatGPT visit with no referrer reads as Direct and is not guessed. The
Glossary block beside it reads PostHog's `$pageview` on `/glossary/<term>` (the visit log keeps no
page) for views and visits per day (a visit once) and per term, and the share of visits that began
on a term and started the survey in the same visit.

Traffic's Networks section ([`networks.ts`](../features/admin/server/ap/networks.ts)) shows which
networks the visit log's visits come from: each visit's AS number and country, as CloudFront reads
them from the visitor's address (`CloudFront-Viewer-ASN` and `-Country`; the address is never
kept), on `funnel_event` from the release of migration `20261214230000`. It lists the 20 networks
with the most visits (a few large cloud and hosting networks, and the relays people browse through,
by name), the rest in one row and the visits without a network, counted as the page counts visits.
Beside them stand PostHog's visits over the same days and the visit log's visits per PostHog visit:
PostHog records no network, so only the totals are compared, and only for a range from the first
measured day. It is the measuring step before visits from cloud networks are left out (Eman, 14 Dec
2026); nothing is left out yet.

User opt-ins (Marcus's board of 8 Dec 2026, under Reports) shows how many finished surveys let
us reach the person again, per channel, as a share of the range's finished surveys: the team and
our probes are left out and every filter applies, as on every page's finishers. Email is the
survey's last question (16015, `survey_submission.marketing_opt_in`), counted from 22 May 2026,
the first whole day it was asked. A call is a Yes to Survey 2.0's expert question (17004), which
came with a phone number, counted from 29 Nov to 18 Dec 2026, the whole days it was asked: it is
retired now, and later surveys are left out of the rate. Only Survey 2.0's half of the surveys was
asked (test #14), so the card also gives the share of those asked.
WhatsApp is not asked anywhere yet, and Mira's sign-up asks for none of the three. Three cards, the
rate per day, week or month, and the same as a table with a total. The page reads the expert
question's option only, never the phone number a Yes leaves.

Emails (Marcus's board, LoveIQ Sync 5 Nov 2026) lists every email we send with its test versions
under it: sent, delivered, bounced, opened, clicked, unsubscribed and its goal reached within 7
days. The registry in `features/admin/server/ap/email-registry.ts` says how each email is counted:
per reader (`email_message_event`, kept by the email webhooks from the stage and sub tags) or from
the daily email tallies (`email_experiment_event`). Survey done, the receipts and the pay-to-start
report emails count from `EMAIL_TAGS_FROM` (11 Nov 2026): before, their tallies also held staging's
test emails, which reached production's webhook through the same Resend account (our email
sender until Amazon SES took over on 5 Dec 2026). "Promotional
emails" is in the sidebar as "soon" until the first campaign; a send under its own stage shows on
Emails, under "Not tied to an assessment", from its first send. The overall page's All emails by
template counts every send by the `template` tag each one names (`resend_webhook_event`, which
keeps Amazon SES's events under its old name, read by `ap_email_templates`): sent, delivered, opened, clicked, bounced and spam complaints, by the day
each email was sent, the team's own emails included and test addresses left out.

Each guide's newsletter email 4 sells that guide. Its goal (`buy_guide`, from 14 Dec 2026,
`20261229210000`) is that guide paid for within 7 days of the send, with the address the reader
took the test with: a guide buyer takes no survey, so the address is the only link. On Payment,
each guide's row names where its sales came from ("From: …"), each by the tracker its purchase
kept: a newsletter issue by its name, else the source AP reads for a survey finisher. A buyer who
pays with another address counts there.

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

## Keeping AP current

A product change AP reads, or repeats, is followed in AP in the same branch (CLAUDE.md, "AP-Analytics
check before every push"). CI holds a pull request that changes product code AP may read until its
description's `- [x] AP-Analytics checked:` line says what AP now shows differently, or "no AP
impact" and why ([`scripts/check-docs-impact.sh`](../scripts/check-docs-impact.sh), the
[pull request template](../.github/pull_request_template.md)); Claude sessions also get a reminder
before each push (`scripts/ap-push-check.mjs`). What no code shows, such as a switch turned off, a
registry test ended or a decision date passed, is caught by the amber line at the top of every page
([`state-check.ts`](../features/admin/server/ap/state-check.ts)).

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
