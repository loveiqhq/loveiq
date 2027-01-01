# features/newsletter/

The LoveIQ newsletter's first six emails (Mark's "Newsletter Issues" page, ready for development on
4 Dec 2026), the Novelty and Play guide's email (28 Dec 2026), the email preferences page behind their footer links, and the click counts
AP-Analytics reads. Every email has its own switch, on or off as `SWITCHES` in
`features/admin/server/ap/state-check.ts` lists them: with every switch off, a run enrols nobody
and sends nothing.

| Step | Email                       | Stage         | Switch       | When                                         | Goal                |
| ---- | --------------------------- | ------------- | ------------ | -------------------------------------------- | ------------------- |
| 1    | Welcome                     | `nl_loveiq_1` | `email_nl_1` | At once, within 3 days of enrolling          | none                |
| 2    | What 2,000+ people told us  | `nl_loveiq_2` | `email_nl_2` | Tuesday, 10:00 or 20:00 in the reader's zone | open the report     |
| 3    | Two pedals of desire        | `nl_loveiq_3` | `email_nl_3` | The Tuesday after                            | buy the full report |
| 4    | Body Confidence Guide       | `nl_loveiq_4` | `email_nl_4` | Once, apart from the series (Mark, 8 Dec)    | buy a guide         |
| 5    | Reading and listening picks | `nl_loveiq_5` | `email_nl_5` | The Tuesday after email 3                    | open the report     |
| 6    | State of Desire             | `nl_loveiq_6` | `email_nl_6` | The Tuesday after                            | none                |
| 7    | Novelty and Play guide      | `nl_loveiq_7` | `email_nl_7` | Once, apart from the series (Mark, 28 Dec)   | buy a guide         |

The stage is the email's `stage` tag, its `email_journey_send` key, its links'
`utm_campaign` and its unsubscribe campaign. The series goes 1, 2, 3, 5, 6 (`SERIES_ORDER`):
email 4 is not one of its steps since Mark's answer of 8 Dec 2026, and a reader who got it in
the series before goes on to email 5. Step 7 never was one: it is the second guide's email 4.

## Pieces

- `logic/catalog.ts`: the emails (stage, switch, AP-Analytics name, goal, `oneOff` for the
  guides'), the series' order (`SERIES_ORDER`, `nextStep`, `waitingFor`), the sender ("Marcus"),
  the backlog's batch sizes and `STATE_OF_DESIRE_URL`.
- `logic/schedule.ts`: when an email is due (`nextSend`). The welcome at once; each later email on
  the first Tuesday at least two local days after the last, at the reader's hour.
- `logic/time-zone.ts`: the reader's zone, from the country and postcode answers (15001, 15002). Since 19 Dec 2026 the browser's own zone comes first (`survey_submission.time_zone`, `server/reader.ts`); the answers serve the readers from before.
- `logic/links.ts`: the UTM tags on every link, `utm_content=main` on the main button, and how the
  webhook reads a click back (main, other or admin).
- `emails/kit.ts`: the blocks from Mark's component library, email-safe like the email journeys'.
  It also loads Lora and Manrope from `/fonts` where the inbox allows a web font (Apple Mail,
  Outlook for Mac, Samsung Mail); Gmail and Outlook on Windows show Georgia and Arial instead.
- `emails/series.ts`: the emails, one function each, returning `{ subject, html, text }`; the
  guides' two share a frame (`guideEmail`).
- `server/run.ts`: the job behind `/api/cron/newsletter` (every 15 minutes): enrol, send the
  series, then each guide's one-off email while its switch is on.
- `server/one-off.ts`: the guides' emails (`GUIDE_EMAILS`), each sent once to the people it fits
  (below), at least a week apart to someone who picked both guides' changes.
- `server/reader.ts`: what both senders share: reading rows, the suppression check, the reader's
  zone and the footer's signed links.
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
  reader at it. A welcome that missed its 3 days is given up, never sent late. Email 4 is not a
  step of the series: after email 3 comes email 5.
- **Claim before the send** (`email_journey_send`, as the email journeys do): a lost email beats a
  double one. A send refused for good (a bad address) moves the reader on; a rate limit (429)
  is tried again on the next run.
- **Nothing goes to** a reader who unsubscribed or paused, an address on the suppression list (a
  one-click unsubscribe, a bounce, a complaint), a frozen account, or a reader who dropped the
  Sexuality topic.
- **Email 4 goes once, apart from the series** (Mark, 8 Dec 2026): to each person whose newest
  survey said yes to our emails (16015) and picked "Feeling more confident in my own body"
  (16001), newsletter reader or not. Not to a later no, a suppressed or frozen address, a reader
  who unsubscribed, paused, dropped Sexuality or chose one email a week, or anyone who bought the
  guide (refunded too); while the guide's purchases can't be read it sends nothing. A reader
  whose last newsletter email went in the last day waits a day, so a welcome and email 4 never
  arrive together. One claim per person (`sub:<survey>`): a retake never brings it again, nor
  does it go to the readers the series sent it to before 8 Dec. At most `ONE_OFF_PER_RUN` (50) a
  run. The picks at 16001 are read where the survey keeps them: a multiple choice answer keeps
  each in `survey_submission_answer_options`, none on its own row. Someone who never joined
  the newsletter gets only the unsubscribe link in the footer, to the confirm page every LoveIQ
  email uses (`/api/unsubscribe`): they have no topics to choose.
- **The archetype is named only to a reader who already sees it** (no €1.99 gate, or past it).
  Everyone else reads "your archetype": the €1.99 step sells the name.
- **Email 3's price line** is the money-back guarantee, with the €10 credit for an A3 reader who
  opened their Core Archetype, and nothing for a reader who owns the chapters. It names no price:
  the price depends on the reader's arm and device.
- **The timing test:** half the readers get emails 2, 3, 5 and 6 at 10:00, half at 20:00, in
  their own zone. Each send carries its arm as the `arm` tag (`am` or `pm`), kept as the email's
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

| Switch                      | What it turns on                                                  |
| --------------------------- | ----------------------------------------------------------------- |
| `email_nl_1`                | Enrolling new opt-ins, and the welcome                            |
| `email_nl_2`, `3`, `5`, `6` | That one email                                                    |
| `email_nl_4`, `7`           | That guide's one-off email (`server/one-off.ts`)                  |
| `newsletter_backlog`        | Enrolling the earlier opt-ins in batches (needs `email_nl_1` too) |

## The backlog

983 people said yes before the newsletter existed (4 Dec 2026). With `newsletter_backlog` on, each
run enrols the newest of them first: at most `BACKLOG_PER_RUN` (40) a run and `BACKLOG_PER_WEEK`
(200) in any 7 days. Their welcomes go out over about five weeks, well inside Amazon SES's limits.

## Before a switch goes on

1. Mark approved that email's trial. A guide's trial goes out with
   `npx tsx scripts/email-trials.ts --to mo@loveiq.org --only nl4 --send` (`nl7` for the second
   guide's; team addresses only).
   Until its images are on production, set `EMAIL_IMAGE_BASE_URL` to a public copy of `/public`
   (the staging commit on raw.githubusercontent.com). A trial sent through Gmail loses the
   email's phone layout.
2. A guide's email: that guide's landing page and paywall are live on production, with the
   `guide_purchase` table (without it, each run sends nothing, says "email 4 once: stopped by an
   error" and records the cron run as an error). Mark, 8 Dec 2026: it goes once (from Monday 14 December, Eman) to everyone who said in
   the test they want more body confidence (question 16001), as its board says, and never as a
   step of the series. Switching `email_nl_4` on starts the send. Each person gets it at their own
   hour where they live (Eman, 14 Dec 2026): 10:00 or 20:00 in the time zone their test gave, the
   one nearer the time of day they took it (a newsletter reader keeps the series' hour), so the
   send takes about two days, at most 50 a run, every 15 minutes. Those whose hour hasn't come add
   ", N waiting for 10:00 or 20:00 where they live" to the run's message. Switch it off once only
   new sign-ups still get it: the waiting count never reaches 0, because a suppressed address
   counts as waiting (`server/one-off.ts` checks the hour before the suppression list). 14 Dec
   2026's send: 366 sent by 16 Dec, then 15 to 21 "waiting" until it was switched off on 17 Dec.
   An error says "stopped by an error" instead, and sends the mail service put off add ", N put
   off to the next run". `email_nl_7` works the same way for "More excitement, freshness, or
   playfulness"; with both switches on, the run's counts are the two emails' together.
3. Email 6: `STATE_OF_DESIRE_URL` in `logic/catalog.ts` names the report's page. Until then
   email 6 holds every reader at step 5, even with its switch on.
4. The backlog: `email_nl_1` is on, and someone watches the first week's batches (sends, bounces,
   unsubscribes).

## How to test

`npx vitest run features/newsletter/tests`:

- `links.test.ts`: the tags, and how a click is read back.
- `emails.test.ts`: all the emails (subject, placeholders, greeting, archetype, footer, links, alt
  text, size, escaping).
- `schedule.test.ts`, `time-zone.test.ts`: when each email is due, and in which zone.
- `run.test.ts`: the job against an in-memory database (switches, enrolling, the backlog's
  quotas, sending, holding, the guides' one-off sends).
- `cron-route.test.ts`: what the cron run's record says about the guides' one-off sends.
- `catalog.test.ts`: the series' order without email 4.
- `preferences-route.test.ts`: `POST /api/email-preferences` and what the page shows.
- `open-route.test.ts`: `GET /api/email-preferences/open`.
- `webhook-clicks.test.ts`: the email events' newsletter clicks (`shared/emails/events.ts`).

The job runs on the production host only: staging's cron answers `skipped`.
