---
name: building-pages-for-search
description: "Use when adding a page to loveiq.org or changing what a page says, when briefing or designing a new page (a landing page, a guide, a thank-you page after a form), or when a change touches page metadata, the sitemap, robots.txt or llms.txt."
---

# Building pages for search

Search engines and AI answers decide what a page is about from a few things: its title,
description, main heading, address, the links that lead to it, and the date it last changed.
Every LoveIQ page gets them right the first time (GEO/SEO phase 1, December 2026). The site's
tests check most of them, and the crawler test blocks a release.

## 1. The page brief

Answer these before the page is designed or built. In a design, write them beside the page.

| Question          | Rule                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Public or private | Private: one person's page, a step in a flow (the survey, checkout, a thank-you after a form) or a staff page. Else public. |
| Search term       | The words people type to find it, for example "attachment styles quiz".                                                     |
| Title             | 50 to 60 characters, with the search term.                                                                                  |
| Description       | 140 to 160 characters, with the search term.                                                                                |
| Main heading      | One, in plain words, saying what the page is.                                                                               |
| Linked from       | An existing public page: the footer, the menu or a related page.                                                            |
| Prices and "free" | Only what the live offer says, read from the code, never typed in.                                                          |

A private page needs only its title. Count characters, never estimate them.

## 2. Build it in the repo

**A public page:**

1. `export const metadata = pageMetadata({ path: "/your-page", title, description })` from
   `shared/seo/page-metadata.ts`. It sets the canonical and the link previews. Never write those
   by hand or copy them from `app/layout.tsx`.
2. One `h1`. A crawler drops tags without adding a space, so `your<br/>desire` reads as
   `yourdesire`: keep a space before every `<br/>` between two words.
3. Add it to `app/sitemap.ts` beside its neighbours (a content page goes with the main pages),
   with `lastModified` set to today in UTC (`date -u +%F`): the sitemap test fails a later day,
   and Berlin's date runs ahead of UTC's after midnight.
4. **Link to it from an existing public page**, the one the brief names. If the brief names none,
   add it to `exploreLinks` in `features/landing/ui/white/WFooterSection.tsx` and say so in the
   PR, so the designer can move it. A sitemap entry is not a link, and a link from its own
   thank-you page doesn't count.
5. Structured data only for what the page shows: no FAQ markup without a visible FAQ, no price
   without a visible price. None is fine. Reuse the builders in `shared/seo/structured-data.ts`
   and serialise with `jsonLdString`, as `app/glossary/page.tsx` does.
6. Prices and "free" come from the code, never typed in: reuse `SURVEY_FREE_LINE` from
   `features/landing/logic/freeClaims.ts` in the title and description as much as on the page, or
   leave the claim out. Name no entry price ("from €1.99"): readers have chosen what they pay for
   their first result since 9 Dec 2026, and `SURVEY_FREE_LINE` changes with the offer.
7. It reads without JavaScript: text in the server HTML, and the survey button is a link to
   `/survey` whose click calls `trackStartSurvey` with a location of its own
   (`features/analytics/client.ts`), so the funnel can tell the page's starts apart. For
   animation, follow `.claude/skills/animating-loveiq-pages/SKILL.md`.
8. A page the footer or menu links to is a main page: add it to the list in
   `__tests__/app/seo-descriptions.test.ts` and to the core pages in `app/llms.txt/route.ts`.

**A private page:**

- Spread `...PRIVATE_PAGE_METADATA` from `shared/seo/private-page.ts` into metadata with its own
  title, leave it out of `app/sitemap.ts`, and add its route to the private routes in
  `__tests__/app/seo-indexability.test.ts`.
- **Leave `app/robots.ts` alone.** The noindex is what keeps the page out of search. The shared
  disallow list is for whole private sections such as `/report`: a path added there must also go
  into llms.txt's "Not for crawling", or its test fails. Google and Bing are never blocked from
  a private page, so they can read its noindex.

**A change to what a page says or links to** moves its `lastModified` in `app/sitemap.ts` to
today (a glossary term: its `updated` field). A change to code alone doesn't, and neither does
one to the parts every page shares (header, footer, cookie banner): a new footer link moves no
page's date. IndexNow runs after every production deploy: never send it by hand.

## 3. Before the PR

The page is ready for its PR when both hold:

1. The whole set passes, not only the tests beside your change:

   ```bash
   npx vitest run __tests__/app/seo-indexability.test.ts __tests__/app/private-pages.test.ts __tests__/app/sitemap.test.ts __tests__/app/seo-descriptions.test.ts __tests__/app/robots.test.ts shared/seo features/landing/tests/llms-txt.test.ts __tests__/e2e
   ```

2. The `seo-reviewer` agent reports **Clean** on the branch (tell it the branch the PR goes
   into). Fix what it finds, then run it again.

The crawler test (`e2e/crawler-tags.spec.ts`) runs on a build in CI and blocks the release. It
fails a page in the sitemap that no other page links to, and a page whose main heading is
missing, doubled or glued at a line break or block. It reads HTML, not CSS: words parted only by
spaced spans are yours and the agent's to catch.

## Common mistakes

| Mistake                                                  | Fix                                             |
| -------------------------------------------------------- | ----------------------------------------------- |
| The page is in the sitemap, but nothing links to it      | Link it from an existing public page (step 4)   |
| A private page added to `app/robots.ts`                  | Take it out: the noindex is enough              |
| Only the tests next to the change were run               | Run the whole set above                         |
| A price or "free" typed into the copy or the description | Read it from `freeClaims.ts`, or leave it out   |
| A page's text changed, its sitemap date didn't           | Move `lastModified` to today                    |
| A failing page added to the crawler test's exceptions    | Fix the page: new pages never go on those lists |
