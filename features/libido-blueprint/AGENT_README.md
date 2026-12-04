<!-- cspell:words SESII -->

# features/libido-blueprint

**Purpose:** the Libido Blueprint survey (Desire Blueprint on the board): its questions, show/skip
rules and scoring, built from Sanjin's "Libido-Blueprint-Survey-Spec-v1.2" (2 Dec 2026). The spec
is the source of truth: when it changes, change the code and the test to match.

**Entry:**

- `logic/items.ts` — every question in order, who sees it, and the rules (Logic L1 to L13).
- `logic/norms.ts` — norms N1, N2, N3 and N4b, and the norm-group lookups (L8, L10).
- `logic/score.ts` — `scoreLibidoBlueprint`: answers in, the result to store out (S1 to S17, R1 to R11).
- `server/store.ts` — the two tables: `libido_blueprint_text` (the licensed wording) and
  `libido_blueprint_response` (one finished survey: answers, result, spec and consent versions).
- `ui/LibidoBlueprintSurvey.tsx` — the screens. The questions wear the main survey's design, built from
  its own parts in `features/survey/ui` (card, answer buttons, ring scale, progress, Previous / Next,
  Auto-advance), as the team agreed on 4 Dec 2026. `ui/Results.tsx` is a first results view.
- `app/api/libido-blueprint/route.ts` — the submit: off unless `LIBIDO_BLUEPRINT_ENABLED=true`, scores on the server.
- `scripts/libido-blueprint/load-licensed-text.ts` — fills `libido_blueprint_text` from a local JSON copy of
  Sanjin's sheet, so the wording never enters the repo.
- `tests/` — the spec's Checks sheet (Mia) to three decimals, the show/skip rules, band edges and the
  rarity table against its rounding rule; `survey-ui.test.tsx` walks the screens.

**Rules:**

- The SESII-W/M and SDI-2 are licensed and their wording is confidential. This repo is public, so their
  questions, answer labels and instructions never go in it: only ids, order, answer values and reversals.
- Report texts and report logic are specified separately and are not built here yet.
- Before production: load the wording into its table there, and add the survey to `docs/compliance/ROPA.md`
  and the DPIA (special-category data, explicit consent).
