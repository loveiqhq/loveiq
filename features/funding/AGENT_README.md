# features/funding

**Purpose:** the Funding Radar. Every grant, tax credit, prize, programme, AI or cloud credit and
software perk that fits, or could fit, Applied Psychometrics, in one list that updates itself:
the Google Sheet "LoveIQ Funding Radar" and Ajna's Notion Funding Tracker. Ajna applies by hand;
the radar finds, checks, reminds. Built for Ajna on Eman's promise, 28 Nov 2026.

## How it runs

1. **Nightly scout**, 03:41 UTC in GitHub Actions (`brain-daily.yml` job `brain-funding`, started
   by Vercel's clock in `features/cron/server/github-jobs.ts`; route
   `app/api/cron/brain-funding/route.ts`; `server/scout.ts`). On Sonnet, never Opus.
   - Collects leads without a model (`server/collect.ts`): the EU Funding & Tenders portal's open
     and forthcoming calls, Germany's Förderdatenbank (often behind a captcha: logged as
     `fdb_bot_check`), and the tracked programme pages, whose dates, amounts and status words are
     fingerprinted (`funding_watch`) so a changed page is re-checked that night.
   - Once a week, the **plans step**: Jarvis's read tools over MCP and no web at all, so a hostile
     page can never reach company records. It writes up what we are building (Patient Hub, Mira,
     new assessments...) at grant-application level, with funding themes those plans unlock.
   - Three research passes (`claude -p`, WebSearch and WebFetch only): **check** (new leads, and
     known items due a re-check: Ajna's additions, deadlines within 30 days, "opens soon",
     changed pages, three weeks unchecked), **discover** (one area per weekday, `ROTATION`), and
     **plans** (one plans theme per night). Prompts and parsing: `logic/scout.ts`.
   - Findings go through `logic/types.ts` (lenient parse) and `logic/merge.ts`: facts update, a
     missing fact never erases a known one, a vaguer name never replaces a specific one, tracked
     changes (deadline, status, value, eligibility, link) are logged. Same programme = same id,
     or the same page under a similar name (`similarNames`: one brochure lists many programmes),
     or the same name. Fit 0 = "nothing for us": kept, hidden, never re-proposed.
2. **Hourly sync**, `:17` on Vercel (`app/api/cron/funding-sync/route.ts`, `server/sync.ts`):
   reads Ajna's columns from the Sheet and Notion (`logic/human.ts`: an edit is a value that
   differs from what was last published; both edited differently, the Sheet wins and it is
   logged), imports what she added by hand (a Sheet row without an ID, a Notion page the radar
   does not know), rewrites the Sheet (`logic/sheet.ts`, one RAW write, her extra columns kept by
   ID), then Notion (`logic/notion-map.ts`, only changed properties), then the emails and the
   Jarvis notice.

## Ajna's columns are hers

Status, Owner, Notes, Our deadline (her target date) and Applied on: only she edits them, in either
surface. The radar never writes her factual Notion columns (Amount, Funding rate, Source, Level,
Type, Effort) except where they are empty, and never her title, Score, Eligibility, Start-date rule
or Last verified. It writes its own columns (`RADAR_PROPS`). A page she deletes is not recreated.
Notion pages are made only for items worth her attention (`wantsPage`: shown, could fit, not
closed); the rest stay in the Sheet, greyed at the bottom.

## Emails (Eman, 28 Nov 2026)

To `FUNDING_ALERT_TO` (unset = none), through Resend, `logic/emails.ts`:

- daily, between 08:00 and 20:00 Berlin, only on days with something to say: what is new (fit 3
  or more) and deadlines entering 14, 7 or 3 days;
- a last call when 24 hours are left, any hour.

Nothing for an item she is done with (Submitted, Won, Later 2027, Ruled out), one we cannot apply
to, a closed one, or a long shot (only another entity could apply, or fit 2 or less) unless her
status says she is working on it. A moved deadline starts its reminders again.

## Tables

`supabase/migrations/20261128220000_funding_radar.sql`: `funding_opportunity` (one row per
programme), `funding_watch` (pages re-read, leads set aside), `funding_run` (one row per scout or
sync, with counts; the latest plans write-up lives in a scout run's `counts.plans`). Service role
only.

## By hand

`scripts/funding-admin.ts`: `notion-schema`, `sheet-create`, `sheet-setup`, `sheet-share`, `seed`,
`link-report`, `link`, `sync`, `preview`. The Sheet is owned by ec@ (domain-wide delegation,
`FUNDING_SHEET_OWNER`).

**Belongs:** the radar's logic, its server code and tests. **Does not belong:** anything that
applies on our behalf; Ajna applies.
