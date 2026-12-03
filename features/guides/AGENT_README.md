# features/guides

<!-- cspell:ignore actioned -->

**Purpose:** LoveIQ's paid guides. Today one: the body confidence guide at `/mira/guide`, built 2 Dec 2026 from Mark's board "MVP v2 · Body confidence guide (comments actioned)" (Claude Design canvas `LWRXbzr1fyaNCoHEPwkgBB`: `MVP-v2.dc.html` at 1280px, `MVP-v2-mobile*.dc.html` at 390px, the lead survey steps and the two "Acceptance criteria" boards).

**Entry:** `app/mira/guide/page.tsx` → `server/access.ts` `canReadGuide()` → `ui/GuideLocked.tsx`, or `ui/GuidePage.tsx` with `server/content.ts` `GUIDE_CONTENT`.

**Cells:**

- `content/`: the guide's copy, word for word from the board (`body-confidence.ts` prose, `body-confidence-lists.ts` lists). Paid copy: **no browser code may import it, directly or through another module** (`__tests__/security/premium-content-bundle.test.ts`, `__tests__/security/guide-content-graph.test.ts`). It reaches the page only as props from the server page, so a locked reader's HTML holds none of it (`tests/guide-page.test.tsx`). No comment or CSS may quote it either: production serves source maps and the repo is public.
- `outline.ts`: what may be shown outside the guide (each practice's number, name, time, moment and stage; the menu's sections). Mira's search, picks, check pages and links use it; `tests/guide-outline.test.ts` keeps it equal to the copy.
- `server/`: `access.ts` (switches), `content.ts` (the copy as one prop bag), `events.ts` (each event's detail checked).
- `events.ts`: the KPI events, sent by `ui/track.ts` to `/api/mira/event` and logged in `mira_event` as `guide_<name>`. A detail is an id or a number, never words; a message typed in Mira's card is counted bare (`mira_message`), and a chip by its place among the board's six or by its kind (`mira_chip`: `1`..`6`, `followup`, `intake`).
- `ui/`: one component per board section; client components only where the board is interactive. Tailwind classes carry the board's exact values (`ap-*` tokens where a color equals one); `ui/guide.css` holds the rest under `.bcg`, every rule inside `:where()` so utilities win. The board has no CSS reset: sized boxes with padding or a border are content-box there, so they are here. A strip that swipes sideways is a tab stop while it scrolls (`ScrollStrip`, `useScrollTabStop`), so a keyboard reaches what a finger does.

**Switches** (`system_flags`, no seed rows, so both read off):

- `guide_paywall`: on locks the guide (the €3.99 checkout is the next piece). Fails open.
- `guide_specialists`: shows "Find a qualified specialist" in production; local, preview and staging builds always show it. Off until Eman agrees how leads are kept (Mark set the promise to 3 days on 3 Dec). The form stores and sends nothing.

**Mira depends on it:** `features/mira/content/guide.ts` makes Mira's practices (her prompt's steps) from this copy, server-side only. Her replies link to `#practice-1` … `#practice-7`; `ui/PracticeCarousel.tsx` opens the practice a hash names.

**It depends on Mira:** the Mira card (`ui/MiraChat.tsx`) is the real Mira (Mark, 3 Dec: "Mira should be built into the Guide, as shown on the design"; Fatih chose the real one over the board's script). Each message goes to her chat route (`/api/mira/chat`, streamed, `features/mira/ui/api.ts` `streamChat`) under her rules: her consent step (`features/mira/ui/ConsentStep.tsx`, the one /mira shows, kept in this browser as `mira.consent.v1`, so one agreement covers both) shows in the card when a first message is tried and that message waits for both ticks; the sign-up card after `ANON_FREE_CHATS` (never right under her crisis answer); the support lines with her crisis answer (`SupportPanel`, the route's `crisisLines`, else the visitor's country from `headerCountry`); the under-18 stop (`app/mira/guide/page.tsx` reads `getMiraAccount` and `isMinor` as `/mira` does). Before the consent step a crisis message (`features/mira/content/crisis-words.ts`) is answered in the browser with her fixed words and the lines, and sent nowhere. Without an account the card's chat is this browser's chat with Mira, kept as /mira keeps it (`mira.chat.v1` through `local`, and the route's `anonChat`): /mira shows it with its "Delete this chat", sign-up carries it into the account, and the card carries on with it after a reload. An account's chats are kept in the account. When the step goes with its second tick, focus moves to the box from the keyboard, else to the conversation. In the card: her invitation and its two buttons, her intake answers (`IntakeAnswers`, sending `answering`), her suggestions (accounts), her sources, and her practice addresses as links to `#practice-N` on the page. Not in it: edit, rewrite, ratings, voice, goals, the free-chats countdown, the coaching style, Stop.

**Tests:** `tests/` (vitest, jsdom), the two security tests above, `features/mira/tests/mira-guide.test.tsx` for Mira's side, and `e2e/a11y.spec.ts` (axe on every browser; the board's five colors below AA are listed there until Mark rules on them).

**Belongs:** guide pages, their copy, switches and events.

**Does NOT belong:** Mira's chat or coaches (`features/mira`), payments (`features/checkout`).
