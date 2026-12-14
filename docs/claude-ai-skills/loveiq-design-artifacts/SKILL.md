---
name: loveiq-design-artifacts
description: Use whenever you create, rename, share, look for or update a design artifact for LoveIQ or Applied Psychometrics (a Claude Design canvas, prototype, mockup, design system or component library, or a link to one in Notion or Slack). Also use when someone asks what a page or email looks like live, where the design for something is, or to refresh the production mirror after a release. It holds the naming rule, where every design artifact is listed, and how the production mirror works.
---

# LoveIQ design artifacts

Three rules keep design work findable:

1. Name every design artifact the same way before you share it.
2. List it in the Notion page "Design Links".
3. Start from the production mirror, the copy of what is live. Never design from memory or an old file.

## 1. Naming

Title: `Area / What / Status`

- **Area**, exactly one of: Landing page · Survey · Paywall & funnels · Report · Guides · Mira · Emails · Website · Brand · Analytics Admin. It matches the Category in Design Links, so a title and its row always agree.
- **What**: the thing in plain words, one to four of them: "Production mirror", "Component library", "Hero test", "Name and email capture". No "LP", "final", dates or names: the status says where it stands.
- **Status**, exactly one of: **Live** (what customers see today), **Draft** (being designed), **Review** (waiting for sign-off), **Archive** (replaced or dropped).

Examples: "Landing page / Production mirror / Live", "Survey / Name and email capture / Draft", "Mira / Product overview / Review", "Brand / Positioning / Live".

- When the status changes, rename the artifact. The link stays the same.
- Before you share an artifact whose title breaks the rule, rename it first.
- Boards inside a canvas are named for their screen, then the device: "Survey · Consent · Phone".

## 2. Where design artifacts are listed

Notion › **Design Links**: one row per artifact. Name = the artifact's title, Category = its Area, Link = its share link.

- When you share a new artifact, add its row in the same step.
- Share it with the organization (Share › Loveiq), not one person at a time.
- New designs use the organization's default design system, "Applied Psychometrics - Final" (since 14 Dec 2026). Never pick an older LoveIQ or Applied Psychometrics design system, even one with a similar name.

## 3. The production mirror

Eight canvases, one per journey step, show what is live on `www.loveiq.org`. Each board is a frozen copy of the live page, built from its real markup and styles: phone 390 px and desktop 1440 px wide (emails: phone and a 720 px mail pane), with sample data, never a real person's.

- [Landing page](https://claude.ai/artifact/1YC5MmYAiLvD6B2zNbEzSR)
- [Survey](https://claude.ai/artifact/SstJ5eenBjZqDVvsgwZa6J)
- [Paywall & funnels](https://claude.ai/artifact/MVFNQ5EF7n33wPzwjDoHd3)
- [Report](https://claude.ai/artifact/LSZs32MBpNF9ekLCVHcuSa)
- [Guides](https://claude.ai/artifact/Xcb8WyWKDvz44sv36DKopN)
- [Mira](https://claude.ai/artifact/3FAh3VWtmVLUxMRumAzjuY)
- [Emails](https://claude.ai/artifact/46EqP4ZHL2U1bd8TqUA9Jm)
- [Website](https://claude.ai/artifact/L4P4tdRnuLXxXs3wLcTyGQ)

Rules:

- **To design a change**, duplicate the board into your own canvas (named by the rule above) and work there. Don't edit the mirror: the next refresh overwrites it.
- **Running tests**: each live arm has its own row: landing video vs pain-point page C, today's survey vs Survey 2.0, the two price pickers.
- **Not in the mirror**: Mira's signed-in screens (they can't be opened on production without writing data), Stripe's own checkout page, and screens behind a switch that is off. Videos and embeds show as stills.

## Refreshing the mirror (engineering)

It refreshes itself. A cloud scheduled task in Claude Code, "LoveIQ production mirror refresh", runs every 3 hours: it compares the live release (`www.loveiq.org/api/build-info`) with the release on the canvases, and after a release it runs the steps below. It publishes only when every screen passes, and otherwise publishes nothing and reports why.

By hand, in Claude Code, in the loveiq repo at the released commit:

1. Run `npm run mirror:capture`. It renders the live emails and captures every screen in `scripts/production-mirror/screens.mjs` from `www.loveiq.org`. Captures are zero-write: only GETs reach the site, the probe cookie stops visit rows, and consent is "reject all". Exit 1 means a screen failed or a write escaped. Fix that before you publish.
2. Fetch Claude Design's runtime with Claude's artifact tools (read a file of a canvas): `artifact-type/dc-runtime.js` of any of the canvases above, saved as `tmp/production-mirror/dc-runtime.js`. Then run `npm run mirror:check`. It renders every board with that runtime and compares it with the live screenshot. Exit 1 means a board differs by more than 0.5% of its pixels, or its height changed.
3. Publish each folder `tmp/production-mirror/<canvas>/project/` to its canvas: list its files first, then publish the folder with the artifact tools (patch, at most 256 files a call), removing boards that no longer exist. Never remove `assets/` or `css/` files: the staging boards below use them too. The canvas slugs are in `screens.mjs` (CANVASES). Keep the same canvases, so the links never change.
4. When a release adds, changes or retires a screen or a test arm, update `screens.mjs` in the same PR.

Mira signed in and Stripe's checkout page can't be captured from `www.loveiq.org` without writing to it, so they come from staging (the same code, a sample account, Stripe's test mode). Refresh them by hand when a release changes them:

1. With the staging password in `STAGING_PASSWORD`, run `npx tsx scripts/production-mirror/staging.mjs mira tmp/stg`, and put the code Mira emails to `ec+mira-sample@loveiq.org` in `tmp/stg/code.txt`. Then run `npx tsx scripts/production-mirror/staging.mjs stripe`.
2. Run `MIRROR_STAGING_STATE=tmp/stg/state.json MIRROR_STAGING_CHAT=<the chat id it printed> npx tsx scripts/production-mirror/capture.mjs --release <live sha>`, then `npm run mirror:check`, and publish the Mira and Paywall canvases as above.
3. Commit `scripts/production-mirror/kept/`, so the automatic refresh keeps these boards on their canvases.

## House rules for what you design

- Eyebrow text (the small label above a heading or a section) is never in capitals: write it in sentence case and never set `text-transform: uppercase` on it (Mark, 14 Dec 2026). This holds for every new page, email and design; existing designs keep theirs until they are redrawn.
