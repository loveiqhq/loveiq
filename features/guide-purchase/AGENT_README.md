# features/guide-purchase

The guides' purchase (sync 4 Dec 2026). `GUIDES` in `logic/journey.ts` gives each its addresses
and cookie; everything below is told for the first and holds for both:

| Guide            | Page                            | Landing page               | Paywall, return page                      | Cookie      |
| ---------------- | ------------------------------- | -------------------------- | ----------------------------------------- | ----------- |
| Body confidence  | `/mira/guide`                   | `/guides/body-confidence`  | `/mira/guide/unlock`, `/checkout`         | `liq_gd`    |
| Novelty and Play | `/guides/novelty-and-play/read` | `/guides/novelty-and-play` | the landing page's `/unlock`, `/checkout` | `liq_gd_np` |

Each guide is bought on its own: its row's `guide`, its cookie and its token open that guide only.
The email's private link is `/mira/guide/open?g=<guide>&t=<token>` for both.

The guide at `/mira/guide` opens only
for a buyer (Mark, 8 Dec 2026; the free half of 4 Dec is gone), anyone else is sent to its
landing page, and EUR 3.99 opens the whole guide in that browser, and anywhere else from the link
we email. Pay to start's pattern (`features/pay-to-start`), for a product that is a page rather
than a report: its own table, cookie, checkout, status page and email.

## The journey

0. The landing page `/guides/body-confidence` (`features/guide-landing`) sells the guide: its
   offer card's button is this checkout (`useGuideCheckout`, the same route and price check). So is
   each guide's card in the Libido Blueprint's report, its presses named `libido-report`. The sale
   keeps the button pressed in its `utm_tracker` (`place`), so AP › Payment counts the report's
   sales under "Libido Blueprint report" (`guideSource`) and #payments names it.
1. `/mira/guide` (`app/mira/guide/page.tsx`) asks `guideAccess()`
   (`features/guides/server/access.ts`): "locked" redirects to the landing page (step 0), "full"
   draws the whole guide. Under both offers, "Already bought it? Use the link in your
   confirmation email." (`UNLOCK_COPY.alreadyBought`) is for a buyer on another device.
2. `/mira/guide/unlock` (`ui/GuideUnlockPage.tsx`): the EUR 1.99 report gate's page and classes
   for the guide, where a cancelled checkout and an email link that didn't open the guide land
   (step 5). Its middle is the landing page's practices section (`PracticeStages`, Mark,
   5 Dec 2026), which the route renders on the server and passes in as `practices`. Both buttons
   (`ui/useGuideCheckout.ts`) post to `POST /api/stripe/guide`.
3. The checkout route records a pending `guide_purchase` row (`server/purchase.ts`) and sets its
   bearer token (`gde_` + 32) in an httpOnly cookie (`__Host-liq_gd`, 365 days; `__liq_gd` on
   `http://localhost`), then sends the browser to Stripe Checkout (`server/checkout.ts`), which
   closes an unpaid session after an hour. The session's metadata names the row (`purchaseId`)
   and `journey: guide`, never the token. A second click, or a second tab, reuses the open session,
   unless its price or the buyer's cookie answer changed since: then it is closed and replaced.
4. The payment is confirmed exactly once (`server/confirm.ts`), by whichever comes first: the
   webhook (`features/checkout/server/fulfillment.ts` routes on `metadata.journey`) or the page
   Stripe returns to (`/mira/guide/checkout`, `ui/GuideCheckoutStatus.tsx`, which polls
   `GET /api/stripe/guide/status`). The first confirmation sends our email with the private link
   (`server/emails/confirmation.ts`, `/mira/guide/open?g=&t=`), the #payments line, and the purchase
   to GA4 and PostHog (`journey: guide`), except a sale begun on the company's site (the Libido
   Blueprint's report) without a yes to analytics (`metadata.measured` = `0`). If the same address
   paid for the guide in the 48 hours before, #ops hears of it (`guide_double_payment`), as pay to
   start's double payments do.
5. `/mira/guide/open?g=&t=` (`app/mira/guide/open/route.ts`) sets the cookie for a paid row and
   opens the guide that row bought (`g` only picks the paywall for a link that names no purchase);
   anything else goes to the paywall with `?open=invalid|refunded|unpaid|error`, which
   the paywall explains.

## Rules that are easy to break

- **No paid copy in the browser.** The paywall and the landing page receive only free words
  (the outline, `ui/unlockContent.ts`, `features/guide-landing/content/`). Client files `import type` from
  `@features/guides/content` and nothing else (`__tests__/security/premium-content-bundle.test.ts`).
  Production serves source maps and the repo is public.
- **The cookie is checked before the database.** A value that fails `GUIDE_TOKEN_REGEX` is
  "locked" without a lookup. A lookup that fails reads "full" (the guide fails open, as the switch
  does); the paywall, the other way, shows itself.
- **Paid means pay to start's rule**: the session is complete and paid, and its PaymentIntent
  succeeded. A refund or dispute that lands before confirmation never unlocks
  (`markPurchaseRefundedUnconfirmed`). A full refund or an opened dispute voids the purchase; a won
  dispute restores it (`fulfillment.ts`: `syncGuideRefund`, `syncGuideDispute`).
- **The status route hands over the cookie** only within 2 hours of the payment, so a leaked
  `session_id` stops being a key.
- **The price is one constant**, `GUIDE_PRICE_CENTS` (`logic/journey.ts`). The page sends the
  price it showed; the route answers `price_changed` (409) and the page reloads, so a buyer never
  pays a price they weren't shown.
- **One payment method set.** Checkout reuses `STRIPE_PAY_TO_START_PMC` when it is set.
- **Darker than the gate, on purpose.** The two Unlock buttons are a little darker than the report
  gate draws them, so white reads at 4.5:1, as on the landing page (Mark, 5 Dec 2026), and their
  hover leaves out the gate's brightening. `ui/guide-unlock.css` changes them under `.gup` only:
  the report's own paywall keeps its colors (`tests/unlock-contrast.test.ts`).

## Kill switch and runbook

The `guide_paywall` system flag (`server/paywall.ts`), one for both guides: on for every non-production deploy, and in
production only while its row is on. Off, the guide is free and whole, `/mira/guide/unlock`
and the landing page `/guides/body-confidence` send readers to it, and the checkout route answers 404; the email link and the status page keep
working for buyers. There is no screen for it: `PATCH /api/admin/system-flags`
(`docs/runbooks/DISASTER_RECOVERY.md` §3). Outside production, `/mira/guide?preview=1` shows the
whole guide for review.

Refunds, a buyer who can't get in, and every Slack alert: `docs/runbooks/GUIDE_PURCHASE.md`. The
decision: `docs/adr/0005-guide-purchase.md`.

## Does NOT belong here

- The guide's own pages and words: `features/guides`.
- Stripe's webhook plumbing (signature, dedupe, the event record): `features/checkout`.
- The report's purchases: `features/checkout`, `features/report`.
