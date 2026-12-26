# features/survey

**Purpose:** The assessment funnel at `/survey` — intro wizard → consent → question engine → submission → pre-report wizard.

**Entry:**

- `ui/SurveyPage.tsx` — orchestrator (intro → wizard → consent → engine).
- Survey 2.0 (Mark's survey review; the survey for everyone but pay to start's buyers while the `survey_2` switch is on, since it won its test on 17 Dec 2026; `?order=survey2` off production): a third order arm, `"survey2"`, kept in the draft like C13's. Its screens in `survey2/` (`order.ts` the 61-screen list, `steps.ts` the `00010` details and `16016a` areas screens, `copy.ts` the simpler words, `areas.ts`, `details.ts`), the A/B test of its last questions (switch `survey_2_details`: the draw in `shared/experiments/detailsQuestionsArm.ts`, the endings `SURVEY_2_ENDINGS` in `order.ts`, B's page `00011` in `steps.ts`, the version kept in the draft as `detailsArm`), its micro-rewards test (switch `survey_2_micro_rewards`: the draw in `shared/experiments/microRewardsArm.ts`, the moved order `SURVEY_2_MICRO_REWARDS_ORDER` in `order.ts`, the six statistics in `survey2/microRewards.ts`, drawn by `ui/MicroRewardEcho.tsx` and held by `SurveyEngine.tsx`'s `goNext`, the half kept in the draft as `rewardsArm`), its count in `server/utils.ts` (`SURVEY_2_TOTAL_QUESTIONS`, `countAnsweredQuestions`), its short guide in `ui/guide/` in place of the intro (every run's while `survey_guide_all` is on, each keeping its own consent, questions and minutes: `server/guideSwitch.ts`), its consent as `ConsentScreen survey2`. Classic orders stay byte-identical. See docs/survey.md, "Survey 2.0".
- `ui/SurveyEngine.tsx` — question loop + completion phases. Enter on the answer already chosen (a click leaves focus there) is Next; on any other button it is that button's own press. The card's top row (`ui/SurveyControls.tsx`) holds the Auto-advance switch (off by default, `localStorage["loveiq-survey-autoadvance"]`; a single choice, scale point or country moves on 350 ms later) and Pause (`ui/SurveyPauseModal.tsx`: the draft is saved, `survey_pause`, "Continue where I left off" or the way out). Both left with the 04.10 redesign and came back on Marcus's review of 20.10. A No on the last question, the marketing opt-in (16015), opens `ui/OptInSheet.tsx`, "Sure you want to miss out?", once per run instead of submitting (Mark, 10.11; copy and rules in `optInSheet.ts`, see docs/survey.md). Seven sheets between questions (Mark, 11.11; the seventh, the premium survey upsell after question 31, 09.12) open at his placements, each behind a `survey_sheet_*` switch or the staging `?sheets=all` preview: rules in `surveySheets.ts`, words in `surveySheetsCopy.ts`, drawing in `ui/sheets/` (the opt-in sheet shares their frame, `ui/sheets/SurveySheetShell.tsx`); see docs/survey.md, "Sheets between questions".
- `ui/PreReportWizard.tsx` — 6-slide post-submission wizard (Figma 1071:2092); slide 2, the report map, is `ui/wizard/WizardReportMap.tsx`, its copy `ui/wizard/wizardContent.ts`; its deep-dive tiles step on a vertical swipe and on a tap on the tile peeking in below (pointer shortcuts: the arrows stay the keyboard's way). A phone draws every slide at Figma's 345 x 640, scaled by one factor to fit the screen (`ui/wizard/wizardFit.ts`, measured by `ui/wizard/useWizardFit.ts`: the frame, the safe area, the cookie banner's `--liq-consent-h`), with the footer pinned to the bottom and nothing scrolling; below 0.6 (a phone on its side, or a short one while the cookie banner is up) the slide scrolls at 0.6. From 1024px `ui/wizard/wizard-desktop.css` lays the slides out for a desktop, on `wz-*` hooks inside one media query, so a phone keeps the 393 design. Off production `/wizard-preview` (`app/wizard-preview/`) shows the wizard alone, tracking nothing and starting over at its end, so it can be checked without submitting a survey.
- `ui/SurveyConfirmation.tsx` — processing/success/error screens.
- `ui/questions/` — question type components (SingleChoice, Scale, etc.).
- `ui/hooks/` — survey state, submission, tracking hooks (`useSurveyState`, `useSubmitSurvey`, `useSurveyTracking`).
- `server/` — types, utils, server-side helpers.
- API routes inline at `app/api/survey/route.ts`, `app/api/survey-partial/route.ts`, `app/api/survey-tracking/route.ts`, and `app/api/survey-sheet-event/route.ts` (every sheet opened or closed, into `survey_sheet_event`, beside PostHog).
- Pay to start (`features/pay-to-start`): a browser holding a paid entitlement's cookie submits a claim on it, so the report opens unlocked (`server/claim.ts`, called from `app/api/survey/route.ts`), and the reply names the offer's wizard: four slides for the full report (`wizardSlideOrder("pay_to_start")`), five with the report map for the initial one (`"pay_to_start_initial"`). `sessionStorage["loveiq-paid-wizard"]` keeps it for a reload mid-wizard; `/wizard-preview?variant=` shows either.

**Belongs:** survey UI, hooks, server helpers, submission validation, type definitions.

**Does NOT belong:**

- Scoring (use `features/scoring/`).
- Invite modal (was misplaced here previously; now at `features/invite/`).
- Report rendering (use `features/report/`).

**Related:**

- `data/survey-data.ts` (generated, ~129KB, tracked) from `data/survey-source.csv` via `scripts/update-survey.js`.
- Submission triggers scoring (`features/scoring/logic`) and Slack notification.
