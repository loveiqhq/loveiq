# ADR 0005 — The body confidence guide sells on its own purchase record

- Status: Accepted
- Date: 2026-12-04
- Deciders: Fatih (option A, sync 4 Dec 2026); Mark reviews the pages on staging
- Related: `features/guide-purchase`, `features/guides/server/access.ts`,
  `features/checkout/server/fulfillment.ts`, `supabase/migrations/20261204180000_guide_purchase.sql`

## Context

The body confidence guide (`/mira/guide`) sells for EUR 3.99 with a 14-day money-back
guarantee (sync 2 Dec 2026). Readers reach it from Mira and, soon, a landing page; most have no
account and no report. The report's purchases hang off `payment`, which needs an `app_user` and is
read through `personal_report`, so it can't hold a sale with neither. Pay to start
(`features/pay-to-start`) already sells something before there is a report: a row of its own, a
bearer token in a cookie, Stripe Checkout, and one confirmation that the webhook and the return
page share.

## Decision

- A table of its own, `guide_purchase`: one row per checkout, keyed by a random token
  (`gde_` + 32 base62), with Stripe's ids, the amount, the buyer's email and the status
  (`pending`, `paid`, `refunded`, `expired`). Service role only.
- Pay to start's flow for it: the token in an httpOnly cookie (`__Host-liq_gd`), the session's
  metadata naming the row and `journey: guide`, and one `confirmGuideSession()` that the webhook
  and the status route both call. "Paid" is pay to start's rule; a refund or dispute that lands
  first never unlocks.
- Access is the guide page's question (`guideAccess()`): free half or whole guide, decided on the
  server, so a locked reader's HTML holds none of the paid copy. Amended 8 Dec 2026 (Mark's
  review): no free half. A locked reader is redirected to the landing page
  (`/guides/body-confidence`) before anything is drawn.
- The email's private link (`/mira/guide/open?t=`) opens the guide in any browser. No account.
- A system flag, `guide_paywall`, sells it: on outside production, off in production until set.

## Consequences

- The guides' sales live outside `payment`. The admin counts them from `guide_purchase` (since
  11 Dec 2026), one row per guide on Payment.
- The token is a bearer key: whoever holds the link opens the guide. Refunds void it.
- The guide's lookup fails open (the whole guide shows); a database outage gives the guide away
  rather than locking out buyers.
- A second product adds its `guide` value; the table and flow already take it. The first to do so:
  the Novelty and Play guide (29 Dec 2026), at the same price, with pages and a cookie of its own
  (`GUIDES` in `features/guide-purchase/logic/journey.ts`) and no migration.
