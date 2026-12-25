# features/email-journeys/

The reworked emails, phase 1 (Mark's "Email overview" canvas; the plan agreed in #all-loveiq on
6 Nov 2026). Every email has its own switch in `system_flags`, each off until its trial send was
approved; all thirteen are on since 18 Nov 2026. Off, today's email goes out (or none, for a new one).

| Code | Email                                    | Sent by                                       | Switch                |
| ---- | ---------------------------------------- | --------------------------------------------- | --------------------- |
| I1   | Your report is ready (gated readers)     | `app/api/survey/route.ts`                     | `email_i1_v2`         |
| I2   | What €1.99 opens (3 h)                   | `app/api/cron/email-journeys` (hourly at :56) | `email_i2`            |
| I3   | The day-1 gift (E07)                     | `app/api/cron/initial-unlock-gift`            | `email_i3_v2`         |
| I4   | Gift still unopened (day 2)              | `app/api/cron/email-journeys`                 | `email_i4`            |
| R1   | Survey paused (1 h)                      | `app/api/cron/survey-paused`                  | `email_r1_v2`         |
| R2   | Answers still saved (day 2)              | `app/api/cron/email-journeys`                 | `email_r2`            |
| U1   | Core Archetype unlocked (€1.99)          | fulfillment, survey route (pay to start)      | `email_u1_v2`         |
| C1   | Full report unlocked (share link)        | fulfillment, survey route (pay to start)      | `email_c1_v2`         |
| C2   | Back into your report (day 1)            | `app/api/cron/email-journeys`                 | `email_c2`            |
| C3/4 | Invite reminders (days 3 and 5)          | `app/api/cron/invite-reminders`               | `email_c3_c4_v2`      |
| S2   | Pay to start: payment received           | `features/pay-to-start/server/emails`         | `email_s2_v2`         |
| S3-5 | Pay to start: survey not started (1/2/4) | `app/api/cron/email-journeys`                 | `email_s3_s5`         |
| R1/2 | Pay to start: survey paused, paid email  | `app/api/cron/email-journeys`                 | `email_pts_reminders` |

Mark's Choose to Pay journey (canvas `FyCZBkAZcRG3QrPonPkDy3`, 7 Dec 2026), built 16 Dec 2026. All
five switches are on since 25 Dec 2026, 16:08 (Eman's go, after the trials). All five are sent by
`app/api/cron/email-journeys`.

| Code | Email                                                  | Switch           |
| ---- | ------------------------------------------------------ | ---------------- |
| I3   | You choose the price (day 1 after the survey)          | `email_i3_price` |
| I4   | Price reminder (a day after I3)                        | `email_i4_price` |
| U2   | The rest of your report (3 h after the Core Archetype) | `email_u2`       |
| U3   | A chapter from your full report (day 1)                | `email_u3`       |
| U5   | Your €10 credit (day 5)                                | `email_u5`       |

## Pieces

- `emails/kit.ts`: the design (shell, gradient button with its Outlook VML twin, the paste-this-link
  line, steps, progress, archetype card, tiles, panels, sign-off) and the plain-text helpers.
- `emails/chapters.ts`: the chapter map, from the report's own (`wizardDrawer`), never the canvas's.
- `emails/facts.ts`: every price and count an email states, from the code that makes it true.
- `emails/*.ts`: the emails, one function each, returning `{ subject, html, text }`.
- `logic/catalog.ts`: the switches and each email's `stage` tag.
- `logic/holdout.ts`: Mark's holdout, which readers each Choose to Pay email is kept from.
- `server/send.ts`: claim in `email_journey_send` before the send, the send (Amazon SES), the record after.
- `server/journeys.ts`: the new emails' windows and stop rules, run by the hourly job.
- `scripts/email-trials.ts`: trial sends of every email to team addresses (`--send`, else a dry run).
  It also sends newsletter email 4's trial (`--only nl4`), from "Marcus at LoveIQ" as the series does.

## Rules

- **Claim before the send.** A row per email and target (`sub:`, `session:`, `prepaid:`), unique.
  Only a rate limit (429) frees it for the next run; any other refusal, a timeout or a 5xx
  marks it `failed`, never retried (a lost email beats a double one, or a bad address every hour).
- **Every email stops when the reader converts**: a payment (any, a staff test one too), a started or
  finished survey, an opened report. Windows close: nobody gets an email days late.
- **No archetype name in any email** to a reader who doesn't hold it: the price step sells it; the
  card is one blurred image. U3 alone names it, and only to a reader who holds their Core Archetype.
- **A price is what was paid**: pay to start's R1 names the buyer's `amount_cents`, and nothing
  for a 100% code (€0), never a price they did not pay.
- **No €1.99 while Choose your price is on** (`report_gate_choose_price`, read with the gate's
  own `isGatePriceEnabled`): I1, I2, R1's steps and I3 take `choosePrice` and name no price.
- **I3 You choose the price replaces the gift**: while `email_i3_price` is on, the gift job
  stands down (records its run, gifts nobody), so no reader hears both "we unlocked it for free"
  and "you decide what it's worth". I3 goes 24 h to 48 h after the survey to a reader who has met
  the price page (Mark: "1 day after completing the survey"); I4 a day after I3 went. Both need
  Choose your price on, and stop at any unlock, EUR 0 included.
- **U2, U3, U5 go at any price chosen, EUR 0 included**, counted from the initial unlock's payment,
  and stop once the full report is held. Never to the E07 gift's readers or pay to start's buyers
  (dated when they paid, before the survey). U3 names the reader's own archetype (they hold it)
  and quotes only what their locked report shows: the intro, two rows sharp, the third fading.
- **Mark's holdout: 2 in 10 readers of I4, U2, U3 and U5 don't get it** (`logic/holdout.ts`; the
  board: "Every new email gets a 10–20% holdout"). Drawn per email and reader, and only among
  readers it would go to, so a reader held out of one still gets the others. Their row reads
  `held`, nothing is sent, and it stays that way. I3 You choose the price has none ("no gift, no
  holdout"). The readout, per email: readers with a `held` row against those with a `sent` one,
  on the Core Archetype bought (I4) or the full report (U2, U3, U5), counted from `claimed_at`:
  AP › Emails › "Sent vs. kept back" (`features/admin/server/ap/email-holdout.ts`).
- **The I3 gift test (80/20) was left as it was** until it ended on 7 Dec 2026: its holdout never got
  I4, and I2 went to both arms. Since then every reader the gate stopped gets the gift.
- Each email's links carry `utm_campaign` = its stage (or its existing tag for a redesign), so
  #incoming-surveys names it under "Came back by email"; its `template` tag (the stage) counts it
  on AP-Analytics' All emails by template; `stage` + `sub` tags keep its send,
  delivery, opens, clicks, bounce and complaint in `email_message_event` (with its A/B `arm` as
  `variant`), only when it went to that submission's own reader and never for a test address
  (`@resend.dev`, `@simulator.amazonses.com`): production's webhook also got staging's emails
  while both sent through one Resend account, and staging's submission ids are real readers' on
  production. Pay to start's five (S3-S5, its R1/R2) have no
  submission yet, so no `sub`: their sends are in `email_journey_send` (`prepaid:` target,
  `resend_id`), their effect in `prepaid_report_access` (`survey_started_at`,
  `consumed_submission_id`); their opens and clicks are not kept per email.

## Before a switch goes on

1. The trial send was approved (Mark, Eman).
2. I2 and I4 sell to readers who never bought: the short legal check on marketing consent (the
   6 Nov review) comes first.
3. The 14-day "every cent back" line (I1, I2, U1, I3) agrees with section 5 of the terms (Fatih
   flagged the clash on 5 Nov).
4. Its KPI shows on AP-Analytics (the Emails page from Marcus's design).
5. I4, U2, U3 and U5: the holdout has its row in the Test Repository. Its readout is on
   AP-Analytics already (Emails › "Sent vs. kept back"), empty until the email's first send.

Tests: `tests/emails.test.ts` (every email), `tests/journeys.test.ts` (eight days, hour by hour),
`tests/holdout.test.ts` (the holdout's draw).
