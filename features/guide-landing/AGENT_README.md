# features/guide-landing

The body confidence guide's landing page, `/guides/body-confidence` (`app/guides/body-confidence`).
Mark's boards, 5 Dec 2026, on the "Body Confidence Guide" canvas: `PGF-Landing-v6x1-improved-statsD`
(1440 wide) and `PGF-Landing-mobile` (390). It sells the guide that `features/guide-purchase`
locks: the offer card's button starts that checkout, and every other button scrolls to the offer.

## How it is built

- `ui/GuideLanding.tsx` is the page, a server component, in the boards' order. Only the moving
  parts are client components, and each gets its words as props: `HeroDeck.tsx` (the preview
  deck, its tabs and "Meet Mira first"), `LandingFaq.tsx`, `OfferButton.tsx` (the guide's
  `useGuideCheckout`). The quotes row is the guide's `ScrollStrip`, a tab stop only while it
  scrolls sideways (phones).
- `content.ts` holds the boards' words, character for character (’ “ ” – and no-break spaces as
  drawn). The price and the guarantee come from `features/guide-purchase/logic/journey.ts`.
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
- **Not in the drawing**: the footer is the site's (the board's source marks it "same as
  loveiq.org"), so its Legal column adds Cookie Policy, Cookie settings (#892) and Terms of Use,
  in `features/landing/ui/FooterSection.tsx`'s order. The specialist finder line shows only while
  the guide shows its specialists.

## Checking it against the boards

`tests/landing-page.test.tsx` covers who sees the page, its words, the deck, the questions and the
checkout. For pixels, render the boards (`.dc.html` with the canvas's `support.js`, served on
127.0.0.1) and the page at 1440 and 390, then compare every text run's box and type and diff the
shots: at both widths the only differences should be the footer's three added rows and photo
resampling.
