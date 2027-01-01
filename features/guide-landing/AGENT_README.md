# features/guide-landing

The guides' landing pages, one page with each guide's words (`content/index.ts`): the Novelty and
Play guide's, `/guides/novelty-and-play` (Mark's boards of 28 Dec 2026, `NP-Landing-desktop` and
`NP-Landing-mobile` on canvas `AuaNp1fSEYvtZ1CfA54pVC`), and the body confidence guide's,
`/guides/body-confidence` (`app/guides/body-confidence`), from Mark's boards, 5 Dec 2026, on the "Body Confidence Guide" canvas: `PGF-Landing-v6x1-improved-statsD`
(1440 wide) and `PGF-Landing-mobile` (390). It sells the guide that `features/guide-purchase`
locks: its four buy buttons (the top bar's, the hero's, the offer card's and the closing one)
start that checkout, so the main one goes to the payment page, not down to the offer (Mark,
9 Dec 2026). The practices' line and Mira's box scroll to the offer.

## How it is built

- `ui/GuideLanding.tsx` is the page, a server component, in the boards' order. Only the moving
  parts are client components, and each gets its words as props: `HeroDeck.tsx` (the preview
  deck and its tabs), `LandingFaq.tsx`, `LandingCheckout.tsx` (the page's one
  `useGuideCheckout`, shared by the three `BuyLink`s and `OfferButton.tsx`). The quotes row is
  the guide's `ScrollStrip`, a tab stop only while it scrolls sideways (phones).
- `ui/PracticeStages.tsx` (with `ui/practice-stages.css`) is the "Seven practices. Three stages."
  section. The paywall shows it too (Mark, 5 Dec 2026), as the phone version at every width
  (`column`), so the section sets its own type and boxes instead of leaning on `.glp`.
- The footer is the landing pages' own, `WFooterSection` (Mark, 5 Dec 2026: "lets go with what we
  currently have on the landing pages"). The route renders it under the page, outside `.glp`,
  whose resets would change it.
- `content/novelty-play.tsx` holds the second guide's words: the board's, without Mira, and softer
  where a study says less than the board did. Its small labels are in sentence case.
- `content/body-confidence.tsx` holds the boards' words, character for character (’ “ ” – and no-break spaces as
  drawn), except two that Mark's review changed (5 Dec 2026): the refund answer ("One reply to
  your confirmation email is all it takes.", our email, the one that asks for a reply) and
  Mira's line in the offer, worded as on the paywall.
  The price and the guarantee come from `features/guide-purchase/logic/journey.ts`.
- `ui/guide-landing.css` holds the boards' inline styles as `.glp-*` classes. The phone board is
  the desktop board plus an override sheet, so the page is one DOM and the sheet is the
  `(max-width: 1023px)` block at the end.

## Rules that are easy to break

- **The boards are drawn without the app's reset.** `.glp` puts back content-box sizing and
  `line-height: normal`, lifts the reset's `max-width: 100%` on pictures, and every heading sets
  its own font (globals.css gives h1–h3 a serif).
- **Match the board as rendered, not its CSS text.** The board's renderer rewrites inline
  styles (`minmax(0, 1fr)` becomes `minmax(0px, 1fr)`), so the phone sheet's hero rule never
  applies and the drawn phone hero keeps the desktop's 70/56/82px spacing. It also wraps each
  `{{price}}` in its own element, so the buttons' 10px gap stands before the price. Both are
  kept as drawn.
- **Widths the boards don't draw are ours**: 1024–1239 keeps the desktop layout in a narrower
  column and shrinks the deck in steps so its fan stays clear of the copy; below 1024 the phone
  layout runs in a centred column up to 640 wide.
- **Who sees it**: `guidePaywallOn()`. Off (production until the switch's row is on), the page
  sends readers to the free guide at `/mira/guide`, as the paywall does. Kept out of search for
  now (`robots: noindex`).
- **No paid copy.** The page shows only the boards' public words. The checkout is the paywall's
  own: same route, same price check, same Stripe page.
- **The header is sticky**: `scroll-padding-top` on the root (65px, 57px on phones) lands every
  `#section` link below it. Lenis reads it too.
- **The buy links stop their click.** They keep `href="#offer"`, so a tap before the page is
  ready, or a new tab, still reaches the offer. On desktop, Lenis (`anchors: true` in
  `shared/ui/SmoothScroll.tsx`) glides to a `#` link's target from its own window listener even
  after `preventDefault`, so `BuyLink` also stops the click's propagation. A link whose checkout
  can't open brings the reader to the offer card's button, where the reason shows.
  `e2e/guide-paywall.spec.ts` checks that the page stays put.
- **Darker than the board, on purpose**: the gradient buttons (hero, offer, last call and Mira's
  send) and the Mira box's "Type how it feels…" are a little darker, so their text reaches 4.5:1
  (Mark, 5 Dec 2026). The words in the brand gradient keep the board's colors.
  `tests/landing-contrast.test.ts` holds both.
- **Not in the drawing**: the footer (above). The specialist finder line shows only while the
  guide shows its specialists.

## Checking it against the boards

`tests/landing-page.test.tsx` covers who sees the page, its words, the deck, the questions and the
checkout. For pixels, render the boards (`.dc.html` with the canvas's `support.js`, served on
127.0.0.1) and the page at 1440 and 390, then compare every text run's box and type and diff the
shots: at both widths the only differences should be the footer (the site's), the darker buttons
and placeholder, the offer's Mira line (two lines, so the card is 20px taller) and photo
resampling.
