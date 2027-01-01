<!-- cspell:words SESII -->

# features/libido-blueprint

**Purpose:** the Libido Blueprint survey (Desire Blueprint until 15 Dec 2026): its questions, show/skip
rules, screens and scoring, built from Sanjin's "Survey Spec · Final", version 1.5 (17 Dec 2026), with
the Manual · Final as the authority on scoring. The spec is the source of truth: when it changes,
change the code and the test to match. The handover package (Manual, Survey Spec, Text Library, AI
Prompt, Test Profiles and the reference engine) is in the shared "final" Drive folder; the designs are
on the Master File canvas ("Report / Libido Blueprint master file / Draft"). Sanjin logs every change
made after the 16 Dec handover on the canvas board "Changes since handover", newest first: read it
before building on any core file.

**Entry:**

- `logic/items.ts` — every question in order, who sees it, the rules (Logic L1 to L18), and each
  screen's lines: guide, answer line, "Why we ask this" (`WHY`, one per section) and "What the
  answers mean" (our own questions). Licensed items' guide lines come from the database
  (`guide:<id>` rows), because some carry the licensed examples.
- `logic/norms.ts` — norms N1, N2, N3 and N4b, and the norm-group lookups (L8, L10).
- `logic/score.ts` — `scoreLibidoBlueprint`: answers in, the result to store out (S1 to S17, R1 to R11).
- `server/store.ts` — `libido_blueprint_text` (the licensed wording and guide lines), and a finished
  survey: `libido_blueprint_save` writes its answers and, apart from them, its details screen, both or
  neither, so no answers stay behind that a request for them couldn't find.
- `server/followUp.ts` — Mira's one follow-up after AI.1 and AI.2 (AI Prompt · Final §9, word for
  word; claude-sonnet-4-6 at temperature 0.3 through `askOnce` in `features/mira/server/model.ts`).
  Self-harm words never reach the model; when she asks nothing, fixed support words with the
  country's line are shown, and past the hourly limit self-harm words still get them.
  `app/api/libido-blueprint/follow-up/route.ts` serves it. While she reads, whatever else the reader
  does (an edit, Skip, Back, Pause) ends the wait, and her late words are dropped.
- `ui/LibidoBlueprintSurvey.tsx` — the screens, drawn as on the Master File's boards and compared by
  overlay on 25 Dec 2026 (the 4 Dec "main survey's look for now" ended with the final boards of
  17 Dec). `ui/LibidoWizard.tsx` is the Pre-Survey Wizard: Start opens the short guide's three cards,
  then the consent (Skip intro goes straight there). `ui/LibidoParts.tsx` holds the question screens'
  parts: heading, answers, dots, the rows that open, top row and footer, and `PageColour`, the color
  Safari paints behind its bars (the body's from iOS 26, the theme color before). The main survey's look is its
  own; only its Auto-advance, card navigation and sheet frame are shared. Different from the boards on
  purpose: small purples and greys one shade darker where the board's miss 4.5:1, no question codes, an
  opened "Why we ask this" grows downward instead of moving the question, and the third guide card
  follows the first two (its board is an older draft).
  `ui/LibidoSheets.tsx` holds the short screens: LoveIQ's reviews after the relationship question
  (only where Trustpilot is on with its numbers set), research fact after B1.2, expert quote before
  C.4, State of Desire after C.7, the report map before the details screen; the last two scroll
  where the window is too low for them. `ui/LibidoDetails.tsx` is
  the details screen, the survey's last. `ui/useStepHistory.ts` gives every screen its own history
  entry, so the phone's Back shows the screen before instead of leaving with the answers (an in-page
  link's entry, such as the skip link's, goes at once: Next.js reloads the page when Back meets one); the report's
  pages (`ReportStories`), the sheets and the price sheet do the same (`useCloseOnBack`). Every screen
  opens at its top.
- `app/api/libido-blueprint/route.ts` — the submit: off unless `LIBIDO_BLUEPRINT_ENABLED=true`, scores on the
  server, keeps the details apart (`libido_blueprint_contact`), ties a retake to the same email's
  earlier report, and answers with the private report link. The link's token is a signature over the
  report's id (`reportLink`, `shared/auth/signing-key.ts`) and only its sha256 is stored: a later
  email makes the same link again and sends it only while the hash still matches (`reportPathAgain`),
  so an erased report's link never goes out.
- `logic/report.ts` — the report: Sanjin's Engine · Final ported line by line (reasons, pattern,
  myth, chapters 2 to 13, rule-outs, guides, the paywall's count). Texts come in from the private
  `report:` rows; `tests/report-parity.test.ts` checks every word against the engine's answer key
  where the private files are (`LIBIDO_TEXTS`, `LIBIDO_ENGINE`), `report-engine.test.ts` by ids in CI.
  D13 ("Wanting more") also fires for a desire that feels too high without a gap with the partner; those
  readers get its rows marked `:high`, their own name and their own studies. Without a partner, a row
  marked `:single` stands in for the couple's.
  One difference from his engine, on purpose: the paywall lists "What you can stop worrying about" only
  where the report has it (nothing can be ruled out for some readers, so that chapter is left out). The
  emails are the same for everyone, so they promise it to nobody, and their chapter list says that some
  chapters depend on the answers. The test's own map before the details screen still names all twelve.
- `emails/journey.ts` — every email's words, on Mark's boards of 29 Dec 2026; `emails/kit.ts` — their
  look: every size, color and gap is the board's own, so read a new block's numbers off its board, never
  off LoveIQ's kit, which has others. Small labels are in capitals as the boards draw them (`caps`); Mark's
  rule of 14 Dec says sentence case, and his boards are newer. `server/emails.ts` sends them.
  A gradient under words comes from a `<style>` only (`GRADIENTS`), so no mail app is left with clear
  letters and no gradient. Gmail was read back on 1 Jan 2027: it keeps all of it but the shadows.
  Where the code differs from the boards on purpose: no "Anonymous by default" in I1, which goes to
  somebody's own address (DPIA §6 on LoveIQ's email); the most a report can hold for "10 more pages" and
  "[14] Chapters"; "what helps with each reason" for the chapter some reports leave out; the test to share,
  not the report; I3 names the minutes the survey took (`consent_at` to `created_at`) only where one
  sitting explains them; the order, the consent and the terms under C1's card, which the contract needs.
  A subject or preview never names the topic, no email says what a reader answered or what their report
  found, and prices come from the paywall's own limits (`tests/journey-emails.test.ts` holds all of
  them to it). Their pictures lie under `public/libido-blueprint/`: the company's site hands the app
  nothing else.
- `scripts/email-trials.ts --libido` — a trial of each to team addresses, for Mark's yes before its switch
  goes on; `--as-sent` leaves the yellow notice out, to compare with a board. `LIBIDO_TEXTS` names the private rows' file (U3's sample is written from them), and the live
  site's settings give it the live addresses. Until this is on production the pictures come from a pushed
  commit: `EMAIL_IMAGE_BASE_URL=https://raw.githubusercontent.com/loveiqhq/loveiq/<commit>/public`.

  ```bash
  NODE_ENV=production DEPLOY_ENV=production NEXT_PUBLIC_SITE_URL=https://www.loveiq.org \
    LIBIDO_TEXTS=<file> npx tsx scripts/email-trials.ts --to mo@loveiq.org --libido --send
  ```

- `scripts/libido-blueprint/load-licensed-text.ts` — fills `libido_blueprint_text` from a local JSON copy of
  Sanjin's sheet, so the wording never enters the repo.
- `tests/` — the spec's Checks sheet (Mia) to three decimals, the show/skip rules, band edges and the
  rarity table against its rounding rule; `survey-ui.test.tsx` walks the screens.

**Rules:**

- The test lives on the company's own site, `https://appliedpsychometrics.org/libido-blueprint`
  (Eman, 24 Dec 2026), served by this app through that site's CloudFront; `next.config.js` forwards
  `/libido-blueprint…` on `www.loveiq.org` there. Its landing and methodology pages are that site's own
  (`/libido-test`, in the appliedpsychometrics-website repo). So a link to anything of LoveIQ's
  (its privacy policy, assessments, the guide) carries its full address (`siteUrl`). The terms are the
  company's (`companyOrigin`), and so are the emails' links and pictures (`testOrigin`, `emails/kit.ts`). The hosts are in `shared/env/company-site.ts`.
- On the company's site nothing that measures loads before the visitor's yes in the cookie banner,
  because that site's privacy policy promises it: PostHog, GA4, Clarity and the ad's stored tags
  wait (`whenAnalyticsAllowed`), Google Ads and the tag manager never load, taking the yes back
  reloads the page (taken back in another tab, it ends what this one sends: `analyticsAllowed`), and
  a purchase reaches GA4 only with the buyer's yes, the guide's PostHog too. The exception is the
  next rule. An answer counts there only with `answers:yes` or `answers:no` in the cookie, which
  both banners write (`readCompanyConsent`). Our own counts take everyone, for AP-Analytics › Libido
  Blueprint: how far people get (`logic/steps.ts`, in `libido_blueprint_step`), and the ad, email or
  site that brought each finished survey, on its own row, from where the #payments line takes it. A
  new step needs the table's CHECK changed first. The banner has its own words there
  (`COMPANY_TEXT`), and the consent screen a "Cookie settings" button in place of that site's round
  one.
- PostHog gets this survey as it gets LoveIQ's (Eman, 27 Dec 2026): the questions, the tapped
  answers and the report, under the email once it's sent, whatever the visitor answered on cookies.
  The banner, its settings and the privacy policy say so, the tick before the first question
  doesn't, and the DPO signs the balancing before launch (DPIA §8.7, 15). It starts at "I agree"
  (`recordTest`), on a report and on the page after its checkout as they open, and ends on the way
  back to the consent. A full report's purchase always goes to it. Without a yes to cookies it keeps
  nothing on the device, so a report's reader is `report-` and the first eight letters of the link
  (`reportReader`), which the survey's end ties to the email. The device never gets that name: after
  a yes given there, storing starts with the next page. Typed words stay out of its recordings
  (`maskAllInputs`; whatever shows them back carries `ph-no-capture`); Mira's support text is in
  them, by Eman's decision. The next person on a shared device is a new visitor (`newVisitor`), and
  a purchase carries only the survey's address: a partner may pay. It copies production's tables
  too, whatever the visitor chose: a new Libido table is switched on in PostHog by hand, as a full
  refresh, so that an erased person leaves the copy. The database refuses it the licensed wording
  and the name, which the form says is "Only used in our emails": a new column of
  `libido_blueprint_contact` needs its own grant to `posthog_readonly`
  (`tests/privacy-policy.test.ts` holds the policy to all of this).
- What one person answered: AP's raw data explorer lists the answers, details, requests and steps,
  masked as LoveIQ's rows are (Eman, as data protection officer, 27 Dec 2026), and never the licensed
  wording (`isListed`, `features/admin/server/ap/catalog.ts`). The team's Drive copy and Jarvis leave
  them all out (`LIBIDO_PRIVATE_TABLES`). The explorer keeps these rows, their filters and the query
  out of PostHog's and Clarity's recordings of the admin (`ph-no-capture`, `data-clarity-mask`),
  because the policy says recordings show no typed word. A new column that names someone goes in
  `PERSONAL_IN` (`features/admin/server/team-export.ts`).
- The SESII-W/M and SDI-2 are licensed and their wording is confidential. This repo is public, so their
  questions, answer labels, guide lines and instructions never go in it: only ids, order, answer values
  and reversals. The instructions have no screen of their own: the short guide says it shorter (Survey
  Spec v1.5, Flow step 0).
- The report (owned by Eman since 18 Dec): `logic/report.ts` ports Sanjin's Engine · Final, word for
  word on his seven people; its texts are `report:` rows in `libido_blueprint_text`, never in the repo.
  `/libido-blueprint/report/<token>` shows it as stories; before payment `server/reportView.ts` sends
  only the free part: on the profile no name of the two strongest turn-ons and turn-offs (the page
  blurs stand-in words), and the page blurred behind the paywall's card repeats the teaser's words.
  Payment (`server/confirm.ts`, `app/api/stripe/libido-blueprint`) sets `unlocked_at`; a full refund or
  an opened dispute clears it, and a dispute that leaves the money with us (`won`, `warning_closed`)
  sets it again. The guarantee is LoveIQ's (Mark, 30 Dec 2026), on the price sheet, in four follow-ups
  and in the paid email: refund in Stripe whoever asks within 14 days. No second checkout opens while
  an earlier one can still be paid. Each reason page's paragraph is written by the model once, after payment
  (`server/aiParagraphs.ts`: AI Prompt · Final, the `checks.py` rules, 1,000 calls a day at most), else
  our stand-in sentences show. The model isn't asked for D13's `:high` page: its card holds too few
  facts, and it made up feelings to reach its length (25 runs, 28 Dec 2026). The stand-in there leaves
  out `ai|D13-CON-high`, which says the same as "What it is" right below.
- The report's pages are the Master File's boards (Mia, Clara, Daniel; 393 × 844), compared by overlay
  on 25 Dec 2026, and the drawn board wins over the engine's own page builder. Different on purpose:
  small greys one shade darker where the board's miss 4.5:1, "Compared with women aged 18 to 39" (S5),
  a way back on the paywall, the stress guide's tick starts empty (it's a consent), and the cover's X
  leaves for the site, because we have no list of reports. The boards draw stories 5 and 6 only for a
  reader who hasn't paid: a buyer's pages turn past the paywall, and story 5 loses its invitation to
  unlock (`past` in `ReportStories.tsx`). Kept as drawn, though it misses 4.5:1:
  white words on the gradient buttons (2.8 to 3.5:1, as the main survey's orange Continue). Small
  labels keep the boards' capitals too, though new designs go without them (Mark, 14 Dec 2026). The two
  pages of tiles are tied to the scroll (`ui/report/screens/tileStack.ts`): 300 px open the next tile,
  a tap or the Tab key glides to it, and with reduced motion they only open by tap. A tap turns the
  page only in the outer 36 px.
- The closing questions are END.6, END.7, END.1 and END.3 (v1.5, 17 Dec 2026): END.7 names the END.6
  choice and is skipped after "Nothing, I’m just curious" (L17); END.6's partner option needs a
  partner, and men read "Have more sex drive" (L18). END.2, END.4 (with its phone number) and END.5
  are gone. Scoring never needs them.
- The consent names mood, worry and stress next to sex life (`CONSENT_VERSION`
  libido-consent-2026-12-23) and says nothing about research: Mark wants that in the privacy policy
  only (23 Dec 2026, M13), so it rests on § 27 BDSG, not on consent, and no answer is used for it
  before the DPO signs the balancing (DPIA §8.7, 4). The privacy policy describes the survey
  (`app/privacy-policy`, from Mark's draft on the canvas, with Mark's yes since 23 Dec 2026): it
  must be live first, and `tests/privacy-policy.test.ts` holds it to the code.
- Clarity gets no question, answer or word of the report (DPIA §8.3, §8.9): `stopClarity()` at "I
  agree", with a mask on the question card behind it, and `data-clarity-mask` on the whole report. The
  mask empties text, not every attribute: keep a result out of `aria-valuetext` and the like.
- What could tell something about the person goes to PostHog only, `track`'s third argument: a
  question's id (who gets it follows from the answers), a report page, and the reason, tile, card or
  guide an event is about. Google gets the event's name and what is the same for everyone.
- Decided in the Slack handover channel: Mark on 21 Dec 2026, M1 one price, €3.99, on each guide's
  card, straight to that guide's checkout (its own hook, `useGuideCheckout`, source `libido-report`);
  M2 Novelty & Play was "Coming soon" until that guide was built (Mark, 29 Dec 2026); M3 each
  State of Desire tick posts one line with the address in the survey channel, so he can send the 5€
  code (the journey bot's, the webhook only where the bot can't), until the job can email one
  (`server/stateOfDesire.ts`: the report's page, its Stripe coupon and `email_libido_sd`; whatever
  that email can't do falls back to the line); M4 the reviews; M5 the guide; M8
  the board's three faces on the therapist card, which are AI-made and named as nobody. On 23 Dec
  2026: M12 the privacy policy; M13 above; M14 the sentence a buyer accepts at checkout; M15 the
  therapist card keeps the board's words, because the team looks for a therapist by hand. Sanjin on 19
  Dec 2026, S1: another gender is compared with the average of women and men, and the texts say
  "other people".
- Sanjin on 28 Dec 2026: S9 the `:high` page, the `:single` rows, and years together or a past year
  only where the card states them (`addsTime`); S11 the therapist lines of D4 and D6; S2 a pattern
  for the four mixes of low lines that had none, with an existing conclusion; S3 the men's lines that
  were missing; S10 the prompt keeps "In essence". M6 the guide cards' box (boards Piece-5edd and
  NP-Guide-Card-Box), with M1's one price instead of the boards' price choice, and Novelty & Play
  without its Mira point for now (Mark, the same day). The closing questions keep no line of their own
  (Mark, 25 Dec 2026, S12): the privacy policy (3.7) says what they are for.
- A "notify me" or a retake reminder that couldn't be stored is taken back and says so
  (`ui/report/savedSwitch.tsx`): the page never promises an email we don't hold. What was stored
  stays on when the reader turns the page or comes back another day (the payload's `requests`; a
  reminder keeps its own day). `/api/cron/libido-reminders` (daily) emails each reminder once, on its
  day (`sent_at`). Nothing sends the "notify me" emails yet: they wait for the guides, and a press
  says so. "Find the right therapist" is answered by a person: the press posts the name and email in
  the private #expert-talks, and taking it back posts that too (`server/therapistRequest.ts`; needs
  `SLACK_EXPERT_TALKS_CHANNEL_ID`, else an alert says which survey's request nobody saw).
- The follow-up emails: `logic/journey.ts` has each one's hour, switch and holdout, `server/journey.ts`
  who gets it. All off. Every reader gets them until they unsubscribe, whatever they answered about
  "hints and insights" (Mark and the DPO, 30 Dec 2026; DPIA §8.7, 16): the survey's email field says that
  they come. A purchase ends the offers, and a buyer's four are about the report that was paid for, not
  the newest one. Two differences from Mark's boards, on purpose: U2, U4 ("opened their free report") and
  I3 ("reached the paywall") go to every reader whose report is locked, because the report opens by itself
  after the last question and "opened" is only in the step counter, which the DPIA keeps for counting; C3
  and C4 ("if they haven't invited anyone") go to every buyer, because nothing records whether somebody
  passed the test's link on. The address isn't confirmed first. Before a switch goes on: Mark's yes to
  its trial. The day it does,
  `live: true` in `features/admin/server/ap/email-registry.ts`.
- C5 asks for a review on LoveIQ's Trustpilot page (Mark, 30 Dec 2026). Its board sends it after a
  thumbs up, which this report can't give and Trustpilot forbids as a filter: every buyer is asked, also
  after a refund or a dispute, in the same words and with no holdout. All five stars open the same page, since
  Trustpilot's form takes no star from an address.
- Not built: R1 and R2 ("You paused"). The survey asks for the email on its last screen, so nobody could
  get them; Mark keeps their designs for the day it asks earlier (30 Dec 2026).
- "A call with Mark and Marcus" (U4, day 5, the report still locked): goes out only while
  `LIBIDO_FOUNDER_CALL_URL` names their booking page and `email_libido_u4` is on, to at most
  `FOUNDER_CALLS_A_WEEK` readers in any 7 days (`logic/journey.ts`). Nothing here knows who booked or
  sends the free code the email promises: a person does both after each call, so keep the switch off
  until somebody has taken that on, and until the privacy policy names Google Calendar for the booking.
- "What held you back?" (U6, the last email to a reader who hasn't bought): its eight answers
  (`logic/heldBack.ts`) open `/libido-blueprint/report/<token>/why`, whose script stores the one that
  was tapped (`ui/LibidoHeldBack.tsx`). Loading that page stores nothing, because mail scanners open
  every link. It is the requests table's one row a reader gives before paying (kind `held_back`), and
  the report's own `requests` leave it out. Google Analytics and Clarity never get the answer: the
  page is masked, and `proxy.ts` (`moveLinkSecret`) moves the link's `?r=` into a cookie for that
  page alone before it opens. The cookie is the tap we don't have yet: the request route ends it once
  the answer is kept, so a reload can't send it over a later one.
- Pause keeps a draft on the device only (`logic/draft.ts`: answers, screen and consent time), for
  7 days after consent; Start over and a sent survey clear it. Continue asks for consent again and
  the State of Desire tick isn't kept: on a shared device the next person gave neither. For the same
  reason the start page always begins a new run, with nothing of the last one. Without Pause
  the answers live in the page alone (DPIA §8.2), so the browser asks before it leaves or reloads (an
  iPhone's Safari can't) and pulling the page down doesn't reload it.
- Mira's prompt still says "LoveIQ's AI" (Sanjin's fix list asks for Applied Psychometrics): kept word
  for word until the AI Prompt changes.
- Before production: load the wording into its table there, and settle the open points of the
  survey's DPIA section (`docs/compliance/DPIA.md` §8.7). It is activity 31 in `docs/compliance/ROPA.md`.
