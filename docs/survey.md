# Survey Flow

> Owner: CODEOWNERS default
> Last verified: 2026-11-23
> Verified against: `app/survey/page.tsx`, `features/survey/ui/**`, `app/api/survey/route.ts`, `app/api/survey-partial/route.ts`, `app/api/survey-tracking/route.ts`, `shared/url/utm.ts`
> Canonical source: Product-flow reference for `/survey`; request and response details live in [api.md](api.md).

This document covers the client-side survey experience at `/survey`: entry points, step orchestration, persistence, autosave, tracking, submission recovery, and the post-submit handoff.

## Entry Points

| Surface                    | Backing file(s)                                                                 | Notes                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `/survey` route            | [`app/survey/page.tsx`](../app/survey/page.tsx)                                 | Exports page metadata and renders `SurveyPage`.                                               |
| Survey orchestrator        | [`features/survey/ui/SurveyPage.tsx`](../features/survey/ui/SurveyPage.tsx)     | Controls intro, prep slides, consent, and the handoff into `SurveyEngine`.                    |
| Question engine            | [`features/survey/ui/SurveyEngine.tsx`](../features/survey/ui/SurveyEngine.tsx) | Renders questions, post-submit states, and retry/start-over behavior.                         |
| Question order and content | [`data/survey-data.ts`](../data/survey-data.ts)                                 | Canonical question list used for progress, question order, and chapter labels.                |
| Removed questions          | [survey-removed-questions.md](survey-removed-questions.md)                      | Verbatim copies of retired questions, with restore steps. Their answers stay in the database. |

## Step Model

Top-level step orchestration lives in `SurveyPage`:

| Step value | Screen        | Backing component                                                                                  | Notes                                                     |
| ---------- | ------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `0`        | Intro         | `IntroScreen` inside [`features/survey/ui/SurveyPage.tsx`](../features/survey/ui/SurveyPage.tsx)   | Default first render for a new session.                   |
| `1` to `4` | Prep slides   | `SlideScreen` inside [`features/survey/ui/SurveyPage.tsx`](../features/survey/ui/SurveyPage.tsx)   | Four informational slides shown before consent.           |
| `5`        | Consent       | `ConsentScreen` inside [`features/survey/ui/SurveyPage.tsx`](../features/survey/ui/SurveyPage.tsx) | Users must agree before entering the question engine.     |
| `6`        | Survey engine | [`features/survey/ui/SurveyEngine.tsx`](../features/survey/ui/SurveyEngine.tsx)                    | Question loop, submission, retry, and pre-report handoff. |

A Survey 2.0 run shows its short guide on steps `0` to `2` instead of the intro and the slides,
and so does every run while `survey_guide_all` is on (see [Survey 2.0](#survey-20)); steps `5` and
`6` are the same.

### No wizard: the consent after the name

The third version of "Skip the landing page" (`lp_wizard_skipped`; Mark, 30 Dec 2026: "skip the
entire pre-survey wizard, dive into the first question and after asking the name, we show the
consent page") opens on step `6`. [`wizardSkip.ts`](../features/survey/server/wizardSkip.ts) tells
the page, from the landing cookie while `landing_skip_test` is on, or from
`?variant=lp_wizard_skipped` whatever the switch says. Off production that address also starts over
a run begun in another version, so a tester always meets the consent page.

- **Where it comes.** `SurveyEngine` shows `ConsentScreen` over the screen that asked the name
  (`lateConsent`), on Next. Survey 2.0 asks the name last, so that is right before the report
  (before the newsletter question in version B of its last questions); the classic survey asks it
  first. It is never later than the last question: nothing is submitted without it.
- **Back and Forward.** It has a history entry of its own (`history.state.surveyConsent`). Back
  returns to the question as it was, Forward and a reload open it again, and "I agree" is Next
  again, every check included. Question 1 takes the entry the visit arrived on, so Back from it
  leaves the site.
- **Before the reader agrees, no answer leaves the browser.** `/api/survey-partial` gets the
  position with empty `answers`, so there is no reminder email to send. No recorder runs, because
  where a tap lands says which option it was: PostHog's replays, heatmaps, autocapture and dead
  clicks start again once they agree (or leave), Clarity with the next page load. `ph-no-capture`
  and `data-clarity-mask` cover the questions in the moment before those stop. The sheets
  that ask for something (the newsletter's, State of Desire, the upsell) send no event: what was
  picked is an answer, and AP reads it as a share of everyone who saw the sheet.
  `/api/survey-tracking` and the other sheets' events are as in every version: which question, how
  long, whether it was answered.
- **Events.** `survey_late_consent_shown` and `survey_late_consent_agreed` (PostHog and GA4), not
  `consent_view`, which is AP's page between the wizard and the questions.
- **Logo.** Question 1 has ours, linked to `/`: these readers met neither the page nor the wizard.

Inside `SurveyEngine`, the completion path moves through three internal phases:

| Completion phase | Purpose                                                                     | Backing component    |
| ---------------- | --------------------------------------------------------------------------- | -------------------- |
| `processing`     | Animated handoff while submission state resolves.                           | `ProcessingSequence` |
| `wizard`         | Post-submit pre-report step.                                                | `PreReportWizard`    |
| `done`           | Final confirmation or retry state when submission failed or needs recovery. | `SurveyConfirmation` |

## Resume and Recovery Rules

`SurveyPage` restores state in this order:

1. If [`loadPendingCompletion()`](../features/survey/ui/hooks/surveyStorage.ts) returns data, the user resumes directly in the engine completion state instead of restarting the intro flow.
2. If `sessionStorage["loveiq-survey-step"]` exists, the same browser tab restores the current top-level step.
3. If `localStorage["loveiq-survey-answers"]` contains saved answers, the intro stack is skipped and the user returns to the engine.
4. Otherwise the survey starts at step `0`.

`SurveyEngine` itself restores question answers, `currentIndex`, and `startedAt` through [`useSurveyState`](../features/survey/ui/hooks/useSurveyState.ts). When a pending completion snapshot exists, that snapshot wins over the normal saved survey state.

## Persistence Keys

| Key                                | Storage          | Producer                                                                    | Purpose                                                                           |
| ---------------------------------- | ---------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `loveiq-survey-answers`            | `localStorage`   | [`useSurveyState`](../features/survey/ui/hooks/useSurveyState.ts)           | Stores `{ answers, currentIndex, startedAt }` for the in-progress survey.         |
| `loveiq-survey-pending-completion` | `localStorage`   | [`useSubmitSurvey`](../features/survey/ui/hooks/useSubmitSurvey.ts)         | Stores the final retryable completion snapshot before `/api/survey` succeeds.     |
| `loveiq-survey-step`               | `sessionStorage` | [`features/survey/ui/SurveyPage.tsx`](../features/survey/ui/SurveyPage.tsx) | Restores intro, slide, consent, or engine step after a same-tab refresh.          |
| `loveiq-survey-session`            | `sessionStorage` | [`getSessionId()`](../features/survey/ui/hooks/surveySession.ts)            | Per-tab UUID reused across partial saves and behavior events.                     |
| `loveiq-utm`                       | `localStorage`   | [`captureUtmFromUrl()`](../shared/url/utm.ts)                               | Current global UTM capture used by survey submission and partial-save flows.      |
| `loveiq-survey-utm`                | `localStorage`   | [`captureUtmFromUrl()`](../shared/url/utm.ts)                               | Legacy survey UTM key kept for backward compatibility.                            |
| `loveiq-survey-sheets`             | `localStorage`   | [`rememberSheetShown()`](../features/survey/surveySheets.ts)                | Which sheets between questions this run has seen (`{ run, shown }`).              |
| `loveiq-survey-index`              | `localStorage`   | Legacy cleanup only                                                         | Cleared during reset, but not written by the current survey state implementation. |

## Network Behavior

| Behavior                           | Client source                                                           | Route                                                         | Notes                                                                                                                             |
| ---------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Full submit                        | [`useSubmitSurvey`](../features/survey/ui/hooks/useSubmitSurvey.ts)     | [`POST /api/survey`](api.md#post-apisurvey)                   | Saves a retry snapshot locally, sends a best-effort completion snapshot to `/api/survey-partial`, then submits the final payload. |
| Partial save on forward navigation | [`usePartialSave`](../features/survey/ui/hooks/usePartialSave.ts)       | [`POST /api/survey-partial`](api.md#post-apisurvey-partial)   | Fires on question navigation while the page stays open.                                                                           |
| Partial save on tab hide or unload | [`usePartialSave`](../features/survey/ui/hooks/usePartialSave.ts)       | [`POST /api/survey-partial`](api.md#post-apisurvey-partial)   | Uses `navigator.sendBeacon()` with `_csrf` in the request body.                                                                   |
| Behavior tracking                  | [`useSurveyTracking`](../features/survey/ui/hooks/useSurveyTracking.ts) | [`POST /api/survey-tracking`](api.md#post-apisurvey-tracking) | Buffers events, flushes every 5 events or 15 seconds, and sends an `abandon` event on `visibilitychange` or `pagehide`.           |
| UTM propagation                    | [`useUtmCapture`](../features/survey/ui/hooks/useUtmCapture.ts)         | Survey submit and partial-save payloads                       | Reads the stored JSON tracker and forwards it with draft and final submissions.                                                   |

## Exit and Reset Behavior

- `onExit` from `SurveyEngine` saves a partial draft, records a pause/abandon event, clears only the top-level step marker, and redirects the user back to `/`.
- `onComplete` from `SurveyEngine` clears persisted survey state, pending completion data, and UTM/session survey keys before redirecting back to `/`.
- A successful `/api/survey` response also clears persisted storage from the client side, but the completion UI continues to render from in-memory state until the user leaves the flow.
- `SurveyConfirmation` exposes retry and start-over flows. Retry reuses the pending completion snapshot. Start over routes through the `onComplete` reset path.

## Answers That Drive Product Decisions

Three survey answers are computed on every submission and exposed on the scoring result
(`features/scoring/logic/types.ts`), rather than being left in the diagnostics bag where
nothing could reach them:

| Field          | Question                                                       | Shape                              | Null / empty means                |
| -------------- | -------------------------------------------------------------- | ---------------------------------- | --------------------------------- |
| `urgency`      | 16002 "Working on my sexuality is a priority for me right now" | `1`–`7`, the scale it was asked on | Not answered — **never** assume 4 |
| `focusPrimary` | 16001 "Which changes would actually improve your sex life…"    | The **first** option picked        | Not answered                      |
| `barrierTags`  | 16014 "What's actually getting in the way…"                    | Tag array (capped at one pick)     | Not answered                      |

`focusPrimary` is the first pick, which is only meaningful because 16001's options are
shown in a randomised, recorded order — with a fixed order it would largely mean
"whichever option we listed first". It holds because the answer array keeps click order
end to end: `MultipleChoiceQuestion` appends with `[...selected, option]`, and both
scoring paths (the live submit and the admin recovery) score the submitted JSON rather
than re-reading the fanned-out rows.

**Reading these back from the database.** `scoring_result` stores an explicit column list
and these three are not among its columns — they are computed per request. The values they
are derived from _are_ stored, inside the `diagnostics` JSON, and every scored row has all
three (1,960 of 1,960 as of 2026-09-11), so nothing needs backfilling. A consumer working
from the database reads:

| Field          | Where it lives in `scoring_result.diagnostics`                   |
| -------------- | ---------------------------------------------------------------- |
| `urgency`      | `overlaysScalar -> 'OVL_URGENCY'` (0–1; multiply by 6 and add 1) |
| `focusPrimary` | `overlaysText -> 'OVL_FOCUS_PRIMARY'`, first array element       |
| `barrierTags`  | `overlaysTags -> 'OVL_BARRIER_TAGS'`                             |

Note on the barrier: it does **not** predict which format someone would buy. Cross-tabbed
against 16007, "work with a professional" moves only between 4.8% and 12.3% around a 7.5%
baseline. Use the barrier for what an offer is _about_, and help style for what shape it
takes.

## The Closing Questions: Content Asks and the Demand Block

The last seven questions are asked in this order, in both C13 arms:

| Asked | qId     | Question                                               | Notes                                                                 |
| ----- | ------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| 1     | `16019` | A learning or insight that changed your sexuality      | Optional, multi-line. Feeds the report's Learn and Practice sections. |
| 2     | `16020` | Books, articles, blogs or YouTube channels that helped | Optional, multi-line. Same purpose.                                   |
| 3     | `16016` | C9 — "Beyond sex, which of these…" (no limit)          | Thirteen collapsible categories, 53 topics.                           |
| 4     | `16017` | C10 — "Thinking about what you just picked…"           | Refers back to C9, so it always follows it.                           |
| 5     | `16018` | C12 — first access to the area picked                  | The waitlist opt-in.                                                  |
| 6     | `00000` | Email                                                  | Last but one since the email-position test (2026-08-16). See below.   |
| 7     | `16015` | Marketing opt-in                                       | Always the final question. A No opens the sheet below.                |

All five survey-content ids sit above `16015`, because every free id below it is live or
retired-but-still-holding-answers. The generator sorts by qId, so the order above exists only
at render time, in `orderAskedQuestions` ([`questionOrder.ts`](../features/survey/ui/questionOrder.ts)).

**C9's categories** live in [`optionGroups.ts`](../features/survey/optionGroups.ts), not in
the CSV, for the reason in ADR 0004 §4. One category is open at a time. The category order and
each category's topics are both shuffled, and the order recorded against the submission is
their flattened, category-by-category order (ADR 0004 §5). A grouping that stops covering
C9's options exactly makes the question fall back to one flat list, and fails
`optionGroups.test.ts`.

**The content asks are optional.** A question is optional when its "Answer format guidance"
begins with "Optional"; `scripts/update-survey.js` reads `required: false` off that subtitle,
the same way it reads a selection cap off "Select up to three options.". So:

- Next works with the box empty.
- The API drops a blank answer before `submit_survey`, so a skipped question stores no row.
- `isCompletionReady` counts required answers only, and never waits on these two.
- The boxes carry `data-clarity-mask="true"`, the one exception to the unmasked survey (see
  DPIA §6), because this is where people type free text about their own sexuality.

**The "Answer format guidance" column is shown.** Every question draws it in purple under its
guide, as the answer instruction (Figma 11303:174), so editing it changes what the respondent
reads, not only how the question behaves. The 1-7 scales carry "Select how true this statement
is for you." (10004, the comfort scale: "Select how comfortable you are with this.").

**Answers select in the scale's purple.** On a question screen every answer interaction uses the
1-7 scale's `#6b5b95`:

- the picked choice card (border, fill, radio dot or checkbox);
- the categories question's open or picked groups and their "N selected" badge;
- the typing line of "Other…" and of the open-text answers;
- the focus rings on the options, Previous and Pause.

Orange is kept for the Next button and the progress bar. The team agreed purple as the survey's
clickable color on 2026-11-02, and Hana asked on 2026-11-04 for the choice cards to follow it;
until then they were orange.

To read the answers, use the admin CSV export, which has one column per qId. The company brain
masks `answer_text`, per the decision of 2026-09-09.

### The email question

The email question lost more of the people who reached it than any other question, about
12%, and most of them left without typing anything (LoveIQ Sync, 2026-10-07). Marcus's
redesign, Figma `IdxyUUVvJSYRTpI9CYRtJI` node `11600:15119`, ran against the question of the
time as a 50/50 test named `survey-email-anonymous` (registry #7), and won: of the runs that
reached it, 91% went on to finish against 86% (+5.2%, 82% confidence, called on judgement in
the LoveIQ Sync of 2026-11-02). Since **2026-11-04** every free survey run is asked the
anonymous version:

|             | `control` (pay to start only)             | `anonymous` (everyone else)                                      |
| ----------- | ----------------------------------------- | ---------------------------------------------------------------- |
| Title       | What is your email?                       | What’s your email? Feel free to use an anonymous one.            |
| Guide       | "Use an inbox you actually check…"        | The same opening, then the case for an anonymous or private one. |
| Field       | The address, then "Confirm email address" | One underline field, no confirm box                              |
| Placeholder | `your@email.com`                          | `e.g. nickname@example.com`                                      |

Both keep the purple instruction and the Why row, and both refuse an address the server would
refuse (`isValidSurveyEmail`).

- **Who gets which.** A buyer who paid before the survey (pay to start) keeps `control`: "feel
  free to use an anonymous one" would part the survey's address from the one they paid with,
  and the purchase's continue link opens a report only under that one. Everyone else gets
  `anonymous` (`EMAIL_QUESTION_WINNER` in
  [`emailQuestionArm.ts`](../shared/experiments/emailQuestionArm.ts)). `?email=control` or
  `?email=anonymous` previews either on dev and staging, never on production.
- **The copy** lives in [`anonymousEmail.ts`](../features/survey/anonymousEmail.ts), not in
  `survey-data.ts`. `OpenResponseQuestion` draws the single field when it is given
  `emailArm="anonymous"`.
- **What is recorded.** The first time the email question shows on a page load,
  `experiment_exposure` fires (`surface: "survey_email_question"`) and the version goes onto
  PostHog and GA4 as `contact_question_arm`, now `anonymous` for every free run. A reload on or
  after the email question sends it again, so count people, not events. The server stamps the
  same key into `utm_tracker` on every partial save and submission
  ([API](api.md#post-apisurvey-partial)); a pay-to-start run gets no stamp. The key leaves out
  the word "email" on purpose: the admin's UTM filter matches any part of the tracker, and
  "email" is a UTM source our own links carry.
- **Reading the test.** It ran from **2026-10-08 09:12:46 UTC** (#539) to
  **`EMAIL_QUESTION_TEST_END`** (2026-11-04). Per arm, the runs that reached the email question
  against those that went on to submit, for runs begun inside that window only. While it ran,
  a run's arm was a pure function of its session id, which the readouts recompute for every
  session ever recorded, so a run begun before the start or after the end must be left out:
  before, everyone saw the old question; after, everyone sees the anonymous one and is stamped
  so. AP-Analytics' Traffic card reads 9 Oct to 3 Nov, the whole days in between.
- **On the KPI page.** _Survey Drop-off Rate per Question %_ in Notion shows, every morning, the
  drop-off at the email question per version over the test's window, marked ended
  (`kpi-dropoff`).

### The opt-in question and its "miss out" sheet

`16015`, "Would you like to receive free LoveIQ hints and insights?", is the last question (in
version A of [Survey 2.0](#survey-20)'s last questions the name comes after it). Its
Yes sets `survey_submission.marketing_opt_in`, and nothing is picked until the reader taps.
Mark's design of 2026-11-10 (Claude Design `NGyoLVAex5vSW4voVs7Tcc`, board "Opt-in · B · Sample
email sheet on Next") adds a second ask after a No:

- **When it opens.** A No followed by Next opens a bottom sheet, "Sure you want to _miss out_?",
  instead of submitting. Every way off the question (Next, Auto-advance, Enter, ArrowRight, a
  swipe) goes through `goNext`, which holds the submit there. It opens once per run:
  `loveiq-survey-optin-sheet` in localStorage holds the run's `startedAt`, so a reload, a pause
  or a Previous does not ask again, and the next run does.
- **What its buttons do.** "Yes, I want to keep learning" writes the question's own Yes, word
  for word, and goes on. "Not now" keeps the No and goes on, in one tap. Going on submits where
  the question is last, and opens the name in version A of Survey 2.0's last questions. Tapping
  outside it, Esc or a swipe down closes it and leaves the reader on the question with the No
  still picked; the next Next goes on. Back goes to the email question and the sheet closes with it, as the Pause dialog
  does. Taps in its first 400 ms are ignored and focus lands on the sheet, not on Yes, so a
  double tap on Next or a held Enter never gives consent.
- **What is recorded.** A Yes given once the sheet has been shown, in it or on the question
  after closing it (also after a reload), is sent as `marketingOptInVia: "sheet"`
  ([API](api.md#post-apisurvey)) and stored with the consent version
  `2026-10-14+sheet-2026-11-10` (`MARKETING_OPT_IN_SHEET_TERMS_VERSION`): that reader saw the
  question's words and the sheet's. A Yes from a reader who never saw the sheet keeps
  `2026-10-14`. PostHog and GA4
  get `survey_optin_sheet_shown`, then `survey_optin_sheet_closed`, whose `outcome` (`yes`,
  `not_now`, `dismissed`), `via` and `ms_open` (how long it was open, from 2026-11-25) go to
  PostHog only.
- **The copy** lives in [`optInSheet.ts`](../features/survey/optInSheet.ts). A change there is a
  change to consent text: bump `OPT_IN_SHEET_COPY_VERSION` in the same commit.
- **The fine print's figure** is measured, not the design's 97%. On 2026-11-10, 2,551 addresses
  outside the team had taken the survey since 2026-03-24, and 108 of them had unsubscribed from
  our emails: 95.8% stayed, shown rounded down as 95%. The query sits beside the copy in
  `optInSheet.ts`; run it again before changing the number.

- **Measuring it.** From 2026-10-14 to 2026-11-10, 66 of 200 submissions opted in (33%). The
  16015 answer split is on AP-Analytics' Survey page; the Yes rows from readers who were shown
  the sheet are those whose `marketing_opt_in_terms_version` contains `+sheet-`, and PostHog's
  `survey_optin_sheet_closed` with `outcome` `yes` counts the Yes given in the sheet itself.
  Since 2026-11-25 AP-Analytics shows it as the last sheet in Survey › Sheets (sheet 8 since the
  premium survey upsell became sheet 7 in December 2026), in the question funnel after the opt-in
  and as the last pin on the charts: who saw it, who left with it open, its median time open (its
  `ms_open`; before 2026-11-25, the time between its two events) and its conversion (that Yes).
- **Phones and wider.** Mark drew it for phones (390 px). From 640 px it stays a bottom sheet, at
  most 480 px wide.

### Sheets between questions

Mark's "Survey & Report Components" (Claude Design `NGyoLVAex5vSW4voVs7Tcc`, page "Survey –
Proposal 10.11.2026", posted 2026-11-11): six short cards at fixed points in the survey, each
with a "Keep going" that carries on, and since Mark's card "Upsell Survey Instruments"
(2026-12-09) a seventh, the premium survey upsell. The rules are in
[`surveySheets.ts`](../features/survey/surveySheets.ts), the words in
[`surveySheetsCopy.ts`](../features/survey/surveySheetsCopy.ts), the drawing in
`features/survey/ui/sheets/`.

| Sheet           | Opens                                         | Says                                                             |
| --------------- | --------------------------------------------- | ---------------------------------------------------------------- |
| Science         | after 02004 (where the best sex starts)       | more people love to respond (36%) than to start (12%)            |
| Trustpilot      | after 03008                                   | the TrustScore and one real review, word for word                |
| Expert quote    | before 01005, never within the first 10       | an expert's words                                                |
| Halfway         | after 11003                                   | the steps ahead; the Core Archetype free, the Light Report €1.99 |
| State of Desire | after 16005 (where the reader's sexuality is) | "only 15% … steady", the report, and a tick box for a €5 code    |
| Report map      | after the question that leaves three to go    | the 6 parts, 17 chapters; the Light Report at a price you choose |
| Premium upsell  | after 11001 (question 31 of 62)               | a premium survey for €1.99, or standard, free and picked         |

- **Placed by question, not by position.** C13 asked the questions in two orders, and the
  reorder still to come moves them again. In C13's control order 01005 is question 3, so the
  expert's sheet stayed shut there. Since the test ended (2026-11-21) every new run is asked
  the new order, where it opens; a draft resumed in the old order still skips it. Survey 2.0
  has spots of its own (`survey2Placement`, see [Survey 2.0](#survey-20)).
- **When they open.** A sheet "after" a question holds the move: Next, Auto-advance, Enter,
  ArrowRight and a swipe all go through `goNext`, which opens it instead. One "before" a
  question rises over it as it arrives. Each opens once per run (`loveiq-survey-sheets`, keyed
  by the run's `startedAt`), never on Back, a resume or the jump menu, and one at most per move.
  A jump in the staging menu makes the run forget which it has seen, the miss-out sheet too, so
  a reviewer sees each again when passing its question (Fatih, 2026-11-15).
- **Closing.** Keep going carries on (a "before" sheet leaves the reader on its question).
  Tapping outside, Esc or a swipe down do the same: these sheets ask nothing. Back closes it and
  steps back. The map and the upsell are full screens with Previous (back to the question) and
  Next.
- **Switches.** One `system_flags` row per sheet (`survey_sheet_*`), read with the default off
  ([`sheetSwitches.ts`](../features/survey/server/sheetSwitches.ts)); no row is seeded but the
  upsell's (off, `20261213010000_survey_sheet_upsell_flag.sql`). On dev,
  previews and staging `?sheets=all` (or `?sheets=science,halfway`) shows them without a
  switch; production ignores it. A reader who paid before the survey never sees a sheet with a
  price (Halfway, State of Desire, the map, the upsell). The Trustpilot sheet needs the site's Trustpilot
  switch and numbers, or it is skipped.
- **Sheet 4 is out (Mark, 2026-11-25).** The halfway sheet ("Preliminary Results") opens for no
  reader, in the classic survey and in Survey 2.0, whatever its switch says (`RETIRED_SHEETS`):
  Mark found it quadruples the drop where it opens, naming the price halfway doesn't lift
  payments, and the price test's page no longer asks everyone €1.99. The other sheets stay and
  are read without it. `?sheets=all` leaves it out as production does; `?sheets=all,halfway`
  still previews it for its redesign. AP › Survey keeps its figures, marked "Taken out on 26 Nov" (Mark asked on 25 Nov; it left production with #789 on 26 Nov at 01:46 Berlin).
- **Going live (Fatih, 2026-11-14).** Science, Trustpilot and State of Desire go on first: both
  C13 orders meet them alike. The expert's sheet waited for the C13 check-in (2026-11-20): C13's
  control order asks 01005 too early for it, so only one C13 half saw it. Fatih and Mark called
  C13 for the new order that day, so every new run is asked it now.
  Halfway belongs to Mark's 50/50 of his new €1.99 page (`docs/runbooks/PRE_UNLOCK.md`), so it
  needs that test's switch on as well as its own (`GATE_TEST_SHEETS`). Both halves met it, each
  in its page's words (Mark's write-up, 16 Nov): before his new page the Core Archetype is Free
  and the Light Report costs €1.99; before today's page it has one locked step, "Unlock your Core
  Archetype for €1.99". The arm is the run's session id (`shared/experiments/gateRevealArm.ts`).
  A `?sheets=` preview shows it on staging; `?reveal=1` or `0` picks a half on dev and staging.
  While Choose your price is on (`report_gate_choose_price`), it is off for everyone: no reader
  meets the €1.99 page it describes (since the picker test's release, neither half does). The
  expert's words need her written agreement.
- **Sheet 6 is Mark's "How to read your report" (2026-12-08).** He asked to replace the map that
  showed a price (#all-loveiq, 8 Dec): the Light Report's four chapters, the Core Archetype among
  them, carry a price tag where the map said €1.99 or Free, and the legend says "You choose the
  price … even for free". That is true only of Choose your price, so the map runs only while
  `report_gate_choose_price` is on (`CHOOSE_PRICE_SHEETS`), for both halves of the picker test,
  and never before the fixed €1.99 page, whatever its own switch or a preview says. It keeps the
  id `reportMap`, its switch and its spots, so AP › Survey and PostHog read it on the same row
  from its deploy. `?sheets=all&price=1` previews it on dev and staging, and on the production
  build the end-to-end tests run (`SURVEY_SHEETS_PREVIEW=1`). On a desktop (from 640px) the map
  keeps the board's one column (Mark at the sync, 10 Dec: one column, not scrollable, the shadow as
  it is) and takes the height the screen leaves it under the heading, 0.46 to 1.2 times the board's
  size, so the screen doesn't scroll and the card's shadow isn't cut (Mark, 9 Dec: "It is
  scrollable and then the shadow cuts off on the left"). Only a window under about 600px tall
  scrolls, and above 500px it draws no scroll bar (Mark at the sync: "Why is it scrollable
  again?"). Since 11 Dec it is drawn as Hana redesigned it (Mark: "Can we please go with Hana's
  design"): rows without outlines, the Light Report's four chapters dark with their price tag,
  the four featured chapters with a filled badge for the part the price opens, the rest grey with
  a light lock, the card 214px wide in Plus Jakarta Sans, and no lock beside "You choose the
  price". The site's own Jakarta faces have no medium weight (500 is drawn at 400), so the card
  asks first for `Plus Jakarta Sans Variable`, the same files over their whole range
  (`app/fonts.css`). Her board lists the chapters as they were before 16 Oct, so the map keeps the report's
  own 17. A phone under 375px, narrower than her board, draws the map at 156px instead of her
  169px, so the legend's pill still fits beside it.
- **Sheet 7 is the premium survey upsell (Mark's card "Upsell Survey Instruments", 2026-12-09).**
  A fake door: halfway, where the counter reads 31/62 (after 11001; in Survey 2.0 31/61, after 14021,
  Halfway's old spot, and one sheet opens per spot, so a preview naming both shows Halfway), the
  reader picks "Upgrade to premium survey" (€1.99, its three points) or "Continue with standard"
  (Free, picked from the start). Nothing is sold and nothing changes: Next carries on to the next
  question either way, and `survey_sheet_closed` says which was picked (`ticked`: premium). It is
  drawn word for word from Mark's board "Halfway · Premium upsell · free first · A" (the canvas
  above, 390 x 892), except the quote's words: the board had the expert saying she took the
  premium survey, which nobody can yet, so she gives her view as a researcher instead ("Extra
  tests are worth every cent. They make a report far more complete.", Fatih, 2026-12-14; she
  approved these exact words before release, so a change to them needs her approval again). Its
  top row (Auto-advance, Pause) and footer (Previous, Next, the progress) are the question's own, so
  on a phone they stay where question 31 had them, with its real count. A pick in the first 400 ms
  is ignored, as the State of Desire tick is; Auto-advance never moves on from it. Previous and Esc
  go back to question 31 (`via: "previous"`, no pick sent). Pause opens the pause dialog over it and
  sends no close, so a reader who leaves from there counts as one who left with it open. Its options
  hold prices, so they don't move as it arrives. No board draws it on a desktop: from 640px it takes
  the map's 768px column, its content 60px in. Its switch is `survey_sheet_upsell`; `?sheets=upsell`
  previews it. AP › Survey › Sheets reads it as sheet 7, "Premium survey upsell": its Conversion is
  its click-through (picked premium and pressed Next, over everyone it opened for), on its own row
  and kept out of the Conversion tile.
- **The State of Desire tick.** Mark, 13 Nov: "just record the tick for now"; he sends the study
  by hand. A tick is kept for its run (`loveiq-survey-desire-tick`) and sent with the answers
  (`stateOfDesireTicked`); the submission's #incoming-surveys message then says "State of
  Desire: ticked (send the study)", and /admin has the address by submission. The submit keeps
  it with its own consent record, `survey_submission.state_of_desire_opt_in_at` and
  `state_of_desire_opt_in_version` (the box's words, `DESIRE_SHEET_COPY_VERSION`), in a PATCH
  of its own, and the message reads it off the row, so every later edit keeps the line. The
  EUR 5 code is Mark's, sent by hand: nothing sends it by itself (17 Nov).
- **The numbers.** Sheet 1's shares (respond 36%, start 12%, naturally 44%, plan 6%) and sheet
  5's 15% are measured on finished surveys without the team's own runs, rounded down; the
  queries sit beside the copy. The design's "Most people love to respond" was not true (most
  say it happens naturally), so the sheet says "More people love to respond", with 36% against
  12% in the line under it. It is one message for every reader (Mark's review, 12 Nov); the
  answer-by-answer headlines are gone.
- **Measuring them.** PostHog and GA4 get `survey_sheet_shown` and `survey_sheet_closed`
  (`sheet`, `question_id`); how it closed, how long it was open and the tick (the upsell's pick)
  go to PostHog, not GA4. Our own `survey_sheet_event` keeps every opening and closing with all
  of it, under the survey's session, from 17 Dec 2026 (`/api/survey-sheet-event`); the opt-in's
  miss-out sheet is `missOut` there. Survey 2.0's micro-rewards send the same events, as
  `microReward1` to `microReward6` (see [Survey 2.0](#survey-20)).
  AP-Analytics' question funnel shows the drop-off right after each sheet, before and after its
  switch goes on.

#### Their motion

Researched 2026-11-12 (NN/g on durations, Material 3 and Carbon motion, WCAG 2.2 2.3.3, the
goal-gradient and endowed-progress studies of 2006, web.dev on animation cost):

- Content fades up 8px over 240ms on the house curve `cubic-bezier(0.16, 1, 0.3, 1)`, groups
  50ms apart from 120ms. Each sheet has one moment of its own: the share counting up (Science,
  and State of Desire's 15%), "Excellent" and the stars arriving one after another
  (Trustpilot), the three steps arriving one after another (Halfway), a phrase turning to the
  brand gradient (Expert), the map building part by part.
- Mark's review (12 Nov) slowed the moments down: numbers count up over 1.2s from 400ms, the
  halfway steps arrive 320ms apart over 420ms each, the stars 110ms apart. The slowest sheet has
  settled by about 1.7s, and no single animation runs longer than 450ms. Keep going works from
  the first frame; the only guard is the 400ms that keeps a double tap on Next from skipping a
  sheet unseen.
- His second review (13 Nov) asked for slower again on Trustpilot, Halfway and the map: those
  three run at `--sheet-tempo: 1.5`, every duration and delay multiplied, so their order and
  spacing hold (no animation past 700ms; the slowest sheet settles by about 2.2s). Science's
  12% now counts up too, at the same speed, once the 36% is halfway. The expert's card lost its
  own entrance ("no need for an animation of the image"): the whole card slides up over 0.75s
  instead of 0.45s, and its phrase turns once it has landed. State of Desire stays as it was.
- His third review (15 Nov), "so that the user actually sees it appear": every sheet rises over
  1s (it was 0.45s, most of its travel in the first 100ms; the expert card's 0.75s still felt
  fast to Fatih). The map runs at `--sheet-tempo: 2.25` and its screen fades in over 0.45s
  ("slow down all the animations"). Trustpilot's quote arrives once the last star has landed
  and fades in over 0.75s on ease-out ("a bit later and fade in slower"). No CSS animation
  runs longer than 1s (the numbers still count over 1.2s); the slowest sheet, Trustpilot,
  settles by about 2.7s.
- Only transform and opacity move, plus a check's stroke and one phrase's color. Nothing loops,
  nothing overshoots, no confetti, no countdowns, and nothing moves on a price or a lock.
  Trustpilot's stars keep their shape, colors and fill (its brand rules): they only arrive.
- Under reduced motion nothing moves: numbers stand at their value and the check is drawn. The
  rules are a test (`features/survey/tests/sheetsMotion.test.tsx`); the end-to-end spec
  (`e2e/survey-sheets.spec.ts`) checks the timings in a real browser.

### Measuring CTA click-through by urgency band

This needs no instrumentation — `analytics_event` already carries `survey_submission_id`,
and the urgency answer is on the same submission, so it is a join. Deliberately kept as a
first-party query rather than an event property: 16002 is an answer about someone's sex
life, and attaching it to a client-side analytics payload would send special-category-
derived data to a third-party processor, which is the mistake `PRICING_SIGNAL_QIDS`
exists to prevent.

```sql
with urgency as (
  select ssa.survey_submission_id as sid, ssa.normalized_value as u
  from survey_submission_answer ssa
  join survey_question q on q.id = ssa.survey_question_id
  where q.frontend_qid = '16002' and ssa.normalized_value is not null
),
banded as (
  select sid,
         case when u >= 5 then 'high (5-7)' when u <= 3 then 'low (1-3)' else 'mid (4)' end as band
  from urgency
)
select b.band,
       count(distinct b.sid) as people,
       count(distinct ae.survey_submission_id) filter (where ae.event_type in
         ('sticky_unlock_clicked','lock_icon_clicked','paywall_initiated')) as clicked_cta,
       count(distinct ae.survey_submission_id) filter (where ae.event_type = 'begin_checkout')
         as began_checkout
from banded b
left join analytics_event ae on ae.survey_submission_id = b.sid
group by b.band order by b.band;
```

Run on 2026-09-11, this returned a real split — high-urgency readers clicked a paywall CTA
at 5.8% against 1.7% for low urgency, and began checkout at 9.1% against 6.6%. That is the
evidence the urgency-gated CTA was meant to rest on.

## Survey 2.0

Mark's survey review (Claude Design canvas `LcXv9Kc2vTQR1jGhacobak`, pages "Survey review" and
"Pre Survey Wizard", posted for development 2026-11-19), built as a third version of the survey
next to C13's two orders. It won its test against the classic survey (#14, 28 Nov to 17 Dec 2026;
Mark and Fatih closed it on 17 Dec). Since then everyone but pay to start's buyers takes it, while
its switch is on.

- **Switch.** `system_flags` row `survey_2`, read with the default off
  ([`survey2Switch.ts`](../features/survey/server/survey2Switch.ts)); no row is seeded. On dev,
  previews and staging (and the e2e server, `SURVEY_SHEETS_PREVIEW=1`) `?order=survey2` shows it
  without the switch, and `?order=control` or `?order=variant` show the classic survey while it is
  on. Production ignores `?order=`.
- **Who gets it: everyone, since its test ended.** While the switch is on, every fresh run gets 2.0
  (`freshQuestionOrderArm` in [`questionOrderArm.ts`](../shared/experiments/questionOrderArm.ts)),
  and while it is off the classic survey in the new order. From the switch-on (`SURVEY_2_TEST_START`,
  28 Nov 2026, 17:01:45 UTC) to `SURVEY_2_TEST_END` it was the Survey 2.0 test (Mark, sync
  2026-11-25: stacked on the question order test, its control that test's winner): half of the
  fresh runs got 2.0, dealt by the session id. Mark and Fatih closed it on 17 Dec 2026, Survey 2.0
  the winner. A `?order=survey2` preview (staging, the e2e server) gets 2.0, and `?order=control`
  or `?order=variant` the classic survey (`survey2ForVisit`). The survey page (its consent, and its
  guide unless `survey_guide_all` shows the guide to every run) and the questions read the same
  `freshQuestionOrderArm`, so the consent and the questions always agree. The version is decided
  once per run and kept in the draft (`orderArm: "survey2"` or `"variant"`), as C13's order was: a
  classic draft keeps its order when the switch goes on, and a 2.0 draft keeps 2.0 when it goes
  off. A reader who paid before the survey (pay to start) gets the classic survey. The server
  stamps `question_order_arm = 'survey2'` on a submission that answered one of its own questions,
  17001 to 17004 (`isSurvey2Run`), and `'variant'` on a classic one.
- **The short guide.** In place of the intro and its four slides: three cards under a "Short guide /
  before you start" header (three rules, the perspective of today, privacy) on steps 0 to 2
  ([`features/survey/ui/guide/`](../features/survey/ui/guide/)), then the consent on step 5 in 2.0's
  words: the 18+ and the use of the answers, sex life included, as two ticks, and the terms in a line
  under the buttons. The page shows the consent of the version the run's questions use. The
  cards record `guide_card_1..3`, `guide_back_2..3` and `guide_skip_1..3` in `funnel_event`;
  `consent_view`, `consent_back` and `survey_engine_mount` are recorded as before. People "Skip
  the landing page" sent straight here ([`features/landing`](../features/landing/AGENT_README.md))
  also see our logo above the cards, linked to the site; nobody else does. The cards and the
  consent fit the screen without scrolling, above the cookie banner while it is up: their sizes
  give way as the free height shrinks (`FIT_SCREEN` in
  [`SurveyGuide.tsx`](../features/survey/ui/guide/SurveyGuide.tsx), `e2e/survey-guide-fit.spec.ts`).
- **The short guide for every run.** Mark (8 Dec 2026): "Ideally it is rolled out 100% to gather
  data faster". While its own switch, `survey_guide_all`, is on, every run opens on the guide
  ([`guideSwitch.ts`](../features/survey/server/guideSwitch.ts), read default off; `?guide=all`
  previews it off production). Only the cards change: a classic run keeps today's consent and
  questions, and its first card says 15 minutes (`CLASSIC_SURVEY_MINUTES`, the figure its progress
  bar counts from), a 2.0 run's 9 (`SURVEY_2_MINUTES`). The cards record the guide's steps for
  every run that sees them.
- **The screens.** 61, in Mark's order (`SURVEY_2_ORDER` in
  [`features/survey/survey2/order.ts`](../features/survey/survey2/order.ts)): his 61 entries with
  16016 split in two and the expert question, retired since, left out. A question a landing card
  answered is dropped, as in the classic survey: 01002,
  or 10003 on the pain-point page's version C, which is 2.0's first screen, so that run opens on 11003
  with 60 screens (AP tells it apart by that opening). 16009 is not asked. Three closing questions are new: 17001 (how much the reader
  enjoyed the survey, 1 to 7), 17002 (how much it helped them reflect, 1 to 7) and 17003 (a fair price
  for the full report, seven bands).
- **The expert question, retired.** No longer asked since December 2026, with the rest of the feature
  (LoveIQ Sync, 16 Dec 2026): it is in `HIDDEN_QIDS`
  ([`questionFlags.ts`](../features/survey/questionFlags.ts)), so a new run goes from the price
  question to the details page. A run that had answered it keeps its screen, because a draft resumes
  by its saved position (`askedScreens`), and the server keeps that answer, so a Yes given before
  still reaches #expert-talks. AP counts calls up to its last whole day (`CALL_OPT_IN_TO`). To ask it
  again, take it off the list and move that day. How it works: 17004, right after the price question
  (Mark, 24 Nov 2026), offers a free talk with one of our experts: Yes, Maybe later or No, the Yes
  tagged "Free". A Yes opens a phone
  field under it (a country code, any of the 200 countries listed by name, starting with the
  reader's own from the browser's time zone or language until they pick one, Germany's when neither
  names a country (Mark, 24 Nov; every country since 28 Nov,
  [`phoneCodes.ts`](../features/survey/survey2/phoneCodes.ts)); and the number, Marcus's ask), and
  Next waits for six digits ([`expert.ts`](../features/survey/survey2/expert.ts)). The number travels as the
  question's text box (`17004_other`), filed as the Yes answer's text; the server keeps it only with
  a Yes. A submitted Yes with a number is posted once, after the response, to the private Slack
  channel #expert-talks (`SLACK_EXPERT_TALKS_CHANNEL_ID`, through the journey bot), where Mark and
  Marcus pick up the calls (LoveIQ Sync, 26 Nov 2026): the name, the whole number and the country,
  the email masked, a "Team test" mark for an @loveiq.org address, and a button to that survey's
  answers in AP's explorer, where the caller reads them: the post carries none (data protection
  officer, 28 Nov 2026; [`expertTalkPost.ts`](../features/survey/server/expertTalkPost.ts)). Each
  post ends with "How we call", the data protection officer's rules for the call (DPIA R3.9). It is
  personal: the privacy policy says so (§3.6), the field's help text says how to have the number
  deleted (`hello@loveiq.org`), the team copy and AP's explorer mask it, and the field is kept out of
  session recordings ([LAWFUL_BASIS](compliance/LAWFUL_BASIS.md) A27).
- **Simpler words, same answers.** Twelve questions take Mark's wording in 2.0 only
  ([`copy.ts`](../features/survey/survey2/copy.ts)). A reworded option shows its new label but is
  stored, scored and matched under its old value (`optionLabels`), so scoring, boosts and the pricing
  rules are unchanged.
- **16016 in two screens.** `16016a` asks for up to two of the 13 areas; 16016 then lists only those
  areas' topics, under small headings, up to three. Going back and changing the areas drops the topics
  outside them. `16016a` is never submitted.
- **One details page.** `00010`, the last screen (a run in the test of its last questions, below,
  gets its version's screens instead), asks for the name, the email (with the privacy tip until
  there is one), one field at a time
  ([`DetailsStep.tsx`](../features/survey/ui/questions/DetailsStep.tsx)). Once there is an email, the
  newsletter switch opens under it (Mark's board 2b, 24 Nov 2026), off until the reader turns it on:
  a switch that starts on is no valid consent. With the switch off, the Next that leaves the email
  stores a No and first opens the miss-out sheet, once per run.
  A step still to come opens only through Next, never by a tap on its row. It writes today's ids
  (00001, 00000, 16015), so emails, Slack, pricing and exports read them as before. Since 19 Dec
  2026 it asks no country or postal code (Mark, 16 Dec): `/api/survey` stores the country the
  reader's network gives (CloudFront's header) under 15001, which sets the price tier, and the
  browser's time zone on `survey_submission.time_zone`, which times the newsletter. An
  email the server refuses brings the reader back to this page with the email field open. `00010` is
  never submitted.
- **The test of its last questions.** Mark's A/B test of the screens after the price question (card
  "New Survey 2.0 iteration", Claude Design canvas boards of 17 Dec 2026): while its switch,
  `survey_2_details`, is on, every fresh Survey 2.0 run gets version A or B in place of the details
  page, drawn from its session id (`assignDetailsQuestionsArm` in
  [`detailsQuestionsArm.ts`](../shared/experiments/detailsQuestionsArm.ts), its own salt, half and
  half). The draft keeps the version beside its order (`detailsArm`), so a reload, Back or resume
  keeps it; a draft begun before the switch-on keeps today's page, as does every run while the
  switch is off. Off production, `?details=a` or `?details=b` previews a version wherever `?order=`
  works. A preview link that names another version than the run open in the browser (`?order=`,
  `?details=` or `?rewards=`) starts a new run, as Start over does (`previewReplacesRun` in
  [`useSurveyState.ts`](../features/survey/ui/hooks/useSurveyState.ts)): a draft resumes at its
  saved position, and version A's 63rd screen is past the end of version B's 62, where the survey
  opened its pre-report with nothing submitted (staging, 21 Dec 2026).
  - **Version A** (63 screens): the email on its own (00000), the newsletter question on its own
    (16015), then the name (00001).
  - **Version B** (62 screens): one page with the name, then the email (`00011`, a new id so its
    numbers stay apart from today's page, `00010`), then the newsletter question (16015).
  - **Words** are Mark's boards', verbatim, for Survey 2.0 only
    ([`copy.ts`](../features/survey/survey2/copy.ts)): A's email "What's your email?" with "Feel
    free to use an anonymous one."; the newsletter question "Would you like to receive free LoveIQ
    hints and insights?" with "This includes insights on sexuality, intimacy, research papers, news
    and future advanced tests.", the classic survey's two answers, nothing preselected; A's name the
    classic question's words; B's page "We use these to send your personalised report to you." The
    newsletter's line on opens and clicks is not among them.
  - **The miss-out sheet** opens when the reader leaves the newsletter question with a No, wherever
    it stands, once per run: in A the name comes after it, in B the end.
  - **No country or postal code.** Neither version asks them, as today's page hasn't since 19 Dec
    2026: the server stores the network's country (15001) and the browser's time zone as it does
    for that page (above).
  - **The server** takes the version the run's draft recorded (`detailsArm` in the request: its
    answers can't show it), keeps it only for a Survey 2.0 run and stores it on
    `survey_submission.details_arm` with the consent record. Slack counts the run out of its
    version's screens ("of 63", "of 62", also when its journey post is rebuilt; the reminders R1
    and R2 keep "of 61": a draft can't show its version before its last screens), and a newsletter
    Yes is filed under `MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS` (2026-12-17, or its sheet
    form). Slack labels the country of every Survey 2.0 run begun since 19 Dec 2026 "Country (from
    network)".
  - **AP-Analytics.** The Survey page's "Last questions test" section
    ([`details-test.ts`](../features/admin/server/ap/details-test.ts)) reads Before (Survey 2.0's
    runs with today's last page, from 19 Dec 2026, 21:10 Berlin, when it took its current form, to
    the switch-on), Version A and Version B from
    the switch's first switch-on on the admin page (its log of switch changes, `admin_audit_log`) to
    its switch-off, so the result stays on the page once the switch is off. Each run counts in the
    version it was asked, read from the last screens it reached; one that left before them, in the
    version its session drew while the switch was on. The main number is the share of the runs that
    reached the last questions that went on to finish; completion from question 1 and newsletter
    yeses are read beside it. Each version has its own pill and funnel (the page opens on version A
    for a range ending between the switch-on and the switch-off); the Sheets section shows all
    Survey 2.0 runs together under them, since PostHog can't tell an early leaver's version. The
    Notion drop-off pages list each version's last screens after today's last page.
  - **Apply before deploying.** `20261218120000_survey_2_details.sql`: the switch's row (off),
    `survey_submission.details_arm` (Slack's journey posts select it, so it must exist first),
    `details_questions_arm()` (the same draw in SQL, for AP's explanations) and `ap_survey_steps`,
    whose name question now marks a classic run only among its first 10 questions (version A asks it
    last). Check first that production's `ap_survey_steps` is 20261214220000's (the header says
    how). Its rollback is in `supabase/rollbacks/`.
- **The micro-rewards test.** Mark's six statistics after an answer (card "Six micro-rewards in
  survey", Claude Design page "Survey - Proposal 16.12.2026", boards `P3-*`): while its switch,
  `survey_2_micro_rewards`, is on, half of the fresh Survey 2.0 runs get them, drawn from the
  session id with a salt of its own (`assignMicroRewardsArm` in
  [`microRewardsArm.ts`](../shared/experiments/microRewardsArm.ts)). The draw doesn't move with the
  test of its last questions, so every run sits in one of four cells of about 25%. The draft keeps
  the half as `rewardsArm`; a draft begun before the switch-on gets none, as does every run while
  the switch is off. The other half sees Survey 2.0 as it is, the Science sheet included (Fatih,
  18 Dec 2026). Off production, `?rewards=on` or `?rewards=off` previews a half wherever
  `?details=` works.
  - **What the reader sees.** After the answer, Next turns the same screen into the statistic: the
    rest of the screen greys out in the sheets' grey, the statistic and Next left bright (Mark and
    the sync, 21 Dec 2026; Next lit, Fatih, 22 Dec; `EchoSpotlight` in
    [`MicroRewardEcho.tsx`](../features/survey/ui/MicroRewardEcho.tsx), and the footer rising over
    it with its own grey under Next), the answers lock and Next fills from left to right, then the
    next question comes after 6 seconds (`MICRO_REWARD_HOLD_MS`; Mark's boards said 4, too short to
    read the bars; 8 on the bars was too long).
    Taps go through the grey, so Next, Previous and Pause work as on any question.
    Next pressed again moves on at once, but not in the statistic's first 0.4 seconds, when a press
    is a double tap's (`OPEN_GUARD_MS`, as on the sheets), and a key held down doesn't skip it.
    Previous and the phone's Back work as on any question. Screen readers hear the statistic, Echo
    B's shares included. With Auto-advance on, it waits 1 second (not 350 ms) before a statistic
    still to come. Pause stops its seconds; after Continue the statistic stays and Next moves on.
    Each shows once per run (`loveiq-survey-echoes`, keyed by the run's start), so going back and
    forward again, or a reload, shows the question without it; the staging jump menu forgets them,
    as it does the sheets. Under reduced motion nothing moves and the seconds still run.
  - **The six** ([`microRewards.ts`](../features/survey/survey2/microRewards.ts), drawn by
    [`MicroRewardEcho.tsx`](../features/survey/ui/MicroRewardEcho.tsx)): on the scale questions
    11003, 01002 and 09013, "How **2,960 people** answered this" and under it a card, its words
    picked by the answer (5 to 7, 4, or 1 to 3; the line added by Mark on 23 Dec 2026, so the card
    says whose numbers they are); on 11001, 02004 and 03010, each answer's share as a bar and a %,
    the picked one darker, with the same line under them.
  - **Order.** Three questions come later in that half, as on Mark's plan board: 01002 after 08005,
    03010 after 15006 and 09013 after 16016 (`SURVEY_2_MICRO_REWARDS_ORDER` in
    [`order.ts`](../features/survey/survey2/order.ts)). The statistics follow questions 2, 4, 12,
    25, 37 and 49. The Science sheet is out of that half (the statistic on 02004 shows the same
    question's shares), and three sheets open earlier than on Mark's board: the expert after
    question 20 (22 without), the upsell after 29 (31) and State of Desire after 44 (45). The count
    stays /61, with either version of the last questions.
  - **Words and numbers.** The statistics' words and shares are the boards', verbatim. The
    questions keep their live words: the boards shorten a few answer labels, which stay as they
    are, so the test changes nothing else. The shares were recounted from finished surveys to 16
    Dec 2026 (each person once, the team's own runs left out): every share matches the boards to
    the point, and each bar question was answered by exactly 2,960 people. They are fixed in code
    with that date. Mark's rules hold, each checked by a test: never on pain, pressure, health,
    low desire or money, only on one-answer questions, and only after the answer.
  - **Measuring it.** Each statistic sends the sheets' events, `survey_sheet_shown` and
    `survey_sheet_closed`, as `microReward1` to `microReward6` (numbered as above, so an order
    change never renumbers them), closed by Next (`keep_going`), by its seconds (`timer`), by
    Previous or by the phone's Back, with how long it showed; `survey_sheet_event` keeps them too.
    Nothing is stamped on the submission: AP places a run by its session's draw inside the
    switch's window, and `micro_rewards_arm()` repeats the draw in SQL. A question's time includes
    its statistic's seconds, in AP and in Jarvis's answer gaps, and a reader who leaves during one
    counts at that question.
  - **AP-Analytics.** The Survey page's "Micro-rewards test" section
    ([`micro-rewards-test.ts`](../features/admin/server/ap/micro-rewards-test.ts)) reads With
    against Without over the runs begun while its switch was on: from its first switch-on to its
    switch-off, leaving out each time it was off in between (`switchSpell` reads every change from
    the admin page). Its main number is the share of the runs that answered question 1 that reached
    question 10 (questions 1 to 10 are the same in both halves), with lift, chance to beat,
    confidence and a verdict. Completion and the paid pre-unlock rate of each half's finished
    surveys sit beside it. The runs with micro-rewards get funnels in their own order, as pills in a
    "Micro-rewards test" row; Survey 2.0's and the versions' pills keep the runs without them. The
    Sheets section lists the six from the switch-on, and Science only in the funnels without them.
  - **Apply before deploying.** `20261219120000_survey_2_micro_rewards.sql`: the switch's row (off)
    and `micro_rewards_arm()`. Its rollback is in `supabase/rollbacks/`.
- **Sheets.** The same, at Mark's spots: Science after 02004, Trustpilot after 03013, the expert
  after 03012, State of Desire after 16005 and the report map after 17002 while Choose your price
  runs (`survey2Placement` in [`surveySheets.ts`](../features/survey/surveySheets.ts)). Halfway's spot was after 14021; it is
  out of the survey since 2026-11-25 (see the sheets above), and the premium survey upsell opens
  there now, at 31/61 with 2.0's own minutes. The miss-out sheet opens on the details page, and in
  the test of its last questions after a No on the newsletter question. The runs with micro-rewards
  skip Science, and three of their sheets open earlier (the micro-rewards test, above).
- **Counts.** Its counter reads /61 (`SURVEY_2_TOTAL_QUESTIONS` in
  [`server/utils.ts`](../features/survey/server/utils.ts)), its order less the hidden expert
  question (/63 in version A of the test of its last questions, /62 in B). A 2.0 run counts its
  screens (`countAnsweredQuestions`): the areas screen (16016a)
  through 16016 once the submit drops it, the details page once its email is in. The reminders R1 and R2 count a
  2.0 draft out of 61 at its 9 minutes, the Slack line of a 2.0 submission says "of 61" (every
  rebuild knows it by `CONSENT_TERMS_VERSION_SURVEY_2`), the daily digest names 2.0's own screens by
  their headings, and AP's dashboard header counts its questions.
- **Consent records.** A 2.0 submission is filed under `CONSENT_TERMS_VERSION_SURVEY_2` (2026-11-23)
  and a newsletter Yes under `MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2` (2026-11-24, the switch);
  in the test of its last questions, under `MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS`
  (2026-12-17, the question in Mark's words of that day). Each has a sheet form for a Yes given once
  the miss-out sheet was shown ([LAWFUL_BASIS](compliance/LAWFUL_BASIS.md) A2 and A6).
- **AP-Analytics.** A run is Survey 2.0's when its first questions follow 2.0's screens (it opens on
  10003 and asks the name last, so no classic run fits it). The Survey page stacks the two tests, as
  Mark set them out (sync, 2026-11-25): the question order test (Control the old order, Variant the
  new order; ended 21 Nov) and, once the range has 2.0 runs, the Survey 2.0 test (Control the new
  order's runs begun from the switch-on to `SURVEY_2_TEST_END`, pay to start's buyers out; Variant
  Survey 2.0; ended 17 Dec 2026, Survey 2.0 the winner), a Control and
  a Variant pill each ([`OrderTests.tsx`](../features/admin/ui/ap/OrderTests.tsx)). Its readout, the
  Survey 2.0 test section ([`survey2-test.ts`](../features/admin/server/ap/survey2-test.ts)), counts
  per half the runs that answered question 1 (Next pressed on it, a later question reached, or
  finished) and those that finished, each run in the version it was asked, then the opt-in rate,
  the median time, the expert-talk requests and the pre-unlock per half of the price tests (#13,
  then the Choose your price test), each test's halves in a range that reaches it; only runs begun
  before the test's end count.
  The page opens on Survey 2.0 for a range that reaches the test's last day, the classic survey before it. 2.0 gets its own funnel, time and drop-out charts and its sheets at 2.0's spots, and the
  short guide as a section of its own, read by `ap_guide_facts`: the intro's four headline figures
  for the guide, each with the intro wizard's under it, the day `survey_guide_all` went on (its
  row's last change, while it is on), and its cards. The intro wizard's figure is for the same
  dates; once the range reaches that day, it is for as many days just before it (Mark, 8 Dec:
  "compare with the previous wizard that was live in the last weeks"), and the section moves above
  the intro's, which then holds only the landing card's visitors. The intro's consent row leaves the
  guide's visitors out. Jarvis's
  `intro_completed` counts the guide's last card as the intro's last slide. The drop-off KPI in
  Notion (its page and its row in 📊 KPI) counts 2.0's runs from the week it won its test
  (`SURVEY_2_WEEK`), the classic survey's before; on its page each version of the last
  questions has rows of its own. The digests' drop-off (`get_dropout_funnel`, by position, each
  named after its most-seen question) and the old daily rollup still count 2.0's runs with the
  classic survey's.
- **Apply before deploying.** `20261123215058_survey_2_feedback_questions.sql` (the three closing
  questions; on the production database since 23 Nov 2026, because the `survey-db-sync` check reads
  it), `20261124190000_survey_2_expert_question.sql` (the expert question; the same check needs it
  on the production database before a push that carries it),
  `20261123130000_funnel_event_guide_steps.sql` (the guide's records),
  `20261123140000_ap_guide_facts.sql` (AP's reader for them) and
  `20261208150000_survey_guide_all_flag.sql` (the guide-for-every-run switch's row, seeded off:
  without it the switch reads off and the admin switch API can't turn it on), and
  `20261218120000_survey_2_details.sql` (the test of its last questions, above) and
  `20261219120000_survey_2_micro_rewards.sql` (the micro-rewards test, above). Each has its rollback
  in `supabase/rollbacks/`.

## Related Coverage

- End-to-end flow: [`e2e/survey.spec.ts`](../e2e/survey.spec.ts)
- Survey engine: [`features/survey/tests/SurveyEngine.test.tsx`](../features/survey/tests/SurveyEngine.test.tsx)
- Partial save hook: [`features/survey/tests/hooks/usePartialSave.test.ts`](../features/survey/tests/hooks/usePartialSave.test.ts)
- Submit hook: [`features/survey/tests/hooks/useSubmitSurvey.test.ts`](../features/survey/tests/hooks/useSubmitSurvey.test.ts)
- Tracking hook: [`features/survey/tests/hooks/useSurveyTracking.test.ts`](../features/survey/tests/hooks/useSurveyTracking.test.ts)
- Survey API routes: [`features/survey/tests/survey-handler.test.ts`](../features/survey/tests/survey-handler.test.ts), [`features/survey/tests/survey-partial.test.ts`](../features/survey/tests/survey-partial.test.ts), [`features/survey/tests/survey-tracking.test.ts`](../features/survey/tests/survey-tracking.test.ts)
