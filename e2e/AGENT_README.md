# e2e/

End-to-end browser tests using Playwright. Tests run against a production build across 5 browser projects (Desktop Chrome/Firefox/Safari, Mobile Chrome, Mobile Safari).

## Key Conventions

- Run with `npm run test:e2e` (builds prod, starts server, runs all browsers).
- E2E tests belong in CI only, never in pre-push hooks (they take 3-6 minutes).
- A spec that taps its way through a page calls `instantScroll(page)` (`fixtures/instant-scroll.ts`) before navigating. Playwright scrolls a target into view before each click, the site's smooth scrolling animates that scroll, and in WebKit the release can land after the page has moved, so the click is lost.
- A width check uses `pageOverflow(page)` (`fixtures/page-width.ts`), never `document.documentElement.scrollWidth`: `html` and `body` clip sideways overflow (`overflow-x: clip`), so that read always equals the screen's width and cannot fail. A bar pinned to the top (`position: fixed`) never adds to the page's width either: check its parts' edges (`expectBarFits` in `page-width.spec.ts`).
- Use `data-testid` attributes for stable selectors. When a locator matches multiple elements (e.g., nav links in desktop + mobile menus), use `.first()` or scope to a container.

## Test Files

| File                         | Scope                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| `smoke.spec.ts`              | Critical paths (homepage loads, nav works)                                                 |
| `navigation.spec.ts`         | All navigation links and routing                                                           |
| `pages.spec.ts`              | Page content and metadata                                                                  |
| `interactions.spec.ts`       | Forms, buttons, interactive elements                                                       |
| `a11y.spec.ts`               | Accessibility (axe-core WCAG checks)                                                       |
| `admin.spec.ts`              | Admin sign-in page and the signed-out redirect                                             |
| `survey.spec.ts`             | Survey wizard flow                                                                         |
| `survey-2.spec.ts`           | Survey 2.0 (`?order=survey2`): the short guide, its consent, all 61 screens, the details   |
| `survey-guide-fit.spec.ts`   | The short guide's cards and the consent fit the screen, the cookie banner up or answered   |
| `visual-regression.spec.ts`  | Screenshot comparison tests                                                                |
| `landing-hero-video.spec.ts` | The video page, landing arm A (round 4): the hero video (playback stubbed)                 |
| `landing-pain-point.spec.ts` | The new page, landing arm B (round 4): survey links, question 1, film, FAQ, footer, widths |
| `report-guided-tour.spec.ts` | The report's guided tour on a first open, and its replay                                   |
| `pay-to-start.spec.ts`       | Pay to start: the page, its checkout button, the status page (APIs stubbed)                |
| `guide-strips.spec.ts`       | Mira's guide on phones (Mark, 3 Dec): strips land and stay; logo, weeks, typical rows      |
| `page-width.spec.ts`         | No page wider than a phone: /about's orbit and captcha, the guide's hero, the top bars     |
