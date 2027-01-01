# features/report

**Purpose:** Personalized report rendering at `/report` + `/report/[token]`. Section-based reveal gated by purchase plan (`essentials` | `full_report` | `core` | `all_reports`).

**Report 3.0 (V4) is what every reader gets** since it launched (2026-10-06): Report 2.0's
section components with the redesigned ones in `ui/v3/` swapped in. The older versions stay
reachable by name: V1, the pre-2.0 report and the default until then, at `?v4=0`, and
Report 2.0 at `?v2=1`. The switches are `isV4` and `showReportV2` in `ui/ReportPage.tsx`;
the header comment in `ui/v1/ReportExperienceV1.tsx` says why V1 was restored on
2026-09-12 and what was deliberately left behind (the forced paywall and the urgency
countdown).

**Entry:**

- `ui/ReportPage.tsx` — the shell: data fetch, modals, checkout, analytics, paywall
  trigger. Shared by both versions, and picks which one renders.
- `ui/v1/` — the restored pre-2.0 report (`?v4=0`): `ReportExperienceV1.tsx`,
  its own sidebar and mobile nav, and `v1/sections/*` for the components whose props
  Report 2.0 rewrote.
- `ui/ReportSection.tsx`, `ui/sections/*` — Report 2.0 sections, reached at `?v2=1`.
  `ui/reportNav.ts` holds its part order and the section ids it retired.
- `ui/report.css` — the whole report stylesheet, split out of `app/globals.css` by
  `5faa2a2c`. Carries BOTH versions' rules; also imported by `app/practice-preview`.
- `ui/reportPlaceholders.ts` — `{{USER_NAME}}`-style substitution, shared by both.
- `ui/ReportPricingModal.tsx` + `ui/paygate.css` — the Pricing 3.0 paygate (Figma 842:584 phone, 963:6 desktop).
- `ui/unlockAnchor.ts` — returns a buyer to the spot they paid from, through Stripe's success and cancel URLs.
- `logic/paywallSelector.ts` — `FIRST_PAYWALL_SELECTOR`, where the page reports "paywall reached":
  the first chapter's "Unlock Full Chapter" wall, or the fold that holds it. Part II's Summary
  gate does not count (Fatih, 16.10).
- `logic/guidedTour.ts` + `ui/hooks/useGuidedTour.ts` + `ui/v3/V4GuidedTour.tsx` — the guided
  tour (see "The guided tour" below).
- `ui/ShareReportModal.tsx`, `ui/SharedViewerBanner.tsx`, `ui/ShareVerifyGate.tsx` — share flow.
- `ui/hooks/` — `useReportData`, `useSectionFeedback` (a thumb saves the rating at once; the
  message is optional), `useReportShares`, `useReportEngagementTimers`, `useRevealOnView` (2.0's
  chart reveals) and `useChapterOpen` (false while a V4 chapter is closed or still opening, so
  the reveals inside wait for it).
- `feedbackSections.ts` — the section ids `app/api/report-feedback/route.ts` accepts: the
  report's sections plus the ids only the page rates.
- `server/personalReport.ts` — personalization composer.
- `server/access.ts`, `server/planAccess.ts`, `server/shareAccess.ts`, `server/shareVerify.ts` — paywall + share access gates.
- `server/archetypeSlug.ts` — URL slug ↔ archetype name (includes legacy alias map for V8 renames).
- `logic/initialUnlock.ts` — the initial unlock (€1.99, Marcus 19.10): a succeeded payment with
  the plan key `initial`. It is no plan and no tier. `getReportAccessPlanForSubmission` reports
  it as `initialUnlock`, and `/api/report` then opens the `summary` gate for the reader's own
  archetype: the Core Archetype card and the Summary in full, nothing else. The pay screens keep
  selling, with €10 off the full report. Preview it with `&plan=initial`.
- `server/contentGating.ts` — essentials/full/all gating logic.
- `server/emails/` — report-related email templates (essentials/full/all, share, discount + A/B variants).
- API routes inline: `app/api/report/route.ts`, `app/api/report/share/*`, `app/api/report-feedback/route.ts`.

**Report V4's chapter copy is paid copy, one record per archetype.** The four designed
chapters (Typical Beliefs, Accelerators & Brakes, Challenges in Partnerships, Fantasy vs.
Reality) live in `data/report3-typical-beliefs.ts`, `data/report3-accelerators.ts`,
`data/report3-partnership.ts` and `data/report3-fantasy.ts`. Each module's `build*` runs on the
server and hands the chapter down as props, already split at the paywall. Spark Seeker's copy is
hand-set in those modules from Figma.

Every other archetype's copy is in `data/report3-copy/<slug>.ts`, one file per archetype holding
all four chapters. They were transcribed from Sanjin's Google Docs on 2026-10-01; each file's
header lists its doc ids. `data/report3-copy/index.ts` merges the files in by display name.

- **Paywall cuts.** Each record's `cuts` are read off the docs' "Paywall" comments. A cut a record
  omits takes Spark Seeker's (Figma's).
- **Client imports.** The whole folder counts as paid:
  `__tests__/security/premium-content-bundle.test.ts` rejects a runtime import of any path under
  `@/data/report3-copy` from a client file. `import type` is fine.
- **Tests.**
  - `tests/v4CopyFiles0110.test.ts` checks each file on its own.
  - `tests/v4CopyArchetypes0110.test.ts` checks every archetype's merged chapters, and
    `tests/v4ChaptersRender0110.test.tsx` draws them.
  - `tests/sparkViewsPinned0110.test.ts` pins Spark Seeker's views byte for byte.

**The slimmed report (2026-10-16).** Readers found V4 too long (Mark's PostHog review, 13.10), so
it says less. Copy follows Sanjin's four `Slimmed_*` Google Docs, layout the Figma section "Report -
Slimmed" (`1665:3278` in the Report 3.0 file), behaviour Mark's clickable prototype.

- **Part I and II.** Shorter welcome copy and one-line archetype descriptions. The archetype
  card's dimensions and the Summary are half-locked on the server (`data/report3-archetype-card.ts`,
  `data/report3-summary.ts`, both on the premium-content bundle guard), behind the Summary's gate.
- **Typical Beliefs, Accelerators & Brakes, Challenges in Partnerships.** A short universal
  opening, then sections whose heading rows fold them away (`ui/v3/V4Section.tsx`). Long copy
  shows six or seven lines under "Show all" (`ui/v3/V4Fold.tsx`). Where a locked reader's free
  copy ends, a few lines fade out into "Unlock Full Chapter" (`ui/v3/V4UnlockSample.tsx`, laid
  out by `ui/v3/V4Passage.tsx`) instead of a blurred passage and a card. The server sends that
  sample and nothing past it (`toSample` in `server/gatedCopy.ts`); the walls stay where each
  archetype's cuts put them. Fantasy vs. Reality is unchanged.
- **Chapters.** Core Insecurities, Confidence Level and Arousal Style are out of V4
  (`V4_REMOVED_CHAPTERS` in `ui/v3/reportV3Nav.ts`), and a V4 request is sent none of their copy.
  The chapter count the wizard and the premium card print is derived (`REPORT_V4_CHAPTER_COUNT`).
- **Reading time.** Every chapter head reads "Reading time: ~N min.", counted on the server from
  the chapter's full copy (`server/chapterReadingTimes.ts`: words over 225, rounded, the rate the
  designed articles' eyebrows were set at) and sent as `chapterReadingTimes`.
- **Analytics.** `report_viewed` and `report_chapter_stats` carry `report_layout: "v4_slim"`
  (`features/analytics/reportLayout.ts`).
- **Tests.** `tests/v4Slim1610.test.tsx`, `tests/v4SlimRoutes1610.test.ts`,
  `tests/v4SlimChapters1610.test.tsx` and `tests/chapterReadingTimes1610.test.tsx`.

**The guided tour (2026-10-17).** A click-through tour on a V4 report's first open in a browser
(Figma `1713:1071` › "Guided tour in context" `1755:1275`, Ready for Dev 16.10; behaviour from
Mark's prototype, tab "Guided tour"; Notion "Add the guided tooltip into the report").

- **Stops.** The chapter menu (the pill below 1280px, the sidebar from there, whose copy says "on
  the left"), Typical Beliefs' first "Show All", its chapter toggle, its "Try This" header and,
  for a reader who has not paid for the report on screen, the first locked chapter's lock
  (Power Orientation); not for a reader the EUR 1.99 gate meets right after (tour first, 30.10),
  whose four stops can't be skipped (01.11). Essentials buyers count as paid (Fatih, 17.10). Copy in
  `ui/v3/guidedTourContent.ts`, Title Case; what each stop points at in
  `ui/v3/guidedTourAnchors.ts`.
- **When.** Owners and previews, never a shared view, a probe (the persona walks' cookie) or a
  checkout return. It waits for any open window, the cookie banner's answer and its controls,
  and gives way to a reader who has already scrolled. Remembered once started in
  `localStorage["loveiq-report-tour-v1:<submission id>"]` (`guidedTourKey`), once per report so a
  reader meets it again on their next one; a preview's in `sessionStorage`, for the tab only.
  "Replay the Tour" ends the chapter menu, below its list (the walks count the list's rows).
- **While it runs.** A layer of its own on `<body>` (z-index 78, `ui/v3/guidedTour.css`) draws the
  dim with a hole and the bubble; the report under it is inert, without the shell's blur. The
  page is held without the body lock (which would stop the tour's own scrolling): the root's
  overflow, Lenis stopped, swipes cancelled. `shared/ui/guided-tour-state.ts` tells the
  scroll-driven signals the scrolling is the tour's: the plans pop-up trigger, the paywall ping,
  chapter time, `cta_seen`, scroll depth and Typical Beliefs' midline rows stand down without
  letting go. So do the entrances (sync 23.10: the scores played behind the scrim):
  `useV4Reveal` (the top three's bars and percentages, the archetype card's Match Strength,
  the A&B and fantasy surfaces), Report 2.0's `useRevealOnView` charts and `ReportSection`'s
  fade. When the tour ends, what is on screen plays; what it carried the page past waits for
  the reader and is never caught up out of sight.
- **Analytics.** `tour_started`, `tour_step_viewed {n, id}`, `tour_back {to}`,
  `tour_skipped {at, source}`, `tour_completed`, `tour_left {at}` and `tour_replayed` go to
  PostHog; a first run's start and end, and each replay, are also stored (`analytics_event`).
  Starts and ends carry `audience` (`free` with the unlock stop, `paid`
  without); each end carries `stops: [{id, ms, back}]`, every stop the run reached with its time
  on screen and its Back presses, so the AP Report page's tour table needs no event per step.
  `tour_left` is sent on `pagehide` alone, when the page goes for good (not `persisted`): a tab
  switched away and back has not left, and a page kept in the back-forward cache may come back
  with the tour still up. A run with no end at all counts as left, at no stop.
- **Tests.** `tests/guidedTour.test.ts`, `tests/guidedTourAnchors.test.ts`,
  `tests/V4GuidedTour.test.tsx`, `tests/hooks/useGuidedTour.test.tsx`, the tour block of
  `tests/ReportPage.test.tsx`, and `e2e/report-guided-tour.spec.ts`. The other report e2e specs
  start as a browser that has seen it (`mockReport` seeds the key).

**Listen to your report (2026-12-25).** A chapter that has a recording carries "Listen · 2 min" at
its head, read by an AI voice. A tap turns it into a small player in the same spot. The switch is
`report_listen` in `system_flags`, off until the owner turns it on: off, the payload has no
`chapterAudio`, the page draws nothing and the route answers 404.

- **The recordings.** `data/report3-audio/<archetype slug>/<section id>.mp3`, made once per
  archetype by `scripts/record-report-audio.ts`, and `manifest.json` with each file's seconds and
  the sha256 of the words it speaks. No public address reaches them; `next.config.js` traces them
  into the Docker image for the route alone.
- **Today's words only.** `server/chapterAudio.ts` takes a chapter's words from the builder the
  page uses and compares hashes. An edited chapter loses its button until it is recorded again;
  the script's `--dry-run` lists what is left to record.
- **One more chapter.** Give it its lines in `LINES` (`server/chapterAudio.ts`) and record it.
  Nothing else knows a chapter by name.
- **Who hears what.** `/api/report/audio` runs the report's own checks: the owner's or a friend's
  link, the EUR 1.99 gate, and `mayReadChapter` (`server/access.ts`), so only a chapter this reader
  can read in full. A locked one is 403, and the payload never names it.
- **Pieces.** iPhones ask for a piece of the file and play nothing without a correct 206 that says
  how long it is. Next.js drops `Content-Length` from every route's answer, and CloudFront then
  sends the whole file instead of the piece, so the route puts it back. Keep its test when you
  change the route or upgrade Next.
- **Others are near.** The lock screen shows "Your report" and "LoveIQ", never the archetype or the
  chapter. Nothing plays or loads before a tap, and one recording plays at a time.
- **Counted.** `report_listen_started`, `_paused`, `_rewound`, `_finished`, `_failed` and `_left`
  (the page went while it played), each with the chapter, the archetype, the position and the
  seconds heard so far (each second of the recording once), in PostHog and `analytics_event`. AP's
  Report page shows who listened, and who to the end, under Chapters. A shared view or a preview
  leaves no row.
- **On a laptop.** `SYSTEM_FLAG_report_listen=true npm run dev`, then
  `/report?preview=1&v4=1&plan=full_report`. A chapter without a recording draws nothing.
- **Tests.** `tests/chapterAudio.test.ts`, `tests/reportAudioRoute.test.ts`,
  `tests/V4Listen.test.tsx` and `scripts/__tests__/record-report-audio.test.ts`.

**The EUR 1.99 pre-unlock gate (2026-10-20).** A reader who finished the free survey meets a
forced EUR 1.99 "Core Archetype" page before their report (Figma Report-3.0 `1604:2328`, the
page `1604:2374`, its sticky bar `1650:2667`; Notion "RFD > Pre-Unlock"). Runbook:
`docs/runbooks/PRE_UNLOCK.md`.

- **Who meets it.** Decided on the server, in `/api/report`, by `needsInitialUnlockGate`
  (`logic/initialUnlockGate.ts`): the gate is on, the paywall is enforced, the reader is the
  owner, their report is in the cohort, and they hold nothing — no plan on any archetype, no
  initial unlock (paid or gifted), no live pay-to-start entitlement. Any lookup that fails opens
  the report: an outage never asks a buyer for EUR 1.99. Shared views and old reports never meet
  it, and a gated owner can't mint share links (403 `initial_unlock_required`).
- **The cohort.** `personal_report.initial_gate_cohort_at`, stamped when the survey is submitted
  while `report_initial_unlock_gate` is on (a pay-to-start reader only after their claim, and
  never one who paid or whose claim failed); `initial_gate_seen_at` is the gate's first view
  (its "paywall reached", and E07's clock). Read only through `server/initialGateState.ts`,
  which fails soft; never in the report lookup's select. A gate view is not a report open: no
  `report_session` row and no Slack journey step until the gate lets the reader through.
- **Who else reads it.** While the gate is on, the 72h 50% email (which stops its run if the
  cohort can't be read) and the unlock-feedback email skip the cohort; an unreadable switch
  reads as on for them (`readInitialUnlockGateSwitch`). The brain's A/B readouts leave it out
  of the price lists whatever the switch says (pricing pins it to A3) and never count a
  EUR 1.99 as a report bought; the digest's SQL readouts don't yet (see the runbook).
- **The answer.** A gated owner gets `buildInitialUnlockGatePayload` instead of the report —
  price, credit, guarantee, the token and the submission id, nothing of the report —
  `useReportData` turns it into `status: "gated"`, and `ReportPage` draws
  `ui/gate/InitialUnlockGate.tsx` in its place: a page of its own, never a pop-up.
- **Tour first (30.10).** Marcus's card "Lets first do the tour > Then open the pre paygate"
  (sync 30.10). A gated owner's first open on the V4 page (never met the gate, not a probe)
  is answered with the report under the guided tour, and who they are left out (Fatih, 30.10):
  `server/tourFirstReport.ts` builds an ALLOW-LISTED payload (no archetype name anywhere, no
  percentages, no card or Summary, Typical Beliefs locked with the name taken out of its words,
  every other copy null, no quotes) with the gate's payload as `initialGate`; no seen stamp, no
  `report_session`, no Slack step. The page (`tourFirst` in `ReportPage`) veils the card and the
  top three (`V4IdentityVeil`, `V4TopThreeSection veiled`), locks every chapter but Part I's
  two and Typical Beliefs (the menu says so too), sells nothing (no plans, sticky bar, paywall
  ping or `report_viewed`; a lock leads to the gate) and runs the tour's first four stops (no
  lock stop; `audience: gate`, since 03.11, AP's "Before the €1.99 page"), which can't be
  skipped (Mark, 01.11): no "Skip Tour", Escape
  ends nothing, and Back steps back a stop, nothing on the first (`V4GuidedTour`
  `skippable={false}`; `useCloseOnBack`'s `rearmKey` takes the Back catch again), so these runs
  end `completed` or `left`, never `skipped`. As the tour ends (`useGuidedTour` `over`), or at once where it
  won't run (seen before, a probe, `?anchor`, `?leave=pre`, not V4), or when the reader scrolls
  first or ~12 s pass without a start, `useReportData` `meetInitialGate` swaps in the gate it
  carried and asks `/api/report?…&gate=now`, which answers with the gate alone and stamps
  `initial_gate_seen_at`. So a reader who leaves mid-tour has no seen stamp (no E07, not in
  "Saw the €1.99 page") until they come back. Preview: `/report?preview=1&v4=1&gate=tour`.
- **The way out.** "Not ready to unlock yet", top left, for every reader, opens the gate's exit
  page on the same URL (`?leave=pre`, below). Until 28.10 it led to the landing page (sync 26.10,
  Marcus: "there is no such thing as back"). It still counts as `initial_gate_back`, now with
  `to: "exit_page"` (`GATE_NOT_READY_TO`, `ui/gate/gateContent.ts`).
- **The browser's own Back (04.11).** On the gate, it opens the same exit page
  (`ui/gate/useGateBack.ts`, wired in `ReportPage` while the gate is on screen). After the survey
  it used to go back to /survey's "already finished", whose "Open my report" led straight back.
  - The gate is caught as an overlay is (`useCloseOnBack`): a same-URL entry for a desktop's Back
    and an iPhone's swipe, heard by `shared/ui/overlay-history.ts`'s popstate listener, and a
    CloseWatcher for Android's back, held by `useCloseOnBack`. Neither lives in a component the
    Back unmounts.
  - overlay-history takes over an entry this load of the page pushed, so after "Not ready" →
    "Maybe later" the next Back is caught at once. It never takes one an earlier load pushed
    (a reload, a return from another page).
  - `PreUnlockExit` answers Android's back on the exit page with `closeExit` (`useExitCloseRequest`),
    a script's `history.back()` that Chrome's back button can't skip past.
  - Escape does nothing on either page. History restores no scroll from the tour through both
    pages (`ReportPage`'s hold).
  - Stored once a page as `initial_gate_browser_back`, only for a Back that opened the exit page
    (`openExit` says whether it did; a Forward press onto it is no Back).
  - Desktop limit: Chrome's toolbar Back skips entries a page added without a tap, and the
    catch's entries after a Back are added without one, so two Backs with no tap between them
    still leave (`docs/runbooks/PRE_UNLOCK.md`). Paying replaces the catch's entry with Stripe
    (`useInitialUnlockCheckout`, as the pricing modal does), so Back from Stripe meets no
    duplicate report.
- **The exit pages (28.10).** Marcus's "Paygate exit pages" canvas, in `ui/gate/exit/`: one page
  (`PaygateExitPage`), two stages, each on the report's URL as `?leave=pre` / `?leave=full` on a
  history entry of its own (`exit/exitHistory.ts`, a native `pushState`: no refetch, no jump to
  the top), so the phone's Back closes it; `ReportPage` drops the parameter where it means
  nothing.
  - `pre` stands in for the gate (`PreUnlockExit`). The gate stays mounted, hidden, under it:
    it keeps the submission bound, and Back finds it as it was. Under its guarantee, Marcus's
    box, in his words (29.10; his copy since 30.10): "Don’t lose your results · You invested 14
    minutes into your answers…",
    the minutes the reader's own (`surveyMinutes` on the gate payload: the time on the
    questions in `survey_behavior_event`, a pause cut to 2 minutes, not the survey's clock
    `survey_submission.duration_ms`, which counts pauses; none outside 3–90, no number when
    unreadable). "Maybe later" and the header's
    arrow both go back to the gate, whose "Not ready to unlock yet" opens this page: the loop
    has no way off the report (Marcus, 30.10). On either half of the picker, Marcus's EUR 0 card
    sits between the guarantee and that box (9 Dec): its "Unlock for €0" counts a press
    (`exit_zero`), goes back, and the gate opens its "Are you sure?" sheet
    (`GATE_ZERO_SHEET_EVENT`); it never claims EUR 0 itself (`docs/runbooks/PRE_UNLOCK.md`).
    I1's "Open it for €0" (18 Dec 2026) links with `?free=1` (`ZERO_SHEET_PARAM`): the gate opens
    with the same sheet up (`openZeroSheet`, read once), no tour first, and `ReportPage` drops the
    parameter in a layout effect ahead of the gate's Back catch, so no history entry keeps it.
  - `full` is a dialog over the report for a EUR 1.99 holder (`FullReportExit`; the full-report
    quote's `creditKind: "initial"`), opened by the plan picker's "Not ready to unlock yet",
    which takes the place of its × for them (`onNotReady`). Tapping outside, Escape and Back
    still just close the picker. "Back to my open chapters" returns to the chapter the plans
    were opened from, and so does a cancelled checkout from it.
  - Both make the case (the 14-day guarantee, why it is worth unlocking), ask "Not today? Tell
    us why." (`ExitReasons`: seven reasons fitted to the stage, shuffled per reader,
    "Something else" last with a box for a sentence), and offer the same unlock again. No
    deadline on the credit: none exists. Trustpilot shows only with the site's switch on and
    both numbers configured (`ui/gate/TrustpilotBadge.tsx`, since 9 Dec also under the picker's
    price card). E07's gift readers are told the EUR 10 is theirs, not earned
    (`initialUnlockSource` on `/api/report`).
  - Events `paygate_exit_*`, stored; the sentence under `metadata.answer_text`, masked in the
    team export and Jarvis. Every reason tap is sent as it is made, up to twelve a visit, then
    the last choice as the reader leaves (`ExitReasons`). AP's Payment page showed them in a
    "Paygate exits" section until Marcus's Payment board of 24 Nov 2026 (removed 27 Nov); the
    events are still stored, and nothing on AP reads them now.
- **Payment logos.** `ui/PaymentLogos.tsx` draws `PAYMENT_MARKS` as the official logos (Figma
  "Payment Icons", LoveIQ file 11482:1487; `public/payment-logos/official`), the same row on the
  gate, the plan picker and both exit pages (Marcus, 29.10). Pay to start keeps its own wallet
  badges.
- **What it opens, in numbers.** Three chapters in full and four partly open, counted off the
  gate's map from Part 2 on, as the report counts chapters (Eman, 27.10: Part 1 is its welcome)
  (`ui/gate/gateChapters.ts`). The card, the EUR 1.99 pay-to-start page, E06, E07 and
  a EUR 1.99 buyer's pre-report map say the same, and `tests/gateChapterCounts.test.ts` holds
  them to it. A free reader's map draws the Core Archetype partly open, as their report has it
  until the EUR 1.99 (`wizardDrawer` in `features/survey/ui/wizard/wizardContent.ts`).
- **Buying it.** `POST /api/stripe/initial-unlock` (plan `initial`, EUR 1.99 from pay to start's
  `PRE_OFFER`) → Stripe → fulfillment records a payment with `metadata.plan = "initial"` and
  never touches `personal_report.payment_*` (pay to start's EUR 1.99 does, and so do its
  refunds: `wroteReportPaymentFields`) → E06 (`server/emails/initial-unlock.ts`) → the
  return page sends the reader to `/report/<token>?unlocked=initial`, which opens at the top.
  The reader then has the Core Archetype card and the Summary, and EUR 10 off the full report
  on arm A3 (EUR 19.99, the credit on Stripe's line, so codes still work).
- **E07, day 1.** `app/api/cron/initial-unlock-gift` gives 80% of the readers still unpaid a
  day after the gate the unlock as a EUR 0 payment (`metadata.gifted = "e07"`) and E07
  (`server/emails/initial-unlock-gift.ts`); 20% are held out (`initial_gift_arm`). Behind
  `initial_unlock_gift_email`. Left out of both arms: a reader who paid (refunded or disputed
  included), one whose address is suppressed or can't be checked yet, and a report whose
  person already has an arm on another one (a retake). The gift is never a sale: admin readers leave it out
  (`features/admin/tests/payment-gift-exclusion.test.ts`).
- **Previews.** `/report?preview=1&v4=1&gate=1` draws the gate off production, and with
  `&leave=pre` its exit page; `/report?preview=1&v4=1&plan=initial` the report after the
  EUR 1.99, with `&leave=full` the full report's exit page (`&gift=1`: E07's wording); the emails at
  `/api/dev/email-preview?template=initial-unlock` and `…=initial-unlock-gift`. A preview buys
  nothing: its buttons open the preview of what was bought (`plan=initial` or the plan pressed,
  `ui/previewCheckout.ts`), never a checkout for the browser's own last survey.
- **Tests.** `tests/initialUnlockGate.test.ts`, `tests/initialGateState.test.ts`,
  `tests/InitialUnlockGate.test.tsx`, `tests/initialUnlockGift.test.ts`,
  `tests/gateChapterCounts.test.ts`, the gate blocks of
  `tests/report-handler.test.ts`, `tests/ReportPage.test.tsx` and
  `tests/hooks/useReportData.test.ts`, and `e2e/report-initial-unlock-gate.spec.ts`. The exit
  pages: `tests/PaygateExitPage.test.tsx`, `tests/ExitReasons.test.tsx`,
  `tests/exitContent.test.ts`, `tests/ReportPricingModal.dismiss.test.tsx` and
  `e2e/report-paygate-exit.spec.ts`; the logos, `tests/PaymentLogos.test.ts`; a preview's
  buttons, `tests/previewCheckout.test.ts`.

**Belongs:** report rendering, plan-based gating, share verification, personalization.

**Does NOT belong:**

- Stripe / checkout (use `features/checkout/`).
- Pricing math (use `features/pricing/`).
- Scoring engine (use `features/scoring/`).

**Related:**

- Generated `data/report-*.ts` files (archetypes, general, practice-tendencies, summary) — regenerated via `scripts/regenerate-archetypes.js`, `scripts/convert-report-content.js`, `scripts/convert-summary-docx.js`, `scripts/generate-practice-tendencies.js`.
- Legacy archetype-slug aliases live in `server/archetypeSlug.ts` to keep old report URLs resolving after V9 rename.
