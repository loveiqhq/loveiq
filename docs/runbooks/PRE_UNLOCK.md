# Pre-unlock: runbook

<!-- cspell:ignore dont -->

The forced EUR 1.99 gate (Notion "RFD > Pre-Unlock", Figma Report-3.0 `1604:2328`): a reader
who finished the free survey pays EUR 1.99 for their Core Archetype before their report
opens, and gets EUR 10 off the full report with it. How it works is in
`features/report/AGENT_README.md` ("The EUR 1.99 pre-unlock gate"); this page is what to do
with it. Everything ships switched off.

## Launch, in this order

1. **The migration, staging first.** `supabase/migrations/20261020090000_initial_unlock_gate.sql`
   adds the gate's four columns to `personal_report` and its two flags, both off. Apply it to
   the staging database and check staging, then to production with the release that carries
   the code. Never `db push`: the repo's migrations and the live schema differ, so compare
   with a dump first. The rollback is
   `supabase/rollbacks/20261020090000_initial_unlock_gate_down.sql`. Until the migration is
   applied the gate cannot open: its flag's row does not exist, and a missing flag is off.
2. **The ads.** The search ads promise a free report. Before the switch, Sanjin Studenovic
   checks every ad's copy and changes what the gate makes untrue.
   **Done 27.10:** Sanjin moved the live ads to 15 minutes and 17 chapters; the last "Free
   result … 50+ page" description and two headlines of Competitor Blueprint Only were changed
   through the Ads API the same afternoon (every live ad text checked: none says free, 9
   minutes or 50 pages). The paused campaigns (Brand, Core Discovery, Problem Awareness) still
   say "Free report" and "50+ page": change them before switching any of them back on.
3. **Switch it on.** `PATCH /api/admin/system-flags` with an admin session, as
   `docs/runbooks/DISASTER_RECOVERY.md` §3 shows, with
   `{"key":"report_initial_unlock_gate","enabled":true}`. Only surveys submitted from then on
   are gated; the change reaches every instance within 30 seconds (the flags' cache). The
   price test stops drawing new readers at the switch (the cohort is quoted on A3): conclude
   it in the experiment registry and take `pricing` out of `LIVE_AXES`
   (`features/admin/server/experiment-readouts.ts`), or the brain's tool keeps reading it as a
   live test whose new readers are all "not attributable". The brain's readouts leave the
   cohort out of the price lists and never count a EUR 1.99 as a report bought; other tests
   (landing, survey) go on.
   **Before switching on**, do the same in the SQL readouts the daily digest and
   brain-reconcile use (`get_axis_funnel_daily`, `get_arm_cohorts`), as
   `20261018130000` did for pay to start: today they count the cohort in A3 and a EUR 1.99
   as a purchase (Fatih's data task: split the EUR 1.99 out of the digest).
   **Switched on 27.10, 14:38 UTC.** Registry #5 completed (no winner: 0 of 91 against 1 of
   91 bought) and `pricing` out of `LIVE_AXES`. Fatih's digest readouts follow in his own
   PR; until then the digest's pricing axis counts the cohort in A3, so read past it.
4. **Check it.** Take the survey in a fresh browser with an address that isn't a team one: a
   team address (`@loveiq.org`) makes the payment a staff test (`is_test`), and test payments
   carry no EUR 10 credit, so it would show EUR 29.99. The gate follows the wizard. Pay
   (sandbox: Stripe's test card; production: a real card, refunded after). The report opens
   at its top with the Core Archetype card and the Summary open, and its pay screen offers
   the full report at EUR 19.99 ("€10 credit applied" on Stripe's page). E06, "Your Core
   Archetype is unlocked", arrives. In the database the report has `initial_gate_cohort_at`
   and `initial_gate_seen_at`, and the payment `metadata.plan` = `initial`.
5. **E07, from day 1.** A day after the switch at the earliest, when the first gated readers
   reach day 1: `{"key":"initial_unlock_gift_email","enabled":true}`. Switch it on within two
   days of a reader's first sight of the gate, or that reader ages out of E07's one-day window
   with no arm, in neither group (the window is one to two days after it). The cron runs
   hourly at :47, on production only; each run logs its summary (`gifted`,
   `skipped…`, `failed`), and #ops hears about a stalled cron after three hours. One draw per
   person: a retake's report is left out once the person has an arm.

## The archetype on the gate (Mark's redesign, 12 Nov 2026)

Mark's redesigned EUR 1.99 page (Claude Design `HcHeTUFfEgmg62qqktHSMU`, "€1.99 Pre-Paywall ·
mobile") opens on the reader's Core Archetype: its match ring, its one line
(`report4ArchetypeBlurbs`), and five aspect cards from the report's archetype card, core
motivation and communication open, initiation, attachment and power locked. Their verdicts show;
their sentences travel only as same-shape stand-ins under the blur
(`features/report/server/gateReveal.ts`). "Why you should unlock your Light Report" follows, then
the gate's own card (titled "Your Personal Light Report", without its description line), map,
reasons and reviews.

- **Switch:** `report_gate_archetype_reveal` (system flag, off when its row is missing). With it
  on, Mark's 50/50 runs (13 Nov: "a 50/50 split of only the paywall change"): `/api/report`
  adds `reveal` to the gate's payload, the tour-first one included, for the half whose survey
  session hashes to `reveal` (`shared/experiments/gateRevealArm.ts`, salt `gate_reveal_2026_11`),
  and `revealArm` for both halves. The page draws the new top whenever `reveal` is there.
- **One arm for the whole run** (Fatih, 14 Nov), and every reader meets every sheet (Mark's
  write-up, 16 Nov, the round-2 thread):
  - **Variant B, the new page's half:** the survey's halfway sheet and report map, the wizard's
    map and the tour's chapter menu name the new page's offer: Core Archetype Free, the Light
    Report €1.99 (`features/report/logic/lightReportMap.ts`, offer `light`).
  - **Variant A, today's page's half:** the same sheets, in Mark's €1.99 versions: the halfway
    sheet's one locked step "Unlock your Core Archetype for €1.99", and a map, wizard map and
    menu with the Core Archetype in the €1.99 (offer `price`). Then today's page.
  - The survey's reply names the half (`initialGateArm`) so the wizard's map can follow it; the
    report's tour menu reads `revealArm`. With the switch off nothing changes: no halfway sheet,
    no map, and the wizard and menu say what they said before the test (offer `today`).
  - Since 8 Dec 2026 the survey's report map is no longer this test's: it is Mark's "How to read
    your report", which names no amount and runs only with Choose your price
    (`CHOOSE_PRICE_SHEETS`, docs/survey.md).
  - The offer, the price, the guarantee and the emails are the same in both (Mark's answers 1,
    2, 4 and 5). His hypotheses: A, readers told of the €1.99 halfway through finish and buy
    knowing it; B, a minimal archetype keeps them from feeling cheated of the free result they
    started for.
- **Reading it:** `experiment_exposure` with `experiment: gate_reveal_2026_11`, `surface: gate`,
  in both halves, once per gate view; `utm_tracker.gate_reveal_arm` on submissions made while it
  runs (the same arm comes back from `session_id`). Count from the day the switch went on, leave out
  readers who paid before the survey, and judge on EUR 1.99 sales per gate view.
  - Since 24 Nov 2026 a report checkout's payment carries its buyer's half too,
    `payment.metadata.gateRevealArm` (off the survey's stamp, so Metabase and exports split
    sales without a join; null when the survey has none), and every Slack post names it:
    #incoming-surveys, #payments' "Experiments they were in" and #report-reactivations. A
    survey begun straight on /survey was stamped no arm until then: its first page now starts
    the tracker before the arms join it.
- **Live since 17 Nov 2026, 09:01:50 UTC** (`GATE_REVEAL_START_AT`; the page, the sheets that
  follow the arm and the stamp all began with the switch). Registry #11 decides it on EUR 1.99
  payments per free finisher. Read it on AP-Analytics › Payment › "€1.99 page test": per half,
  free finishers, who reached the page (`personal_report.initial_gate_seen_at`), who paid EUR 1.99
  (the Pre-unlock tiles' rule, so E07's €0 gift does not count), both rates and full-report
  purchases, with the shared readouts' "too early" floors (`features/admin/server/ap/gate-reveal-test.ts`).
- **Where the board and today differ, the page says today's:** a 14-day guarantee (the board's 7),
  "3x full chapters" (the board's 4×), and the credit "toward your Full Report" (the board's
  "Premium Report").
- **Previews:** `/report?preview=1&v4=1&gate=1&reveal=1` (the page alone) and
  `&gate=tour&reveal=1` (the first open: the tour's anonymous report, its menu naming the new
  offer, then the page), with `&archetype=<slug>` for another archetype.

## Choose your price (Marcus's RFD, 24 Nov 2026)

Ended at the picker test's release (next section): from then on every reader chooses a price.

Marcus, #all-loveiq, 24 Nov: "Replace & Retire the 'Core Archetype shown' pre-payment wall /
funnel with the new 'Choose your price' … two version a) 1.99 to pre-unlock b) choose your
price to pre-unlock". The design is the board "Paygate · €1,99 (Figma recreation) copy 2" in
Claude Design "Paygate exit pages" (`DcAp94scdVtH6pPTfFmRFp`, board link `42c8ab1355e3`); the
readout is "Assessment A · Payment copy" in the AP canvas (`5SkhvkohZMdPfohcbwgPCz`, board link
`18c795d17902`).

- **Switch:** `report_gate_choose_price` (system flag, off when its row is missing; insert the
  row, the admin PATCH only updates one). While it is on, the reveal above is retired whatever
  its own switch says (`gateRevealArmFor` gives no half), and the same session split
  (`shared/experiments/gatePriceArm.ts`) gives the half that met the reveal **Choose your
  price** (`choose`) and the other today's page (`fixed`). A reader whose survey sheets told
  them the archetype was free can still take it for EUR 0, as an own amount of 0 (below).
- **The page** (`features/report/ui/gate/GateChoosePrice.tsx`): today's gate with the board's
  changes only: "Unlock Your Sexual Archetypes", the card "Pay What Is Fair to You, Choose a
  Price." with four tiles (EUR 1.99 "If money is tight", EUR 6.99 "Recommended" and picked as
  the page opens, EUR 19.99 "Support our research", the reader's own amount, EUR 0.50 to 100),
  "One-time payment, no subscription" as the first line under the guarantee, and the box "Why
  You Choose the Price" with the income guide. The button and the sticky bar follow the pick.
  Prices, options and limits: `features/report/logic/choosePrice.ts`.
- **EUR 0 (Marcus's hotfix, 27 Nov 2026,** boards "Paygate · €1,99 (Figma recreation) copy 3"
  and "Custom €0,00 · Are you sure?"): the EUR 0 tile ("Paying nothing is fair") gave its place
  to EUR 1.99 (`tight`). A reader who types 0 as their own amount sees "Get my result for free",
  and either button opens the sheet "Are You Sure? €0.00 Means Free." (`GateZeroConfirm`): why a
  payment helps, the income guide, the three prices (EUR 6.99 picked) with "Unlock for …", and
  "Yes, continue for free", the only way EUR 0 is sent (`priceOption: "free"`, as before). It adds
  no history entry: Escape, its handle, the page behind it and a phone's back close it; a
  browser's Back opens the exit page as on the gate, and the sheet closes with it.
- **Paying:** `POST /api/stripe/initial-unlock` takes `priceOption` (and `amountCents` for an own
  amount), reads the survey's session and charges only when the server deals that reader the
  `choose` half: EUR 1.99, 6.99, 19.99 or the amount. EUR 0 skips Stripe: a succeeded EUR 0 `initial`
  row (`metadata.priceOption = "free"`, `grantChosenFreeInitialUnlock`), then the report opens.
  One per report: `payment_chosen_free_once` (20261127210000) refuses a second at the same moment.
  Every price carries the EUR 10 credit (`getReportCredits`). The full report's exit page names
  the price paid ("You earned it with your €6.99 unlock"), and a EUR 0 choice is worded as the gift.
- **The halves elsewhere** (Fatih, 24 Nov): the choosing half skips the halfway sheet and the
  report map (nothing in them was true of its page; since 8 Dec the map is Mark's "How to read
  your report", which every reader who chooses meets), its wizard map and tour menu name no price,
  and its exit page says "Choose your price" where it said EUR 1.99, both buttons back to the
  picker. Today's page's half is unchanged: its EUR 1.99 sheets, wizard map, menu and exit page.
- **Records:** the survey's server stamps `utm_tracker.gate_reveal_arm` = `fixed` or `choose`
  (same key, so the funnel digest's list of tracker stamps needs no change); payments carry it as
  `metadata.gateRevealArm`, with `metadata.priceOption` and `currentPrice`. Exposure:
  `experiment: gate_price_2026_11`. Slack: "€1.99 page: _Choose your price_ (new page)" or
  "_Fixed €1.99_ (today's page)".
- **Reading it:** AP-Analytics › Payment › "Pre-unlock price test: €1.99 vs choose your price"
  (`features/admin/server/ap/gate-price-test.ts`), in #11's place: per half, free finishers,
  reached, paid, pay rate, average price, revenue per finisher (the decider) and full reports;
  under B its paid picks and the EUR 0 claims, named and shaded as Marcus's board draws them. The
  sentence under the table doesn't call it until every price has 5 paying readers in its half
  (the board's bar). #11's readout on the Funnel and paywall page keeps the price test's
  finishers out of both its halves.
- **Previews:** `/report?preview=1&v4=1&gate=1&price=1` (Choose your price) or `&price=0` (today's
  page), and `&gate=tour&price=1`; the survey with `?price=1&reveal=1&sheets=all` (the choosing
  half, no halfway sheet or map) or `&reveal=0`.
- **Not in it:** the emails still say EUR 1.99 (I1, I2), and AP's other sections, which Marcus's
  board also changes, are Eman's.

## Choose your price for everyone, with Marcus's EUR 3.99 picker (7 Dec 2026)

The sync of 7 Dec retired the fixed EUR 1.99 page: Choose your price earned the same per finished
survey and unlocked far more reports. Marcus, #all-loveiq, 7 Dec: "retire 'fixed €1.99' and start
a new experiment based on the 'choose your price' where we turn 1.99 to 3.99 and preselect the
and list the 6.99 first". The design is the board "Paygate · €1,99 (Figma recreation) copy 4" in
the same Claude Design canvas (board link `7df60afa4e88`); where it differs from the call, the
board wins.

- **Halves:** the same switch and the same session split. While `report_gate_choose_price` is on,
  every reader meets a picker: the half on today's picker keeps it (`choose_199`), and the half
  that met the EUR 1.99 page gets Marcus's (`choose_399`, also for a survey with no session).
  `gatePickerArmFor` (`features/report/server/gateRevealSwitch.ts`) deals the half.
  `GATE_PICKER_START_AT` (`shared/experiments/gatePriceArm.ts`) is the release moment: set it at
  the deploy, as `GATE_REVEAL_START_AT` was. The old readout closes there, the new one counts
  its own stamps.
- **Marcus's picker:** EUR 6.99 "Most fair" top left, picked as the page opens; EUR 3.99 "If
  the money is tight" (`tight399`; Fatih's words, where the board writes "If money is tight")
  top right; EUR 19.99 "Support our research" and the own amount below, as on today's. The why box's second line and its mark, and the income guide's lowest
  row, say EUR 3.99. The "Are you sure?" sheet lists EUR 3.99, 6.99 and 19.99, EUR 6.99 picked.
  Menus per half: `CHOOSE_PRICE_MENUS` (`features/report/logic/choosePrice.ts`); words:
  `features/report/ui/gate/gateChoosePriceContent.ts`.
- **Paying:** the route charges only a tile on the reader's own half (`tight` on today's,
  `tight399` on Marcus's; another is a 400). A pick with no half, which a page open from before
  a switch-off can send, is a 409 `price_changed`; a page from before the release that sends no
  pick still pays EUR 1.99. A EUR 0 claim records the survey's stamp, as a sale does.
- **Elsewhere:** both halves get the choosing half's survey, wizard map, tour menu and exit page,
  with no EUR 1.99 sheet, map or pill. While the switch is on, the survey's report map is Mark's
  "How to read your report" (8 Dec 2026), which tells every reader they choose the price; with it
  off, nobody meets the map. The emails before a purchase (I1, I2, R1's steps, I3) name no EUR 1.99
  while the switch is on: they read the switch as the gate does (`isGatePriceEnabled`).
- **Records:** `utm_tracker.gate_reveal_arm` = `choose_199` or `choose_399` (the same key, so no
  migration), copied to `metadata.gateRevealArm`; `metadata.priceOption` can be `tight399`.
  Exposure: `experiment: gate_price_2026_12`; PostHog carries the picker met on every later
  event under its own key, `gate_picker_arm` (a reader stamped before the test keeps that stamp;
  the EUR 1.99 page drops it). Presses and checkouts carry `price_option` and `amount_cents`; the
  "Are you sure?" sheet's buttons are `place: zero_sheet`. Named and stored too:
  `initial_gate_amount_invalid` (`reason`), `initial_gate_zero_sheet_price`,
  `initial_gate_zero_sheet_closed` (`via`) and `initial_gate_checkout_failed` (`reason`,
  `status`). Slack: "Choose your price: _With €1.99_ (today's version)" or "_With €3.99_ (new
  version)", funnel "Choose your price after the survey".
- **Reading it:** AP-Analytics › Payment › "Choose your price test: €1.99 vs €3.99", above the
  price test, with the same columns: each half, then its paid picks and its EUR 0 claims.
  Revenue per finisher decides it, as before, and the bar to call it covers every price in both
  halves. The price test's section ends at `GATE_PICKER_START_AT`: a sale or EUR 0 claim after it
  isn't counted there, and a reader stamped `fixed` or `choose` who pays after it is in neither
  test. Since 9 Dec's release the picker test's section counts from `GATE_PICKER_COUNT_FROM_AT`
  (below).
- **Previews:** `/report?preview=1&v4=1&gate=1&price=1` (today's picker), `&price=2` (Marcus's),
  `&price=0` (the EUR 1.99 page, as with the switch off).

## EUR 0 made clear (Marcus, 9 Dec 2026)

Marcus, #all-loveiq, 9 Dec: "many users dont seem to get they can unlock for 0€". His boards in
the same canvas: the exit page "Main-c07s" (the Main board plus the EUR 0 card) and his changes
to copy 3 (today's picker) and copy 4 (his). Where his screenshots and the boards differ, the
boards win.

- **The exit page's EUR 0 card (both halves):** between the 14-day guarantee and "Don’t lose your
  results": a "€0" tile, "Can’t afford it right now?", "Use **€0** only if you really can’t
  afford it, and stay fair. What others pay keeps LoveIQ open to people who can’t." and an
  outlined "Unlock for €0". Its button sends nothing. It counts a press
  (`initial_gate_cta_click`, `place: exit_zero`), goes back to the gate, and the gate opens the
  "Are you sure?" sheet over the picker (`GATE_ZERO_SHEET_EVENT`), so "Yes, continue for free"
  stays the only way EUR 0 is sent, one per report. The pick stays as it was, and closing the
  sheet leaves the focus on the card's button. Never on the EUR 1.99 page (switch off) or the
  full report's exit page. Code: `features/report/ui/gate/exit/PaygateExitPage.tsx` and
  `PreUnlockExit.tsx`; words: `exitContent.ts`.
- **The report-ready email's "Open it for €0" (both halves, from 18 Dec 2026):** I1's button
  links to the report with `?free=1` (`ZERO_SHEET_PARAM`, `features/report/logic/choosePrice.ts`),
  and the gate opens with the same "Are you sure?" sheet up, over the picker brought into view.
  The link takes nothing itself, and no press is counted: nothing on the page was pressed. No
  tour starts before the gate for it, as for a newsletter chapter link. `ReportPage` drops
  `free` from the address before the gate's Back catch copies it, so a reload, Back or Forward
  opens nothing; on the EUR 1.99 page (switch off) it opens nothing either.
- **The own amount (both halves):** drawn as a fourth price tile: its radio top right, a framed
  "€ –.––" box (a caret blinks in it while it is empty, picked or not since Marcus's ask of 21 Dec
  2026, in place of the browser's own, and holds still under reduced motion) and "Or set your
  own" under it, which is the radio's name. The field keeps its label, "Your
  own amount in euros". Picking, the limits (EUR 0.50 to 100, or 0) and the sheet for 0 are
  unchanged.
- **"€0 is a valid price too." (both halves, Fatih's hotfix of 19 Dec 2026):** a grey line under
  the four tiles, over the button; the own amount's field gives it to a screen reader as its
  description, after the range while that shows. The same hotfix put the dashes in the own
  amount's box, which read "€ 0.00" until then.
- **The range names €0 first (both halves, Eman, 21 Dec 2026):** an own amount below EUR 0.50 or
  over EUR 100 shows "Your own amount can be €0, or from €0.50 to €100." in red over that grey
  line, where it read "Your own amount can be from €0.50 to €100." until then, so it no longer
  reads as refusing the €0 the line under it allows.
- **Trustpilot under the price card (both halves):** the exit page's badge
  (`features/report/ui/gate/TrustpilotBadge.tsx`), with the same rule: the site's switch on and
  both numbers configured.
- **Marcus's half's own words (`choose_399` only):** headline "Choose a Price / Fair to You",
  badge "Unlock your report", card title "Pick Any Price or Set One" (`GATE_CHOOSE_COPY.head` in
  `gateChoosePriceContent.ts`). Today's half keeps "Unlock Your Sexual Archetypes", "Built from
  your Answers" and "Pay What Is Fair to You, Choose a Price.". The halves now differ in words
  as well as prices, so a win for B is its page's, not its price's alone.
- **Reading it:** the picker test's readout restarts at this release (Fatih, 9 Dec), so it
  compares only readers who met these pages: `GATE_PICKER_COUNT_FROM_AT`
  (`shared/experiments/gatePriceArm.ts`) is set at the deploy to the planned go-live, as
  `GATE_PICKER_START_AT` was. Its section and its cards count finishers from that moment, to the
  minute; a range before it is blank and says from when it counts. `GATE_PICKER_START_AT` stays
  the price test's end, the fixed EUR 1.99 row's "Off since" and Survey 2.0's boundary.
  "Unlock for €0" counts on Funnel and paywall's "Pressed Unlock", on the exit page's line.
- **Previews:** as above (`&price=1`, `&price=2`); the exit page through "Not ready to unlock
  yet".

## Switch it off

- `report_initial_unlock_gate` off: nobody is gated any more. Readers in the cohort get their
  free report as before, and the 72-hour 50% email and the "why didn't you unlock?" email
  reach them again. Payments made stand. The cohort stays out of the price test's readouts.
- `initial_unlock_gift_email` is its own switch: with the gate off for good, switch it off
  too, or readers who met the gate before still get the gift on day 1.
- `report_paywall_enforced` off (the paywall's kill switch) opens every report, gate included.
- `report_gate_choose_price` off: every reader meets the EUR 1.99 page again (or Mark's reveal
  page, if its own switch is still on), both pickers gone. Prices chosen and EUR 0 claims made
  stand; a picker page left open gets `price_changed` and reloads.

## Old reports, for the campaign

The gate never stops a report from before the switch. The old-user campaign (19.10 sync)
brings readers in by stamping their reports into the cohort, for the campaign's list only:

```sql
UPDATE personal_report
SET initial_gate_cohort_at = now()
WHERE id IN (/* the campaign's reports */)
  AND initial_gate_cohort_at IS NULL;
```

A stamped report is gated on its next open, unless its reader already bought something.

## Refunds

A refunded EUR 1.99 takes the Core Archetype and the EUR 10 credit back with it: the reader
meets the gate again. If the full report was bought with the credit before the refund, #ops
gets `credited_payment_refunded`: the reader keeps the full report for EUR 10 less, and
charging the difference is a person's call.

A EUR 1.99 paid on a report E07 had already gifted (a Stripe page opened before the gift,
paid after it, or a payment landing as the cron gifts) posts `initial_paid_after_gift` to the
ops channel, from the webhook or from the cron, whichever sees it: refund that EUR 1.99. The
webhook posts the same for any price paid after the reader took the unlock for EUR 0 on Choose
your price (a checkout opened at EUR 6.99, EUR 0 taken in another tab): refund it too. The
gift keeps the Core Archetype and the EUR 10 credit open, so the reader loses nothing, and a
`credited_payment_refunded` that follows it needs no charge: the gift covers that credit.

## Reading it

- AP-Analytics, Focus: "Completion → pre-unlock", EUR 1.99 sales per finished survey and the
  revenue per sale. The Payment page's segments and the Landing page's arms carry the rate.
- AP-Analytics, Funnel and paywall (Pay to start until Marcus's rename of 19 Nov 2026): the gate as a funnel of its
  own ("EUR 1.99 after the survey") beside the free survey before the paywall, from its cohort (stamped at the survey's
  submit; the old-user campaign's later stamps are not the gate's, and since the free funnel
  here is read over 1–22 Oct they no longer show on this page). The free
  landing's visits, ads and survey starts go to the gate by day: on the day it is switched,
  by its share of that day's finished surveys.
- The pre-report map names the price to a reader the gate will stop: "Read your opening
  chapters in full for €1.99." (Eman, 27.10). The survey's reply carries
  `initialGatePriceCents` when the reader joined the cohort; nobody else's map changes.
- The behaviour checks (`features/ux-signals`) know the gate (27.10): its checkout, return and
  unlock (plan `initial`) are never the report's paywall or payment, and a visit that went no
  further than the gate, or its checkout, ends at "gate". The proof walks keep its events.
- AP-Analytics, Funnel and paywall, the gate's funnel: "Pressed Unlock" (on the card, on the bar,
  and since 28.10 on the gate's exit page: `place` `exit_card` / `exit_sticky`, and since 9 Dec
  `exit_zero`, the picker's "Unlock for €0") and, under "Saw
  the €1.99 page", who pressed "Not ready to unlock yet" and who pressed the browser's own Back
  there, from the page's own events (`initial_gate_cta_click` with its `place`,
  `initial_gate_back`, stored since 27.10, and `initial_gate_browser_back`, stored once the
  page's Back opens the exit page). Since 28.10 "Not ready" opens the exit page, where readers
  can still unlock, so it no longer means they left.
- AP-Analytics, Payment, "Paygate exits" (28.10 to 27.11.2026; the section left the page with
  Marcus's Payment board of 24.11, the events are still stored): for both exit pages, who reached each, why
  not today (each reader's latest reason), who wrote a sentence, pressed Unlock there, paid
  within 24 hours, and how they left, from the pages' own `paygate_exit_*` events. Their
  sentences are shown masked. For the gate's own exit page, "How they reached it": who came by
  "Not ready to unlock yet" and who by the browser's Back (`initial_gate_back` /
  `initial_gate_browser_back` with `to: "exit_page"`), each a share of the readers who saw the
  €1.99 page (`initial_gate_seen_at`).
- A gate view is not a report open: it writes no `report_session` row and no Slack journey
  step. The gate's reach is `initial_gate_seen_at` (first view) and `initial_gate_viewed`
  (each view, behind the consent banner).
- Tour first (30.10): a gated reader's first open shows their report under the guided tour, with
  their archetype, percentages and Core Archetype card left out (server and page), then the gate;
  `initial_gate_seen_at` is stamped when the page meets the gate (`gate=now`), so a reader who
  leaves during the tour gets no E07 and is not in "Saw the €1.99 page" until they come back.
  The tour's runs before the gate are stored with `audience: gate` (since 03.11; AP's tour table
  shows them as "Before the €1.99 page", apart from free readers' tours), and since 01.11 can't
  be skipped (no Skip, Escape ends nothing, Back steps back a stop), so they end completed or
  left, never skipped. While the tour's report is up, history restores no scroll (Safari put the
  gate back 2,446px down after a Back during the tour), and its 12-second wait for a tour that
  hasn't started counts only while the page can be seen. Preview:
  `/report?preview=1&v4=1&gate=tour`.
- "Not ready to unlock yet" opens the gate's exit page (28.10, `?leave=pre`,
  `features/report/ui/gate/exit`), which makes the case again and asks why. Its "Maybe later"
  and its top-left arrow both go back to the gate (Marcus, 30.10: "we loop them back to the
  paygate"); nothing on the loop leads off the report. `initial_gate_back` is the press: `to: "exit_page"` since 28.10, `"/"` from
  27.10, when the event came to mean this link, shown to every reader; before, a back arrow
  shown only to readers who came from the survey. The sticky bar is always on screen since then too, so
  `initial_gate_cta_click` `place: sticky` no longer means "scrolled past the card".
- The browser's or phone's own Back on the gate opens the same exit page (04.11,
  `features/report/ui/gate/useGateBack.ts`). Before, after the survey it went to /survey's
  "You've already finished", whose "Open my report" came straight back: a loop. The gate holds a
  same-URL history entry (a desktop's Back, an iPhone's swipe) and a CloseWatcher (Android's back);
  the exit page answers Android's back with its own way back to the gate. So Back goes between the
  gate and its exit page and stays on the report (one limit below); Escape does nothing on either.
  It is stored once a page as `initial_gate_browser_back` (`to: "exit_page"`), beside
  `initial_gate_back`, and only for a Back that opened the exit page. An exit-page view
  (`paygate_exit_viewed`, `stage: pre`) can now follow either one.
  - Limit (desktop Chrome and Edge): the toolbar's Back skips history entries a page added
    without a tap, and every entry the catch adds after a Back is added without one. So two Backs
    in a row with no tap between them still leave: the first opens the exit page, the second goes
    to what lies under the report (for a reader straight from the survey, /survey's "already
    finished"). A gate met without any tap (a reload, a later visit, a scroll before the tour
    started) lets the first Back leave. Any tap re-arms it. Measured 4 Nov with the real toolbar
    Back (`chrome.tabs.goBack`); the e2e's `page.goBack()` does not apply Chrome's skip. Phones are
    covered: Android by the CloseWatcher, the iPhone's swipe by the entry.
  - The survey now opens the report in its own place (`location.replace`), as does "Open my
    report" on "already finished", so what's left of the loop is finite.
  - Previews: `/report?preview=1&v4=1&gate=tour` and `&gate=1`, then Back.
- E07's holdout (ended 7 Dec 2026, registry #9: the gift for everyone; 215 gifted against 50 held
  out, 0 full-report buys and 0 EUR 1.99 buys after day 1 on either side): compare full-report
  purchases after day 1 between `initial_gift_arm` = `gift` and `holdout`, staff left out. Reports
  treated since carry `gift` only. The gift's EUR 0 rows are never revenue. Since E07 moved to
  day 1 (Marcus, 27.10), a gifted reader can't buy the EUR 1.99 after their first day: read
  the gate's EUR 1.99 conversion over that first day, not three.
