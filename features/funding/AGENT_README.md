# features/funding

**Purpose:** the Funding Radar. Every grant, tax credit, prize, programme, AI or cloud credit and
software perk that fits, or could fit, Applied Psychometrics, in one list that updates itself:
the Google Sheet "LoveIQ Funding Radar" and Ajna's Notion Funding Tracker. Ajna applies by hand;
the radar finds, checks, reminds. Built for Ajna on Eman's promise, 28 Nov 2026. Since 2 Dec 2026
the AI, cloud and software credits and perks are Eman's own desk (below).

## How it runs

1. **Nightly scout**, 03:41 UTC in GitHub Actions (`brain-daily.yml` job `brain-funding`, started
   by the AWS host's cron in `features/cron/server/github-jobs.ts`; route
   `app/api/cron/brain-funding/route.ts`; `server/scout.ts`). On Sonnet, never Opus.
   - **Leads without a model** (`server/collect.ts`): the EU Funding & Tenders portal's open and
     forthcoming calls (cascade "open calls" too), Germany's Förderdatenbank (often behind a
     captcha: logged as `fdb_bot_check`), the tracked programme pages (dates, amounts and status
     words fingerprinted in `funding_watch`, so a changed page is re-checked that night), every
     **funder source** in `funding_source` (RSS/Atom feeds and listing pages, whose links are
     compared night to night, `logic/sources.ts`; a list a script draws from a JSON block, like
     IBB's programme list, is read from that data with `embeddedLinks`, no browser needed; a
     funder's sitemap kept as a feed yields its call pages changed in the last 30 days,
     `sitemapLinks`; Google News search feeds in German, English and Portuguese are read last,
     five leads a night each), and **funder newsletters that reach hr@**
     (bulk mail whose sender name is a funder's, read from Jarvis's index; applications never
     match, so no applicant reaches the scout).
   - **The context step**, weekly or after three new decisions by Ajna: Jarvis's read tools over
     MCP and no web at all. It writes what we do and plan at grant-application level, our lines
     of business (the grid's rows), the tools we pay for (from cost-watch) and lessons from
     Ajna's decisions (her Ruled out notes stay inside this step; only the lessons go on).
   - **First drafts** (`logic/draft.ts`, `runDrafts` in `server/scout.ts`; 25 Dec 2026): for each
     grant a person set to "Drafting" that has none, at most two a night, nearest deadline first
     (the funder's or ours). One pass reads our records through Jarvis, with no web and no word
     from a funder, and names facts with their record. Our code reads each record again and drops
     a fact whose numbers aren't in it, one with a contact, and one that names a colleague. A
     second pass, with no tool at all, gets those facts and the call's own pages (`readPage`; PDFs
     are not read) and answers the funder's questions. Our code builds the page: the source and
     day behind each fact, `[?]` for a number its source doesn't hold, the funder's length limit
     when the call states it, then what a person decides, the papers and the deadline. The draft
     waits in `funding_opportunity.draft`; the hourly sync puts it on the grant's page, below what
     is there, and stamps `draft_published_at`: never written again, a person's from then on. A
     failed draft turns the night red and is tried again the next one. Tech credits get none:
     they have no Notion page.
   - **The coverage grid** (`funding_cell`): every line of business in every place (EU, Germany,
     Berlin, Austria, Portugal, Bosnia and Herzegovina, the Western Balkans, international), plus
     credits for every tool we pay for. Six passes a night search the twelve cells searched
     longest ago, in each place's languages, for every kind of support, including funding for
     people (a founder or team member applying personally). Every cell comes round within two
     weeks.
   - The **check** pass first: the night's new leads, Ajna's additions, deadlines within 30 days,
     "opens soon", changed pages, three weeks unchecked, and the programmes we must never lose
     sight of (`isCanary`: hers, or fit 8+ we can apply to) once a month.
   - Passes may name official pages worth re-reading nightly; they join `funding_source`.
   - Findings go through `logic/types.ts` (lenient parse; "unknown" words are no fact) and
     `logic/merge.ts`: facts update, a missing fact never erases a known one, a vaguer name never
     replaces a specific one, real changes (deadline, status, amount, eligibility, link) are
     logged. Same programme = same id, or the same page under a similar name, or the same name.
     Fit 0 = "nothing for us": kept, hidden, never re-proposed.
   - **The relevance review** (`logic/review.ts`): the 60 rows reviewed longest ago are
     re-judged against the company facts each night, no tools at all, so the whole list is
     re-judged every ten days or so and a change in the facts reaches every row. Each gets one of
     four answers (`WHO_CAN_APPLY`, which the research passes use too): the company, the founders
     (their holding or a new company), a team member personally, or nobody.
   - **Funders' replies** (`logic/outcomes.ts`, Eman 29 Nov 2026): the last four days of the
     team's mail in Jarvis (not newsletters, not the radar's own emails), where the funder is
     among the people or the subject names a programme Ajna works on, read by a pass with no
     tools. Received → Submitted (fills Applied on), approved → Won, rejected → Rejected, asks
     for more → logged only. A status only moves forward, only on a sentence really in the email
     (checked in code), with the email as the reason in the log; her next email has a "From the
     funders" section (`status_alerted_at`). Big-tech senders (Google, Microsoft...) count only
     when the subject names the programme.
   - **Mondays**: a Jarvis notice with the week's coverage (grid searched in 14 days, sources
     answering or failing, what was found and how, the last audit's miss rate, canaries gone
     quiet).
2. **Monthly recall audit**, the 1st at 04:41 UTC (job `brain-funding-audit`): nine broad areas
   (incl. what funded companies like ours, partner searches, foundation databases, ad credits)
   searched from scratch WITHOUT the radar's list, then compared with it. Misses become rows
   (announced to Ajna as new) and their funders' pages become sources. The miss rate is the
   number that says how much the radar misses.
3. **Hourly sync**, `:17` on the AWS host (`app/api/cron/funding-sync/route.ts`, `server/sync.ts`):
   reads Ajna's columns from the Sheet and Notion (`logic/human.ts`: an edit is a value that
   differs from what was last published; both edited differently, the Sheet wins and it is
   logged), imports what she added by hand (a Sheet row without an ID, a Notion page the radar
   does not know), rewrites the Sheet (`logic/sheet.ts`, one RAW write, her extra columns kept by
   ID), then Notion (`logic/notion-map.ts`, only changed properties; a waiting first draft goes on
   its page once), then the emails and the Jarvis notice.
4. **Check by hand** (Eman, 29 Nov 2026): every page the radar cannot read itself goes on the
   Sheet's "Check by hand" tab, rebuilt hourly (`logic/manual.ts`): funder sources stopped by a
   captcha, a block on robots, a list drawn by JavaScript, or a site that is down
   (`classifyBlock` in `logic/sources.ts`), and programme pages it can no longer read (a captcha
   is recorded as status 499). Each says why and what to look for; the person's own columns
   (Checked on, Notes) are kept by address in `funding_manual`. The Monday email reminds Ajna of
   pages nobody checked that week, and the Monday Jarvis report counts them. Sources an agent or
   the audit added that show no call links are switched off instead of listed.
5. **Ruled out** (Eman, 29 Nov 2026: "remove stuff we cannot apply to"): `isRuledOut` in
   `logic/types.ts`: Ajna's own "Ruled out", or, on a row she has not touched, not eligible, fit
   0, or another company we would have to found for almost nothing (fit 1). Such rows leave the
   Radar tab for a read-only "Ruled out" tab with the reason, get no Notion page, and a page the
   radar made that no person has edited goes to Notion's trash (30 days). Rows stay in the table,
   so nobody researches them again.
6. **What the list adds up to** (`logic/insights.ts`, hourly Sheet tabs): "Best value" ranks
   what is open and not done by a rough worth per effort (the funder's maximum × the chance for
   that kind of support and our eligibility × fit ÷ effort); "What unlocks most" groups the
   radar's "Fits once" text into steps (a university partner, a company in Bosnia, staff on
   payroll...) with the programmes and money each would open (equity rounds never count). The
   Monday report adds the results (applied, won, rejected, win rate; Ajna's "Rejected" status)
   and the biggest unlock.
7. **Calendar feed**: `/api/funding/calendar?key=FUNDING_CALENDAR_KEY` (`logic/calendar.ts`), each
   deadline worth a reminder and each of Ajna's target dates, for Google Calendar's "From URL".

## Eman's desk: credits and perks (2 Dec 2026)

Eman took over the AI, cloud and software credits and perks ("claude api credits, credits
promotions free for startups, nvidia and so on"): rows whose category is `cloud_ai_credits` or
`software_perks`, plus tech companies' own startup programmes such as NVIDIA Inception or Microsoft for
Startups (`isTech` in `logic/types.ts`; grants stay Ajna's), live in his own Sheet, "LoveIQ Tech Credits"
(`FUNDING_TECH_SHEET_ID`, owned by ec@), with his emails (`FUNDING_TECH_ALERT_TO`, "Hi Eman",
subject "Tech credits: ..."). `syncTechDesk` in `server/sync.ts` runs after Ajna's part of the hourly
sync with the same rules, without Notion: his edits and the rows he types in (category
`cloud_ai_credits`, `discovered_via` "eman (sheet)") come in, then his Radar, Check by hand (his
programme pages only), Best value and Ruled out tabs are rewritten, then his emails (marker
`counts.tech_daily_email`). The nightly scout, review and funders' replies are unchanged and cover
both desks.

While `FUNDING_TECH_SHEET_ID` is set, those rows leave Ajna's surfaces: not on her Sheet's tabs, not
in her emails, no new Notion page, and a page in her tracker that only the radar ever wrote goes to
Notion's trash (30 days); one a person worked on is left as it was, no longer updated or read.
Unset, nothing moves: everything stays hers, as before. Each desk reads only the rows it holds
now, so an old line left in the other Sheet never undoes an edit; and a row a person typed in or
works on keeps its desk when a later check changes its category (`logic/merge.ts`). His calendar feed is
`/api/funding/calendar?key=...&desk=tech`; hers no longer carries his rows.

## Ajna's columns are hers

Status, Owner, Notes, Our deadline (her target date) and Applied on: only she edits them, in either
surface. The radar never writes her factual Notion columns (Amount, Funding rate, Source, Level,
Type, Effort) except where they are empty, and never her title, Score, Eligibility, Start-date rule
or Last verified. It writes its own columns (`RADAR_PROPS`). A page she deletes is not recreated.
Notion pages are made only for items worth her attention (`wantsPage`: shown, could fit, not
closed); the rest stay in the Sheet, greyed at the bottom.

## Emails (Eman, 28 Nov 2026)

To `FUNDING_ALERT_TO` (unset = none), through Amazon SES, `logic/emails.ts`:

- daily, between 08:00 and 20:00 Berlin, only on days with something to say: what is new (fit 3
  or more) and deadlines entering 14, 7 or 3 days;
- a last call when 24 hours are left, any hour;
- in the daily email too: her own target dates ("Our deadline") within three days, once per date,
  and items waiting on a gate (Gate pending) for 14 days with nothing changed, at most every 14
  days.

Nothing for an item she is done with (Submitted, Won, Later 2027, Ruled out), one we cannot apply
to, a closed one, or a long shot (only another entity could apply, or fit 2 or less) unless her
status says she is working on it. A moved deadline starts its reminders again.

## Tables

`supabase/migrations/20261128220000_funding_radar.sql`, `20261129010000_funding_radar_coverage.sql`,
`20261129080000_funding_manual.sql`, `20261129120000_funding_review.sql`,
`20261129130000_funding_status_alerts.sql` and `20261225014500_funding_draft.sql`:
`funding_opportunity` (one row per programme), `funding_watch` (pages re-read, leads set aside,
newsletters read), `funding_run` (one row per scout, sync or audit, with counts; the latest
context write-up lives in a scout run's `counts.writeup`), `funding_cell` (the coverage grid),
`funding_source` (feeds, listing pages, newsletters, with the links already seen),
`funding_manual` (the person's columns on the "Check by hand" tab). `funding_opportunity.reviewed_at`
orders the relevance review. Service role only.

## By hand

`scripts/funding-admin.ts`: `notion-schema`, `sheet-create`, `sheet-setup`, `sheet-share`,
`tech-sheet-create`, `tech-sheet-setup`, `seed`,
`sources`, `check-sources`, `review [--all]`, `draft-preview` (prints the drafts the next night
would write, saves nothing), `link-report`, `link`, `sync`, `preview`. The Sheet is owned by ec@ (domain-wide delegation,
`FUNDING_SHEET_OWNER`).

**Belongs:** the radar's logic, its server code and tests. **Does not belong:** anything that
applies on our behalf; Ajna applies.
