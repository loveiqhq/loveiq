# features/glossary

**Purpose:** `/glossary` index + `/glossary/[slug]` term pages.

**Entry:**

- `ui/GlossaryPage.tsx` — index listing (full-white). Renders from props: `app/glossary/page.tsx` passes the slim, sorted list from `logic/index-entries.ts`, so every term link is in the server HTML (crawlers run no JS). Never import the term data into a client component (a guard in `__tests__/app/glossary-integrity.test.ts` checks). The "View details" hover hint is CSS (`ui/glossary-index.css`).
- `ui/GlossaryTermPage.tsx` — individual term page (full-white).
- Shared chrome: white nav `@features/landing/ui/white/WNavSection` + `WFooterSection` (the glossary is full-white, matching the rest of the site — no glossary-specific nav).

**Data:** `data/glossary-data.ts` (~690KB, tracked), edited directly. The CSV source was never committed and `scripts/update-glossary.js` is retired. `__tests__/app/glossary-integrity.test.ts` checks slugs, related-term links, hard-coded term URLs and `updated` days. It also checks the words: each "Reality" line answers its own myth (no pasted definition, no myth repeated back, no template phrase, no six-word run shared by three pages, no line cut off), no myth is on more than two pages, myths and examples start with a capital letter and end without a full stop, notes and examples speak to readers (no reports, assessments, users or the sheet's filler sentences), quotes in myths, answers and examples are curly, and no text on a term's page uses a long dash. When you edit a term, set its `updated` field to that day (YYYY-MM-DD): the sitemap shows it as the page's date, and the next production deploy tells IndexNow. A term that names a study lists it in `sources`, which its page shows under Sources: the same test fails when a text names a year that no listed source has. Check each claim against the study's abstract before you write it.

**Belongs:** term rendering, glossary navigation.

**Does NOT belong:** other static content pages.
