# features/newsletter/

The LoveIQ newsletter's first six emails (Mark's "Newsletter Issues" page, ready for development on
4 Dec 2026), the email preferences page behind their footer links, and the click counts
AP-Analytics reads. Every email has its own switch, and all are off until Mark approves the trials:
with every switch off, a run enrols nobody and sends nothing.

| Step | Email                       | Stage         | Switch       | When                                         | Goal                |
| ---- | --------------------------- | ------------- | ------------ | -------------------------------------------- | ------------------- |
| 1    | Welcome                     | `nl_loveiq_1` | `email_nl_1` | At once, within 3 days of enrolling          | none                |
| 2    | What 2,000+ people told us  | `nl_loveiq_2` | `email_nl_2` | Tuesday, 10:00 or 20:00 in the reader's zone | open the report     |
| 3    | Two pedals of desire        | `nl_loveiq_3` | `email_nl_3` | The Tuesday after                            | buy the full report |
| 4    | Body Confidence Guide       | `nl_loveiq_4` | `email_nl_4` | The Tuesday after                            | none                |
| 5    | Reading and listening picks | `nl_loveiq_5` | `email_nl_5` | The Tuesday after                            | open the report     |
| 6    | State of Desire             | `nl_loveiq_6` | `email_nl_6` | The Tuesday after                            | none                |

The stage is the email's `stage` tag, its `email_journey_send` key, its links'
`utm_campaign` and its unsubscribe campaign.

## Pieces

- `logic/catalog.ts`: the six emails (stage, switch, AP-Analytics name, goal), the sender
  ("Marcus"), the backlog's batch sizes and `STATE_OF_DESIRE_URL`. Email 4 links to the guide's
  landing page (`GUIDE_LANDING_PATH`, features/guide-purchase/logic/journey.ts), which opens the
  guide itself while the guide's paywall is off.
- `logic/schedule.ts`: when an email is due (`nextSend`). The welcome at once; each later email on
  the first Tuesday at least two local days after the last, at the reader's hour.
- `logic/time-zone.ts`: the reader's zone, from the country and postcode answers (15001, 15002).
- `logic/links.ts`: the UTM tags on every link, `utm_content=main` on the main button, and how the
  webhook reads a click back (main, other or admin).
- `emails/kit.ts`: the blocks from Mark's component library, email-safe like the email journeys'.
- `emails/series.ts`: the six emails, one function each, returning `{ subject, html, text }`.
- `server/run.ts`: the job behind `/api/cron/newsletter` (every 15 minutes): enrol, then send.
- `server/preferences.ts`, `ui/EmailPreferences.tsx`: the `/email-preferences` page and
  `POST /api/email-preferences`. The footer links land on `GET /api/email-preferences/open`,
  which keeps the signed token in the httpOnly `nl_prefs` cookie: the token names the reader's
  address, and the page's address is what Clarity and GA4 record.
- `supabase/migrations/20261204150000_newsletter.sql`: `newsletter_subscriber`,
  `newsletter_preference_event`, the switches (all off), `ap_emails` (with `clicked_main_at` and
  `clicked_other_at`) and `ap_newsletter`.

## Rules

- **One person, one row.** A person (`app_user`) is enrolled once, from their newest survey that
  said yes to 16015. Never a suppressed address or a frozen account (GDPR Art. 18).
- **Enrolling sends the welcome**, so new readers are enrolled only while `email_nl_1` is on.
- **The series never skips an email.** An email that's switched off, or has nowhere to send the
  reader yet (no live report link, or email 6 before `STATE_OF_DESIRE_URL` names a page), holds the
  reader at it. A welcome that missed its 3 days is given up, never sent late.
- **Claim before the send** (`email_journey_send`, as the email journeys do): a lost email beats a
  double one. A send refused for good (a bad address) moves the reader on; a rate limit (429)
  is tried again on the next run.
- **Nothing goes to** a reader who unsubscribed or paused, an address on the suppression list (a
  one-click unsubscribe, a bounce, a complaint), a frozen account, or a reader who dropped the
  Sexuality topic.
- **The archetype is named only to a reader who already sees it** (no €1.99 gate, or past it).
  Everyone else reads "your archetype": the €1.99 step sells the name.
- **Email 3's price line** is the money-back guarantee, with the €10 credit for an A3 reader who
  opened their Core Archetype, and nothing for a reader who owns the chapters. It names no price:
  the price depends on the reader's arm and device.
- **The timing test:** half the readers get emails 2 to 6 at 10:00, half at 20:00, in their own
  zone. Each send carries its arm as the `arm` tag (`am` or `pm`), kept as the email's
  `variant`.
- **Every link is tagged** `utm_source=email`, `utm_medium=newsletter`, `utm_campaign=<stage>`
  and `utm_content=<link>`. The email webhooks keep a newsletter click as `clicked` plus
  `clicked_main` or `clicked_other`. A click on the preferences page, the unsubscribe link or
  the email address is someone leaving, not reading: it keeps nothing and sends no return ping.
- **The preferences page** opens only from a newsletter email's signed footer link.
  "Unsubscribe from everything" writes the suppression list, so no LoveIQ email reaches them
  again. "Resubscribe" undoes only the reader's own newsletter unsubscribe from the last 24 hours:
  never a bounce, a complaint or an unsubscribe from another email. Every change is kept in
  `newsletter_preference_event`, with no free text and no address; the reader's note stays on
  their row, masked in the team's copy.

## The switches

| Switch                       | What it turns on                                                  |
| ---------------------------- | ----------------------------------------------------------------- |
| `email_nl_1`                 | Enrolling new opt-ins, and the welcome                            |
| `email_nl_2` to `email_nl_6` | That one email                                                    |
| `newsletter_backlog`         | Enrolling the earlier opt-ins in batches (needs `email_nl_1` too) |

## The backlog

983 people said yes before the newsletter existed (4 Dec 2026). With `newsletter_backlog` on, each
run enrols the newest of them first: at most `BACKLOG_PER_RUN` (40) a run and `BACKLOG_PER_WEEK`
(200) in any 7 days. Their welcomes go out over about five weeks, well inside Amazon SES's limits.

## Before a switch goes on

1. Mark approved that email's trial. Email 4's trial goes out with
   `npx tsx scripts/email-trials.ts --to mo@loveiq.org --only nl4 --send` (team addresses only).
   Until its images are on production, set `EMAIL_IMAGE_BASE_URL` to a public copy of `/public`
   (the staging commit on raw.githubusercontent.com). A trial sent through Gmail loses the
   email's phone layout.
2. Email 4: the guide's landing page and paywall are live on production, and email 4 goes only to
   readers who said in the test they want more body confidence (question 16001), as its board
   says ("to everyone who said in the test they want more body confidence"). It opens with "you
   told us you'd like to feel more confident in your own body", which is only true for them; the
   series sends step 4 to every reader today. Its board also names a day (Thursday 10 December),
   where the series sends on Tuesdays.
3. Email 6: `STATE_OF_DESIRE_URL` in `logic/catalog.ts` names the report's page. Until then
   email 6 holds every reader at step 5, even with its switch on.
4. The backlog: `email_nl_1` is on, and someone watches the first week's batches (sends, bounces,
   unsubscribes).

## How to test

`npx vitest run features/newsletter/tests`:

- `links.test.ts`: the tags, and how a click is read back.
- `emails.test.ts`: all six emails (subject, placeholders, greeting, archetype, footer, links, alt
  text, size, escaping).
- `schedule.test.ts`, `time-zone.test.ts`: when each email is due, and in which zone.
- `run.test.ts`: the job against an in-memory database (switches, enrolling, the backlog's
  quotas, sending, holding).
- `preferences-route.test.ts`: `POST /api/email-preferences` and what the page shows.
- `open-route.test.ts`: `GET /api/email-preferences/open`.
- `webhook-clicks.test.ts`: the email events' newsletter clicks (`shared/emails/events.ts`).

The job runs on the production host only: staging's cron answers `skipped`.
