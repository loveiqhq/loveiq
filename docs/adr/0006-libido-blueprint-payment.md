# ADR 0006 — The Libido Blueprint report opens on its own payment record

- Status: Proposed (built and on staging, 18 Dec 2026)
- Date: 2026-12-18
- Deciders: Eman (owner of the Libido Blueprint build since 18 Dec 2026)
- Related: `features/libido-blueprint/server/{checkout,confirm,payment}.ts`,
  `app/api/stripe/libido-blueprint`, `features/checkout/server/fulfillment.ts`,
  `supabase/migrations/20261218150000_libido_blueprint_report.sql`, ADR 0005

## Context

The Libido Blueprint is a survey and report of its own (Applied Psychometrics), with no account
and no `personal_report`. A reader reaches the report through a private link whose token only we
hash and store. Its first six stories are free; the rest open after payment. The report's
purchases (`payment`) need an `app_user` and a `personal_report`, so they can't hold this sale.
ADR 0005 solved the same problem for the body confidence guide.

## Decision

- ADR 0005's pattern: a table of its own, `libido_blueprint_payment` (one row per checkout, the
  price chosen and the amount Stripe settled, `pending`, `paid`, `expired`, `failed`, `refunded`),
  Stripe Checkout with metadata naming the row and `journey: libido_blueprint`, never the token,
  and one confirmation (`confirmLibidoSession()`) that the webhook and the return page's status
  route both call. Paid flips the row once and sets the response's `unlocked_at`.
- No cookie: the private link already is the reader's key. The checkout route takes the token in
  its body and looks the report up by the token's sha256; the way back to the report after Stripe
  lives only in the tab (sessionStorage), so a leaked session id opens nothing.
- Choose your price, as the main report's gate: the menu and the custom range from
  `features/report/logic/choosePrice.ts` (EUR 6.99 picked, 3.99, 19.99, own amount from EUR 0.50).
  No EUR 0: the database refuses an amount of 0.
- A full refund or an opened dispute clears `unlocked_at` again, unless another paid payment still
  opens the report; a lost dispute keeps it locked.
- The server sends only the free part's texts before `unlocked_at` is set
  (`server/reportView.ts`), so the page source holds nothing locked.

## Consequences

- AP-Analytics doesn't count these sales yet: they live outside `payment`, as the guide's do.
- The private link is a bearer key: whoever holds it reads the report, paid part included once
  paid. It is never put in Stripe, a log or Slack. Only the first email carries it, to the address
  the reader gave.
- PostHog's copy of our database may read these tables, as LoveIQ's (Eman, 27 Dec 2026), except the
  licensed wording and the reader's name, which the migrations revoke.
- Staging and production differ only by keys and the switch (`LIBIDO_BLUEPRINT_ENABLED`); the
  checkout also needs `STRIPE_CHECKOUT_ENABLED`.
