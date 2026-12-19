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
- `server/store.ts` — the two tables: `libido_blueprint_text` (the licensed wording and guide lines)
  and `libido_blueprint_response` (one finished survey: answers, result, spec version, consent version
  and time).
- `server/followUp.ts` — Mira's one follow-up after AI.1 and AI.2 (AI Prompt · Final §9, word for
  word; claude-sonnet-4-6 at temperature 0.3 through `askOnce` in `features/mira/server/model.ts`).
  Self-harm words never reach the model; when she asks nothing, fixed support words with the
  country's line are shown. `app/api/libido-blueprint/follow-up/route.ts` serves it.
- `ui/LibidoBlueprintSurvey.tsx` — the screens. The questions wear the main survey's design, built from
  its own parts in `features/survey/ui` (consent screen, card, answer buttons, ring scale, progress,
  guidance rows, Previous / Next, Auto-advance), as the team agreed on 4 Dec 2026. `ui/LibidoSheets.tsx`
  holds the short screens (research fact after B1.2, expert quote before C.4, the report map
  before the details screen). `ui/LibidoDetails.tsx` is the details screen, the survey's last.
- `app/api/libido-blueprint/route.ts` — the submit: off unless `LIBIDO_BLUEPRINT_ENABLED=true`, scores on the
  server, keeps the details apart (`libido_blueprint_contact`), ties a retake to the same email's
  earlier report, and answers with the private report link (only its token's sha256 is stored).
- `logic/report.ts` — the report: Sanjin's Engine · Final ported line by line (reasons, pattern,
  myth, chapters 2 to 13, rule-outs, guides, the paywall's count). Texts come in from the private
  `report:` rows; `tests/report-parity.test.ts` checks every word against the engine's answer key
  where the private files are (`LIBIDO_TEXTS`, `LIBIDO_ENGINE`), `report-engine.test.ts` by ids in CI.
- `scripts/libido-blueprint/load-licensed-text.ts` — fills `libido_blueprint_text` from a local JSON copy of
  Sanjin's sheet, so the wording never enters the repo.
- `tests/` — the spec's Checks sheet (Mia) to three decimals, the show/skip rules, band edges and the
  rarity table against its rounding rule; `survey-ui.test.tsx` walks the screens.

**Rules:**

- The SESII-W/M and SDI-2 are licensed and their wording is confidential. This repo is public, so their
  questions, answer labels and instructions never go in it: only ids, order, answer values and reversals.
- The report (owned by Eman since 18 Dec): `logic/report.ts` ports Sanjin's Engine · Final, word for
  word on his seven people; its texts are `report:` rows in `libido_blueprint_text`, never in the repo.
  `/libido-blueprint/report/<token>` shows it as stories; before payment `server/reportView.ts` sends
  only the free part. Payment (`server/confirm.ts`, `app/api/stripe/libido-blueprint`) sets
  `unlocked_at`; a full refund or an opened dispute clears it. Each reason page's paragraph is written
  by the model once, after payment (`server/aiParagraphs.ts`: AI Prompt · Final, the `checks.py`
  rules, 1,000 calls a day at most), else our stand-in sentences show.
- The closing questions are END.6, END.7, END.1 and END.3 (v1.5, 17 Dec 2026): END.7 names the END.6
  choice and is skipped after "Nothing, I’m just curious" (L17); END.6's partner option needs a
  partner, and men read "Have more sex drive" (L18). END.2, END.4 (with its phone number) and END.5
  are gone. Scoring never needs them.
- The consent names mood, worry and stress next to sex life, and a line under the ticks says answers,
  without anything that identifies the person, may be used for research and published statistics
  (`CONSENT_VERSION` libido-consent-2026-12-17).
  Mark checks those words against the privacy policy update on the canvas, which must be live first.
- Not built yet: the review short screen (its Trustpilot words are still placeholders) and the intro
  wizard (not designed; the official instructions stay in the survey until it has a place). Open
  questions for Mark and Sanjin, each with what the build does until answered, are in the doc
  "Libido Blueprint: questions for Mark and Sanjin" (19 Dec 2026).
- Pause keeps a draft on the device only (`logic/draft.ts`: answers, screen and consent time), for
  7 days after consent; Start over and a sent survey clear it. Continue asks for consent again and
  the State of Desire tick isn't kept: on a shared device the next person gave neither.
- Mira's prompt still says "LoveIQ's AI" (Sanjin's fix list asks for Applied Psychometrics): kept word
  for word until the AI Prompt changes.
- Before production: load the wording into its table there, and settle the open points of the
  survey's DPIA section (`docs/compliance/DPIA.md` §8: export and erasure, withdrawal, retention, the
  research use). It is activity 30 in `docs/compliance/ROPA.md`.
