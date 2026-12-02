# features/guides

<!-- cspell:ignore actioned -->

**Purpose:** LoveIQ's paid guides. Today one: the body confidence guide at `/mira/guide`, built 2 Dec 2026 from Mark's board "MVP v2 · Body confidence guide (comments actioned)" (Claude Design canvas `LWRXbzr1fyaNCoHEPwkgBB`: `MVP-v2.dc.html` at 1280px, `MVP-v2-mobile*.dc.html` at 390px, the lead survey steps and the two "Acceptance criteria" boards).

**Entry:** `app/mira/guide/page.tsx` → `server/access.ts` `canReadGuide()` → `ui/GuideLocked.tsx`, or `ui/GuidePage.tsx` with `server/content.ts` `GUIDE_CONTENT`.

**Cells:**

- `content/`: the guide's copy, word for word from the board (`body-confidence.ts` prose, `body-confidence-lists.ts` lists). Paid copy: **no browser code may import it, directly or through another module** (`__tests__/security/premium-content-bundle.test.ts`, `__tests__/security/guide-content-graph.test.ts`). It reaches the page only as props from the server page, so a locked reader's HTML holds none of it (`tests/guide-page.test.tsx`). No comment or CSS may quote it either: production serves source maps and the repo is public.
- `outline.ts`: what may be shown outside the guide (each practice's number, name, time, moment and stage; the menu's sections). Mira's search, picks, check pages and links use it; `tests/guide-outline.test.ts` keeps it equal to the copy.
- `server/`: `access.ts` (switches), `content.ts` (the copy as one prop bag), `events.ts` (each event's detail checked).
- `events.ts`: the KPI events, sent by `ui/track.ts` to `/api/mira/event` and logged in `mira_event` as `guide_<name>`. A detail is an id or a number, never words; a message typed in Mira's preview is counted bare, as the reply it got would say what it was about.
- `ui/`: one component per board section; client components only where the board is interactive. Tailwind classes carry the board's exact values (`ap-*` tokens where a color equals one); `ui/guide.css` holds the rest under `.bcg`, every rule inside `:where()` so utilities win. The board has no CSS reset: sized boxes with padding or a border are content-box there, so they are here. A strip that swipes sideways is a tab stop while it scrolls (`ScrollStrip`, `useScrollTabStop`), so a keyboard reaches what a finger does.

**Switches** (`system_flags`, no seed rows, so both read off):

- `guide_paywall`: on locks the guide (the €3.99 checkout is the next piece). Fails open.
- `guide_specialists`: shows "Find a qualified specialist" in production; local, preview and staging builds always show it. Off until Eman agrees how leads are kept and Mark fills in "[X days]". The form stores and sends nothing.

**Mira depends on it:** `features/mira/content/guide.ts` makes Mira's practices (her prompt's steps) from this copy, server-side only. Her replies link to `#practice-1` … `#practice-7`; `ui/PracticeCarousel.tsx` opens the practice a hash names.

**It depends on Mira:** the preview of Mira (`ui/MiraChat.tsx`) keeps her first safety rule. A message with her crisis words (`features/mira/content/crisis-words.ts`) gets her fixed answer (`mira-config.json` `crisisMessage`) and her support lines (`features/mira/ui/SupportPanel.tsx`), the visitor's country first (`features/mira/server/crisis.ts` `headerCountry`), and the script stops.

**Tests:** `tests/` (vitest, jsdom), the two security tests above, `features/mira/tests/mira-guide.test.tsx` for Mira's side, and `e2e/a11y.spec.ts` (axe on every browser; the board's five colors below AA are listed there until Mark rules on them).

**Belongs:** guide pages, their copy, switches and events.

**Does NOT belong:** Mira's chat or coaches (`features/mira`), payments (`features/checkout`).
