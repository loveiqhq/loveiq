# Guide purchases: runbook

Two guides sell for EUR 3.99 each through Stripe Checkout (`features/guide-purchase`): the body
confidence guide (`/mira/guide`) and the Novelty and Play guide (`/guides/novelty-and-play/read`).
A purchase is one row in `guide_purchase`, its `guide` saying which (`body_confidence` or
`novelty_play`); its token is the buyer's key to that guide, in an httpOnly cookie and in the
private link we email (`/mira/guide/open?g=<guide>&t=<token>`).

Never paste a token into Slack, Notion or a ticket: it opens the guide for whoever holds it.

## Pause it, or switch it on

The `guide_paywall` system flag, one for both guides. Off (also what a missing row reads as): they
are free and whole, and their paywalls send readers to them. On: only buyers read them; anyone else
who opens one is sent to its landing page (`/guides/body-confidence`, `/guides/novelty-and-play`),
which sells it (Mark, 8 Dec 2026).
Non-production deploys always sell it.

```http
PATCH /api/admin/system-flags   {"key": "guide_paywall", "enabled": true}
```

(`docs/runbooks/DISASTER_RECOVERY.md` §3 has the call with its auth.) Buyers keep their access
either way: the email link and the status page don't read the flag.

Before the deploy that ships the guide to production: the migrations
`20261204180000_guide_purchase.sql` and `20261210200000_guide_paywall_flag.sql` are applied, in
that order. The second seeds the switch ON, so the guide is sold from the deploy's first request
(without the row, production reads OFF: the guide free and whole). The Stripe webhook endpoint
sends `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded` and the
`charge.dispute.*` events (pay to start's endpoint already does).

## Change the price

`GUIDE_PRICE_CENTS` in `features/guide-purchase/logic/journey.ts`, then a deploy. A page open at
the old price gets `price_changed` and reloads before anyone pays.

## A buyer who paid but can't get in

1. Find the row by their email:

   ```sql
   select id, guide, status, paid_at, stripe_session_id from guide_purchase
   where lower(customer_email) = lower('<email>') order by created_at desc;
   ```

2. `status = 'paid'`: send them the link by hand, from the row's guide and token:
   `https://www.loveiq.org/mira/guide/open?g=<guide>&t=<token>`. Opening it once sets the cookie in that
   browser. Reply from `hello@loveiq.org`; never post the token anywhere else.
3. `status = 'pending'` with a paid session in Stripe: the webhook hasn't landed. Resend the
   `checkout.session.completed` event from Stripe's dashboard; the row flips and the email goes out.
4. No row: see "paid without a purchase" below.

## Refunds and disputes

Refund in Stripe's dashboard. A full refund voids the purchase (the link and the cookie stop
opening the guide) and posts `guide_refund` to #ops; a partial refund keeps access. An opened
dispute voids it; a won dispute restores it. The guarantee is 14 days: refund anyone who asks
within 14 days of paying.

## Alerts (#ops unless noted)

- `guide_paid` (#payments): a purchase went through. Nothing to do.
- `guide_confirmation_failed`: the email with the link wasn't sent. Send it by hand (step 2
  above). Until then the buyer has the guide only in the browser they paid in.
- `guide_checkout_failure`: buyers may be unable to pay (Stripe or the database refused). Check
  Stripe's status and the route's logs; pause with the flag if it persists.
- `guide_paid_without_purchase`: a paid session matches no row. Refund it in Stripe, or add the
  row by hand with the session's ids and `status = 'paid'`, then send the link.
- `guide_second_paid_session`: one purchase was paid twice. Refund the second payment.
- `guide_double_payment`: one email address bought the guide twice within 48 hours (two tabs, or
  the paywall on a second device). Both links open the guide. Refund one if they ask; the second
  may be a gift for someone else.
- `guide_async_payment_failed`: a delayed payment method failed; the guide stays locked. Nothing
  to do unless the buyer writes.
- `guide_refund`, `stripe_dispute_opened`, `stripe_dispute_resolved`: what changed, and whether
  the guide still opens. Nothing to do.
- Stripe Radar `elevated` or `highest` risk: review the payment and refund it if it looks like
  fraud.

## Test it

On staging (the flag is always on): open a guide's landing page, press "Get my guide", pay with `4242 4242 4242 4242`, any future date and any CVC. The status page opens the whole guide,
and the email's link opens it in a private window. `/mira/guide?preview=1` and
`/guides/novelty-and-play/read?preview=1` show a guide without paying (never in production).
