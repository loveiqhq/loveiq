# Data Protection Impact Assessment — LoveIQ Web

> Owner: Eman (data controller + engineering lead).
> Last reviewed: 2026-05-26.
> Review cadence: annually, OR when adding a new processing activity / new vendor / a new category of personal data.
> Mira, the AI coach: §7, assessed 2026-11-20, next review 2027-02-20.
> Libido Blueprint: §8, drafted 2026-12-19 from the code, updated 2026-12-23, before launch; for the DPO's review.

<!-- cspell:ignore Hasenheide BDSG adsservices EMEA SARL SESII -->

GDPR Art. 35 requires a DPIA when processing involves "systematic monitoring of a publicly accessible area on a large scale" or processing of "special categories of personal data" at scale. The LoveIQ survey collects sensitive-by-context personal data (sexual orientation, relationship status, attachment patterns, intimacy preferences) tied to identifiable email addresses. A DPIA is therefore mandatory.

## 1. Scope of processing

| Activity                          | Personal data collected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Lawful basis                                                                                                                                                                                                                                                                                                                                                   | Storage location                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Waitlist signup                   | email, optional first_name, UTM context, IP, timestamp                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | consent (explicit opt-in)                                                                                                                                                                                                                                                                                                                                      | AWS (`waitlist_user`)                                                                                |
| Survey submission                 | email, first_name, ~60 question answers including sensitive-by-context data, IP, session_id, duration, UTM context (campaign tags; click ids: Google's ad click ids `gclid`/`gbraid`/`wbraid` and, from 2026-10-16, Meta's `fbclid`, which Meta adds to any link click, ad or not; from 2026-10-16 the referring site's hostname, never its full address); since 2026-12-19, as Survey 2.0 asks no country: the connection's country as the country answer when the reader gave none, and the browser's time zone (`survey_submission.time_zone`); for a run of the test of its last questions, the version asked (`details_arm`) | consent (explicit opt-in via survey start)                                                                                                                                                                                                                                                                                                                     | AWS (`survey_submission`, `survey_submission_answer`, `app_user`)                                    |
| Scoring                           | derived archetype + percentages from answers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | contract (necessary to deliver the report the user requested)                                                                                                                                                                                                                                                                                                  | AWS (`scoring_result`)                                                                               |
| Report delivery                   | personal_report row, signed access token, share-link tokens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | contract                                                                                                                                                                                                                                                                                                                                                       | AWS (`personal_report`, `report_access_token`, `report_share`)                                       |
| Email sending (transactional)     | recipient email, first_name, signed unsubscribe token                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | contract / legitimate interest (delivering the report the user paid for)                                                                                                                                                                                                                                                                                       | Amazon SES (email service processor); Resend's records until December 2026                           |
| Email sending (marketing nurture) | recipient email, first_name; per email: delivered, opened, clicked and when, with the submission id                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | consent (Q16015, T-11); per-email opens and clicks: legitimate interest (2026-10-14)                                                                                                                                                                                                                                                                           | Amazon SES; AWS (`email_message_event`)                                                              |
| Unlock feedback email + answer    | email, archetype name; the reason tapped, optional chips and own words, device class, subject arm; a hash of the link token                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | proposed: as the nurture email (consent or legitimate interest); the unlock: contract                                                                                                                                                                                                                                                                          | Amazon SES; AWS (`unlock_feedback`, `email_message_event`)                                           |
| Payment processing                | Stripe customer id, card brand/last4, charge id, amount, IP, user agent, **Stripe Radar risk_level**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | contract                                                                                                                                                                                                                                                                                                                                                       | AWS (`payment`, `payment_webhook_event`) + Stripe                                                    |
| Engagement analytics              | analytics_event rows (from 2026-10-16 incl. report chapter reading time and actions, pre-report slides skipped), survey_behavior_event rows (from 2026-10-16 incl. `is_tablet`), scroll depth, time-on-section, click telemetry; funnel_event rows (from 2026-10-16 incl. each survey intro card and its Back and Skip; from 2026-12-04 a visit's referring site, hostname only, and its link's medium and campaign tags; from December 2026 a visit's network (AS number) and country, read by CloudFront from the IP address, which is not kept); landing section time (PostHog and GA4)                                        | our own tables: legitimate interest since 2026-09-18 (privacy policy §7.4); funnel_event: every visitor from 2026-10-16 (visitor ID cookie with consent, a page-only id held in memory otherwise), legitimate interest; GA4: cookies and identifiers with consent, cookieless events on every visit from 2026-10-16 (Google Consent Mode), legitimate interest | AWS (`analytics_event`, `survey_behavior_event`, `funnel_event`) + GA4 + Microsoft Clarity + PostHog |
| Admin operations                  | admin email, action, IP, target resource                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | legitimate interest (operational forensics)                                                                                                                                                                                                                                                                                                                    | AWS (`admin_action_log`)                                                                             |
| GDPR DSAR                         | email, action (export/delete), admin email, IP, rows_affected JSON                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | legal obligation (Art. 17 / Art. 20)                                                                                                                                                                                                                                                                                                                           | AWS (`data_subject_request_log`)                                                                     |
| Mira, the AI coach (beta, §7)     | what people write about their sex life and health, Mira's replies, account data, labels, ratings, feedback, body check answers, nudge records, a random browser id; IP and email in rate-limit counters; from 2026-11-21 weekly sessions and from 2026-11-22 goals, journal, self-checks, voice sessions, passkeys and devices                                                                                                                                                                                                                                                                                                    | explicit consent (Art. 6(1)(a), 9(2)(a)) for coaching and the Art. 9 features; contract for the account and its emails; legitimate interest for steps, ratings, email opens and clicks and abuse prevention                                                                                                                                                    | AWS (Frankfurt; from 2026-11-24 also chats without an account), the browser, Anthropic (30 days)     |
| Libido Blueprint (staging, §8)    | answers about arousal, desire, body worry, guilt and shame, mood, worry and stress, health and life factors and the relationship; two free-text answers with Mira's follow-up; gender, age and relationship; the computed result and, after payment, AI paragraphs; apart from them, the email, an optional name and the newsletter and State of Desire choices; payments; the report's requests                                                                                                                                                                                                                                  | explicit consent (Art. 6(1)(a), 9(2)(a)) for the answers and the report; contract for the payment and its emails; consent for the newsletter and State of Desire ticks and the therapist request; research on § 27 BDSG, not started (§8.7)                                                                                                                    | AWS (`libido_blueprint_*`), the browser (Pause's draft), Anthropic (30 days)                         |

## 2. Categories of data subjects

- Waitlist signups (pre-launch interest, low engagement)
- Survey takers (high engagement, sensitive-by-context data)
- Paying customers (additional payment data)
- Admins (LoveIQ team members; small, identified group)
- Shared-report recipients (third parties invited by the buyer)
- Mira users: adults using the AI coach without an account or with a free one, and the people they mention (§7)
- Libido Blueprint takers: adults who take the survey and give an email, and buyers of its full report (§8, staging until launch)

Children (under 18) are explicitly excluded by the Terms of Use. The site does not actively age-verify (a no-UI-changes constraint applies); the policy declaration is the current control. Mira also stops coaching anyone who says they are under 18 (§7.5, M2).

## 3. Risk register

### R3.1 — Re-identification of sensitive answers (HIGH)

A leaked database export would directly link an email to detailed sexual/relational preferences.

- **Likelihood**: low (RLS service-role-only; F-18 RLS boundary integration test verifies)
- **Impact**: high (sensitive-by-context disclosure causing reputational/personal harm)
- **Mitigations**: RLS, no client-side DB access, encrypted storage at rest (AWS RDS and S3), encrypted in transit (TLS), no DB credentials in client bundles, audit-trail on every admin read via `admin_action_log`.

### R3.2 — Function creep (MEDIUM)

Survey answers were collected for archetype scoring. A future product decision could use them for unrelated profiling (e.g., ad targeting).

- **Mitigations**: documented lawful basis per activity (`docs/compliance/LAWFUL_BASIS.md` — T-12). New activities require updated consent + privacy policy + DPIA review.

### R3.3 — Vendor processor risk (MEDIUM)

Stripe and AWS (hosting, database and sign-in since 2026-12-04, email through Amazon SES since 2026-12-05, the short-lived counters and the weekly backups since 2026-12-06) each process some personal data. Supabase and Vercel ran the database and hosting until 2026-12-04; on 2026-12-06 we deleted both Supabase projects, all LoveIQ projects on Vercel and the backups Vercel stored, and a final encrypted export of the database is kept in our own AWS backup storage in Frankfurt under the 30-day rule. Upstash ran the short-lived counters (rate limits, email cooldown) until 2026-12-06, when our own Redis on AWS replaced it and its databases were deleted. Resend sent our emails until 2026-12-05; we closed that account on 2026-12-06. Microsoft (Clarity) receives personal data as an INDEPENDENT CONTROLLER, not a processor — see ROPA §"Microsoft Clarity is an independent controller".

- **Mitigations**: DPAs on file with each processor (out-of-repo legal docs). No DPA exists or is obtainable for Clarity — Microsoft runs it as its own controller and does not sign processor addenda. **As of 2026-08-10 there is no technical safeguard either**: consent-gating and the survey mask were both removed by owner decision, so Art. 9 answers reach an independent controller with neither a contract nor consent behind them. Needs legal sign-off. Open and click tracking: on by owner decision 2026-10-14 (clicks had stayed on; opens follow the disclosure in privacy policy §7.3), with Resend for the whole sending domain and with Amazon SES since 2026-12-05, see `docs/runbooks/SECURITY.md` T-13/T-14 and §6 below. Our own per-email record keeps ids and a time only.

### R3.4 — Breach via leaked tokens (MEDIUM)

Forwarded email screenshots can leak signed access tokens.

- **Mitigations**: report tokens are revocable via `revoked_at` (manual ops action — F-11 runbook). Per-token expiry infrastructure exists (`expires_at` per F-17) for time-bounded shares. Unsubscribe tokens are short-lived and email-bound.

### R3.5 — Cross-environment fulfillment (CRITICAL — mitigated by T-01)

Test-mode Stripe events accidentally fulfilling against prod data.

- **Mitigation**: T-01 `STRIPE_LIVE_MODE` env gate. Mismatch produces Slack ops alert + 200 ack (no retry storm).

### R3.6 — Storage growth + DSAR scope drift (LOW)

Append-only tables grow without bound; a future DSAR delete must still complete in <30s.

- **Mitigations**: F-02 retention purge on the 4 highest-churn tables; T-17 extends to `cron_run` (90d) + `invite_event` (180d). DSAR helper (F-01) walks all 12 high-PII tables in dependency order.

### R3.7 — Consent versioning drift (MEDIUM — mitigated by T-11)

If Q16015 copy changes, we lose proof of what each user consented to.

- **Mitigation**: T-11 `marketing_opt_in_terms_version` column + `MARKETING_OPT_IN_TERMS_VERSION` code constant. A Yes given once the "miss out" sheet has been shown after a No, in it or on the question after closing it (since 2026-11-10's design, [survey.md](../survey.md)), is stored as `MARKETING_OPT_IN_SHEET_TERMS_VERSION`, which names both the question's version and the sheet copy's (`OPT_IN_SHEET_COPY_VERSION`), so a change to either text keeps the proof. Survey 2.0 (behind the `survey_2` switch, [survey.md](../survey.md)) words both consents its own way, so it has its own versions: `CONSENT_TERMS_VERSION_SURVEY_2` for its consent screen (the 18+ and the sex-life data as two ticks, the terms by continuing; LAWFUL_BASIS A2), dated 2026-11-23, and `MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2` (+ the sheet's) for Q16015, a switch under the email on its details screen that starts off, dated 2026-11-24. The test of its last questions (switch `survey_2_details`) asks Q16015 as a question of its own again, in Mark's words of 17 Dec 2026 and without the line on opens and clicks, so a Yes there has its own version: `MARKETING_OPT_IN_TERMS_VERSION_SURVEY_2_DETAILS` (+ the sheet's), dated 2026-12-17, for a run of that test (the version its browser names, kept for a 2.0 run). Its expert question (Q17004) adds a phone number on a Yes, for a call about a free talk: kept as the answer's text, masked in the team copy and AP's explorer, kept out of session recordings, and posted with the name and country (the email masked) to the private Slack channel #expert-talks, where Mark and Marcus pick up the calls; a DSAR delete removes that post by hand (LAWFUL_BASIS A27, privacy policy §3.6). The server picks them from the run's answers (a 2.0 run answers 17001–17003).

### R3.8 — Team data export (MEDIUM — pseudonymised by decision, 2026-10-11)

Every customer and product table is exported as CSV to a Google Drive folder shared with six
named team members (Eman, Marcus, Mark, Fatih, Sanjin, Ajna), so the team can explore the data.
What identifies a person is masked: emails become a per-copy keyed code (the same address, the
same code within one copy), and names, birthdays, IP addresses, report links and tokens, card
details, receipt links, promo codes, the email, name and postcode answers, the phone number left on
Survey 2.0's expert question (17004) and the raw payment and booking payloads read `[masked]`. Answers about people's sex lives remain, so the copy is
pseudonymised special-category data, not anonymous data.

- **Decision**: Eman, 2026-10-11: "mask the emails and names and those sensitive info",
  replacing the unmasked copy decided on 2026-10-10. Every refresh replaces each file and
  deletes its older versions, so the first masked refresh removes the unmasked copy from Drive;
  copies downloaded before it are outside our reach.
- **Mitigations**:
  - The folder is shared with those six only. Editors cannot share the folder or its files on,
    and there is no link sharing. Every upload first checks the folder and every file it will
    replace are still like that (owned by `ec@`, individual loveiq.org accounts only, no link,
    domain or group sharing) and writes nothing if not.
  - Refreshes run on the server (AWS since 2026-12-04, already a processor of this data) when someone asks
    Jarvis, or from a laptop with the script. The data never passes through a chat or an AI
    model. Anyone who can use Jarvis can start one; that changes how fresh the copy is, not who
    can open it.
  - The data-request log is never exported.
  - While anyone has restricted processing (Art. 18), the export does not run at all.
  - The script refuses to write inside a git repository.
  - After an erasure (Art. 17) the export is refreshed the same day
    ([`TEAM_DATA_EXPORT.md`](../runbooks/TEAM_DATA_EXPORT.md)).
- **Residual**: copies a team member downloads are outside these controls. A person can still
  be singled out by a rare mix of answers (age, country, orientation), or by a name typed into
  one of the two open questions, and the internal ids link back to the database, which Jarvis
  can read.

### R3.9 — Expert call-back requests in Slack (MEDIUM — decided by the data protection officer, 2026-11-28)

Survey 2.0 (behind `survey_2`, off) asks if the reader wants a free talk with an expert (Q17004).
A Yes stores the phone number and posts the first name, the whole number and the country, the email
masked, to the private Slack channel #expert-talks (LAWFUL_BASIS A27, ROPA activity 23). It ties a
named, reachable person to wanting help with their sex life.

- **No longer asked** since December 2026 (LoveIQ Sync 2026-12-16): no new requests come in, save from
  a reader who had already answered when it was retired. The numbers and posts from before stay, under
  the measures and decisions below.
- **In place**: explicit consent (Art. 9(2)(a), privacy policy §3.6, §5); a private channel; no
  answers in the post and only the survey's id in its notification text; the answers read in the
  admin through the post's link (AP's explorer, behind the sign-in), and the post asks that they
  stay out of Slack; the reader's text posted verbatim, so it can't mention or link; the number
  masked in the team copy, AP and Jarvis, and never logged; Jarvis never indexes the channel; a
  DSAR delete names the post to remove by hand.
- **Decided by the data protection officer, 2026-11-28**: no end date: the number and the post
  stay until the reader asks us to delete them, as privacy policy §9 says; the expert sees what
  the call needs of the answers, in the admin (§3.6); the talk is free, with no strings attached;
  experts outside LoveIQ take calls only after signing a processor agreement (Art. 28 GDPR), and
  are never added to the channel.
- **Since 2026-12-23** the channel also gets the Libido Blueprint's therapist requests, once that
  survey is live, with the name and the whole email (§8.7, 10).
- **How the call is made, decided by the data protection officer, 2026-11-28**: Mark and Marcus
  call (or an outside expert under a processor agreement), from a work phone. The caller gives
  their first name and LoveIQ, and names the talk only once they know it's the reader. A voicemail
  says only "LoveIQ, we'll try again". The number is never saved as a contact, and a note of the
  call keeps only the date and the outcome, never what was said. Every expert talk's post carries
  these rules ("How we call", `features/survey/server/expertTalkPost.ts`).

## 4. Data subject rights: how we handle a deletion request, a data export, a DSAR, unsubscribe and the right to be forgotten

| Right (GDPR article)              | Status                                                                     | Mechanism                                                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Access (Art. 15)                  | ✅ DSAR export endpoint                                                    | `/api/admin/data-subject` action=export (F-01)                                                                                                 |
| Rectification (Art. 16)           | ✅ Admin PATCH supports first_name + email (T-08)                          | `/api/admin/submissions/[id]` PATCH                                                                                                            |
| Erasure (Art. 17)                 | ✅ DSAR delete endpoint                                                    | `/api/admin/data-subject` action=delete (F-01), then refresh the team export (R3.8) and delete by hand whatever its warnings name (R3.9; §8.7) |
| Restriction (Art. 18)             | ✅ `app_user.processing_restricted_at` column + nurture-cron filter (T-09) | Admin UI for setting it is a follow-up                                                                                                         |
| Portability (Art. 20)             | ✅ DSAR export JSON                                                        | F-01                                                                                                                                           |
| Objection (Art. 21)               | ✅ Unsubscribe one-click + suppression list                                | `/api/unsubscribe`, `/api/libido-blueprint/unsubscribe` → our suppression list (`email_suppression`)                                           |
| Automated decisions (Art. 22)     | ✅ Not solely automated decision-making with legal/significant effect      | Self-knowledge product; no Art. 22 mechanism required                                                                                          |
| Withdrawal of consent (Art. 7(3)) | ✅ Unsubscribe + DSAR delete                                               | `/api/unsubscribe` + `/api/admin/data-subject` action=delete; an expert call-back by email (LAWFUL_BASIS A27)                                  |

The Libido Blueprint: the export and the delete reach its tables since 2026-12-19; there is no page to withdraw on yet (§8.7).

## 5. Security controls

Cross-reference to the security runbook (`docs/runbooks/SECURITY.md`) and the residual-risk audit plan (`C:\claude-home\plans\read-the-file-read-txt-mutable-quilt.md`).

- TLS in transit; encryption at rest (AWS RDS and S3)
- CSP (R-11 report-uri), HSTS preload (R-12), CORP (T-16), COOP, X-Frame-Options DENY
- CSRF double-submit cookie + rotation on admin login (R-03)
- Rate-limiting per-IP + per-IP+submission (R-08 IPv6 /64 collapse, R-18 per-submission cap)
- Admin sign-in: one team password for a single admin account, mixed with a server-only secret before Supabase Auth (run by us on AWS since 2026-12-04) checks it, rate-limited and audited (since 22 Nov 2026, replacing personal emailed links and their concurrent-session cap, T-15); idle timeout 30 min (R-13)
- RLS service_role-only on all PII tables (F-18 integration test)
- Webhook signature verification + livemode guard (Stripe T-01) + idempotency (Stripe payment_webhook_event UNIQUE; Amazon SES and Resend events in resend_webhook_event UNIQUE, the table keeping its name; per-email events keyed per email and kind, so a retry adds no row)
- Optimistic locking on admin PATCH (F-05)
- Kill switches for survey/nurture (F-12)
- Backups: RDS point-in-time restore (prod 14 days) and a weekly encrypted dump, test-restored and kept 30 days; DR runbook (F-11)

## 6. Outstanding gaps (re-review when these change)

- **The Libido Blueprint (staging, §8)**: the open points in §8.7 are to settle before launch, among them the uses past the report. Its answers are not used for research before the balancing in §8.7 (4) is signed.
- **Mira's on-device voice downloads from Hugging Face (2026-11-30)**: for English, when ElevenLabs' voice isn't used, the browser fetches Phonon's model files (about 65 MB) from Hugging Face's servers, which see the IP address and user agent. Named on /mira/privacy; self-hosting the files on our own domain removes the recipient.
- **Off-Supabase backup — CLOSED 2026-10-29**: a weekly encrypted copy, since 6 Dec 2026 in an S3 bucket with Object Lock in AWS Frankfurt (management account), kept 30 days ([DISASTER_RECOVERY.md](../runbooks/DISASTER_RECOVERY.md) §1).
- **F-09 pre-consent third-party loads — PARTIALLY CLOSED (2026-08-10).** Session
  recording no longer loads before consent: Hotjar and Contentsquare were removed
  and replaced by Microsoft Clarity. **REOPENED 2026-08-10 (owner decision):**
  Clarity was subsequently un-gated — it carries neither `type="text/plain"` nor
  a consent gate, so it now records every visitor regardless of consent, and
  the `data-clarity-mask` on the survey root was removed, so Art. 9 answers are
  captured. One exception since 2026-09-29: the two free-text boxes for `16019` and
  `16020` carry `data-clarity-mask="true"`, so typed text about the respondent's own
  sexuality is not recorded. See ROPA §"Consent — Clarity is NOT consent-gated". **Also open:**
  GA4 and Google Ads loaded via
  `next/script` carrying only a `data-cookieyes` attribute, which did NOT
  withhold them (CookieYes was replaced by our own banner on 2026-12-04; Google's tags still load before an answer on purpose, owner decision 2026-09-05, and the answer arrives as a consent update). Measured on production 2026-08-10 with the banner untouched,
  these hosts were still contacted pre-consent: `www.googletagmanager.com`,
  `www.google-analytics.com`, `pagead2.googlesyndication.com`. Closing this means
  moving those tags to the same `type="text/plain"` treatment.
- **PostHog autocapture keeps each tapped element's text and attributes, survey answers
  included — owner decision 2026-10-13.** On `/survey` that is the option picked (`$el_text`,
  e.g. "Woman") and the scale's "6 of 7" (`aria-label`) beside the question, tied to the
  person (`distinct_id` = email once they submit): 207,633 such taps from 2,102 people between
  2026-08-24 and 2026-10-13. Masking them at the source (#578) shipped and was reverted the
  same evening at the owner's request; the data stays in PostHog (EU, processor under the DPA),
  as with the replays above. The landing card's own `landing_card_answer` event carries the
  value picked on its question (1-7) as well, with the question's id: Q01002 on the video page
  and the pain-point page's B, Q10003 on its version C. Both go to PostHog only, never to GA4
  (also 2026-10-13).
- **Email opens and clicks are tracked without consent — owner decision 2026-10-14.** Amazon SES's
  open image and wrapped links are on for every email from the sending domain, transactional ones
  included, and every email about the reader's report is kept per reader (`email_message_event`:
  sent, delivered, opened, clicked, bounced, complained and when, and the A/B version, by
  submission id; from 11 Nov 2026 the report-ready email, the receipts and the invite reminders
  too, as privacy policy §7.3 says) whatever the Q16015 answer, on legitimate interest
  and the disclosure in privacy policy §7.3 and the Q16015 guide line (the question of 2026-12-17,
  in the test of Survey 2.0's last questions, leaves that line out: there §7.3 alone discloses it,
  Eman to OK). Amazon SES itself records
  the IP, user agent and clicked link, as Resend did before 2026-12-05; our record does not.
  Whether the open image needs consent under ePrivacy (§25 TDDDG) has not been reviewed by a lawyer.
- **The unlock-feedback email (2026-10-22) asks unpaid readers who opened their report why
  they did not buy, and keeps the reason they tap and any words they add with their
  submission.** Its lawful basis is proposed (LAWFUL_BASIS A15); its audience, like the 72h
  nurture email's, does not check Q16015 (Eman, 2026-10-22). The free-text `note` can hold
  anything a reader types, sexual detail included; it is masked in the admin and the team copy,
  exported and erased with the submission. "Anonymous by default" was taken out of the email
  and /why: the stored record is not anonymous.
- **No two-admin rule on destructive ops** (R-17 deferred). Acceptable for a 1–2 admin team.
- **No DSAR E2E test against branch DB** (R-29 deferred).

## 7. Mira, the AI coach for body confidence (beta)

Assessed 2026-11-20, before Mira's first real users. Mira's own notice is
[`app/mira/privacy/page.tsx`](../../app/mira/privacy/page.tsx); how the feature works is in
[`features/mira/AGENT_README.md`](../../features/mira/AGENT_README.md). Where a point below could
not be confirmed, it says "to confirm".

### 7.1 Why a DPIA is required

Mira processes what people write about their sex life and health (Art. 9 GDPR), with a new
technology (a large language model), for people who may be vulnerable (body image distress,
sexual pain, crises), and sends it to the USA. That is likely to result in a high risk (Art.
35(1)). The German supervisory authorities' list of processing that always needs a DPIA also
names the use of AI to steer the interaction with the people concerned.

### 7.2 Description of the processing

**Controller**: Applied Psychometrics UG (haftungsbeschränkt), Hasenheide 62, 10967 Berlin, HRB
282986 B (Amtsgericht Charlottenburg). **Data protection officer**: Eman Čičkušić,
<ec@loveiq.org>.

**Purposes**

1. Coaching: answering what a person writes, with their coaching style and, for account holders,
   their name, gender and country as context, and their LoveIQ Sexual Personality result only if
   they opt in (off by default).
2. The free account: sign-in by emailed code or with Google, profile and settings, and saved chats
   while "Remember our conversations" is on.
3. Daily nudge emails, on by default for account holders, written by the model from the last chat.
4. Seeing whether Mira helps, and improving her: labels from Mira's replies (intake question
   answered, a new chat's topic, a referral, the support panel shown), the body check (Body
   Appreciation Scale-2) at the start and after 28 days, thumbs (never the reply's text, since
   2026-11-21), feedback, the recommend score and a log of steps.
5. Safety and abuse prevention: the crisis rails, the stop for minors, rate limits and daily caps.
6. Site analytics, as on every page of loveiq.org (PostHog, Microsoft Clarity, Google Analytics,
   Google Ads and Tag Manager, and our own cookie banner).
7. Self-checks (from 2026-11-22, §7.16): the anxiety, mood and loneliness questionnaires for
   self-reflection and, with the person's permission, for Mira's coaching.
8. Weekly sessions (from 2026-11-21), only for account holders who book one: a weekly 15-minute
   slot, the calendar invite by email, a reminder email 30 to 60 minutes before each session, and
   whether a reminded session was opened within 30 minutes of its start.
9. Keeping chats without an account (from 2026-11-24, Eman: "so we have access to everything",
   after a signed-out demo's poor answer could not be looked at): under the browser's random id,
   from the first message sent after the tick that names it, to coach (the chat moves into an
   account at sign-up) and for the team to read to improve Mira.

**Data subjects**: adults (18+) using Mira without an account (the chat lives in their browser and,
from 2026-11-24, in `mira_chat` under the browser id) or with a free account; the people they
write about (partners, former partners, family); people
under 18 who use Mira despite the 18+ tick, until they say their age. Team members' own browsers
are left out of Mira's statistics.

**Personal data**

- Art. 9 (sex life, health): the messages and Mira's replies; the saved chats (`mira_chat`,
  `mira_message`): an account holder's while memory is on and, from 2026-11-24, a browser's
  without an account (`mira_chat.anon_id`, with the consent version it was kept under); the
  labels, among them `crisis_shown` with the country
  (`mira_event`); body check answers and score (`mira_body_check`); self-check answers
  (`mira_check`, scored by the app; §7.16); the LoveIQ result on opt-in.
- Art. 9, Challenges & goals (from 2026-11-22, §7.13): an account holder's goals in their own
  words, with an optional number of days a week, and the days they ticked them (`mira_goal`,
  `mira_goal_log`); exported and erased with the account by the data-request tool (§4).
- Art. 9, also from 2026-11-22: what "Notify me" and "Find my challenge" say about the person's
  challenge (§7.12), voice sessions with their key points (§7.15) and the daily journal (§7.17).
- Account (`mira_user`): email, name, gender, country, coaching style, settings (memory, test
  result, nudge time, time zone, frequency, kinds, pause or stop, a stop's optional reason only in
  the log below; from 2026-11-21 the language Mira replies in, and light or dark and the text
  size), and the latest sign-in's consent with its time and wording version.
- Usage: the log of steps (`mira_event`: event names, times and small properties, never words
  except the person's own feedback and the note they may add when stopping nudges), nudge
  records
  (`mira_nudge`: kind, fixed subject, day, sent, delivered, first opened, clicked) and sign-in code
  rows (`mira_sign_in_code`: address, time, guesses).
- Ratings and quotes (`mira_review`, from 2026-11-22; §7.14): an account's one rating (1 to 5)
  and, only with its own consent, one sentence with the first name or initials and age range the
  person chose, its consent version and time, and its review status. Covered by data requests
  (export by the account; erased with the account) and purged by an under-18 stop.
- Technical: a random browser id (`mira_anon` cookie, one year; from 2026-11-24 it also keys the
  chat kept without an account), the sign-in cookie (`mira-auth`),
  the display choice (`mira_look` cookie, one year, Mira's pages only: light, dark or system and the
  text size, with or without an account), an email link's signed token (`mira_link` cookie,
  httpOnly, one hour, sent only to the link's own page, so the token stays out of page addresses;
  decision 10 of 2026-11-22), the under-18 mark of a browser (`mira_minor` cookie, httpOnly, one
  year), IP and email addresses as rate-limit keys (our own Redis on AWS since 2026-12-06; Upstash before), request logs (AWS CloudWatch, 30 days).
- Sign-in and security (from 2026-11-22): passkeys (`mira_passkey`: credential id, public key,
  signature counter, transports, synced or not, a label, made and last used; no biometric data,
  which never leaves the device); signed-in devices (`mira_session`: the Supabase session id, how
  the person signed in, a device label from the user agent such as "iPhone · Safari", the
  approximate city at sign-in from CloudFront's geo header (Vercel's until 2026-12-04), made and last seen; never the IP); a change
  of email waiting for its code (`mira_email_change`: the new address, a keyed hash of the code,
  when, guesses used); passkey challenges (`mira_webauthn_challenge`, random, 5 minutes); when
  Google last confirmed the address (`mira_user.google_connected_at`); a short-lived cookie with a
  challenge's id (`mira-passkey`, 5 minutes).
- Weekly session (`mira_session_slot`: weekday, local time, time zone, the invite's update count,
  reminders paused; `mira_session_reminder`: each reminded start, and when the session was opened
  within 30 minutes of it). Times only, never words; the session emails carry no chat content.
- Analytics: what the site-wide tools record on Mira's pages, which includes everything shown
  there: the chat, goals, the journal, voice captions and sessions with their key points, the
  finder and the picks, a rating's words, and the self-checks' answers and results (M5).

**Flow**: the browser sends each message with the chat so far (the latest 24 turns) to
`/api/mira/chat` on AWS in Frankfurt. A message plainly about suicide or self-harm gets a fixed
reply and support lines without a model call (`features/mira/server/safety.ts`). Otherwise the
route sends the fixed instructions (no personal data), the person's context and the turns to
Anthropic's Messages API. It sets no `inference_geo`, so Anthropic routes the request globally. For
account holders with memory on, the turns are stored in our database on AWS in Frankfurt. Without an account
the browser keeps the chat in its local storage and, from 2026-11-24, each answered exchange (a
crisis one too) is also stored in our database under the browser id, once the browser agreed to the
tick that names it: the version is checked on every message and stored with the chat, and nothing
is stored for a browser stopped as under 18 or for a message the sign-up card holds back. A sign-up
moves that chat into the account in one update, or deletes it when the account keeps no chats.
Nothing logs the prompt or the conversation.

### 7.3 Recipients and transfers

| Recipient                                             | Role                                           | What it receives                                                                                                                                            | Where, and transfer basis                                                                          |
| ----------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Anthropic Ireland, Limited, with Anthropic, PBC (USA) | Processor (Commercial Terms, DPA)              | the messages, the chat so far, the person's context; nudge and key-point prompts                                                                            | stored in the USA; requests routed to the USA, Europe, Asia or Australia; SCCs (Modules 2 and 3)   |
| Supabase Inc.                                         | Processor until 2026-12-06; deleted that day   | everything Mira stored, and the sign-in users; from 2026-12-04 only a frozen copy                                                                           | Zurich (`eu-central-2`): Swiss adequacy decision; Supabase Inc.'s own access: its DPA (to confirm) |
| Vercel Inc.                                           | Processor until 2026-12-06; deleted that day   | every request (IP, user agent, URL) and messages in transit until 2026-12-04; the encrypted weekly backups until 2026-12-06                                 | functions in Frankfurt (`fra1`); company in the USA: DPF and SCCs                                  |
| Amazon Web Services EMEA SARL (hosting)               | Processor                                      | everything Mira stores, the sign-in users, every request (IP, user agent, URL), messages in transit; from 2026-12-06 the rate-limit keys                    | Frankfurt (`eu-central-1`); a US group: DPF and SCCs                                               |
| Amazon Web Services EMEA SARL (Amazon SES)            | Processor                                      | every Mira email (below); opens and clicks with IP and user agent                                                                                           | Frankfurt (`eu-central-1`); a US group: DPF and SCCs                                               |
| Resend Inc.                                           | Processor until 2026-12-05; closed 2026-12-06  | the Mira emails it sent before Amazon SES, with their opens and clicks                                                                                      | USA: SCCs                                                                                          |
| Upstash Inc.                                          | Processor until 2026-12-06; deleted that day   | rate-limit keys: IP address, email address, browser id                                                                                                      | region to confirm; SCCs in its DPA (to confirm)                                                    |
| Google Ireland Ltd. (Sign in with Google)             | Independent controller                         | the email address it confirms, and that the person signed in to the "Mira" client                                                                           | USA: DPF                                                                                           |
| PostHog Inc.                                          | Processor                                      | events, autocapture and session recordings of everything on Mira's pages (M5)                                                                               | EU (Frankfurt); PostHog Inc. is in the DPF                                                         |
| Microsoft Ireland Operations Ltd. (Clarity)           | Independent controller                         | recordings and heatmaps of everything on Mira's pages, without consent (M5)                                                                                 | USA: DPF                                                                                           |
| Google Ireland Ltd. (Analytics, Tag Manager)          | Processor                                      | page views and events; identifiers only with cookie consent                                                                                                 | USA: DPF                                                                                           |
| Google Ireland Ltd. (Ads)                             | Independent controller                         | its tag runs on Mira's pages and may set `_gcl_au` before the banner is answered                                                                            | USA: DPF                                                                                           |
| Eleven Labs Inc. (ElevenLabs, from 2026-11-30)        | Processor (its Terms with the DPA, self-serve) | the text of Mira's replies, a sentence at a time, and their language, for signed-in adults who use Talk or Read aloud; never the person's voice or messages | USA: DPF and SCCs (its DPA, 8 Apr 2026); each clip deleted from the account's history once sent    |
| Hugging Face, Inc.                                    | Hosts the on-device voice's files (Phonon)     | the browser's IP address and user agent when it downloads them (English, when ElevenLabs' voice isn't used)                                                 | USA: a direct download by the browser (§6: self-host to remove it)                                 |

Weekly sessions add no recipient: Amazon SES sends their emails (the address, and the invite with
the session's day, time and zone). A calendar the person adds the session to (from the invite, the
download or the Google Calendar link) keeps that entry under its provider's own terms.

**The person's context sent to Anthropic**: the coaching style and, for account holders, name,
gender, country, reply language, the goals on the go with this week's ticks and the weekly
session's slot; only with their switches, the LoveIQ result, the journal's last 7 days (the notes
only with the second switch), each self-check's latest band from the last 90 days and whether
that mood check's question 9 was above "Not at all". When a weekly session opens, the last
remembered chat goes too, never one that held a crisis in the last 14 days; when a voice session
ends, its words go once more, to write its key points.

**Every Mira email goes through Amazon SES** (through Resend before 2026-12-05): sign-in codes and
change-of-email codes, nudges, weekly-session invites, changes and reminders, journal reminders,
the note to the old address after a change of email and the note to the account when a passkey is
added. Open and click tracking is on (§6), so Amazon SES records each email's delivery, opens and
clicked links with the IP address and user agent.

**The team's data tool**: Jarvis's live-data tool (`query_product_data`, `app/api/mcp/route.ts`),
open to staff only, reads the production database with the service role, and its answers go into
the staff member's Claude conversation (Anthropic). It masks columns by name (email addresses,
gender, display names and the self-checks' `answers` among them) but does not leave out the
`mira_*` tables, so chat words (`mira_message.content`), goal words, journal notes and ratings,
voice key points and names (`mira_user.name`) can currently be read through it. Whether to leave
`mira_*` out, as the team export does (R3.8), is an open decision for Eman (7.9, point 7).

Google's roles are Google's own list: Analytics and Tag Manager are processor services, Google Ads a
controller service ([business.safety.google/adsservices](https://business.safety.google/adsservices/)).

**Anthropic, as its own pages state it (read 2026-11-20):**

- **Contract partner**: "'Anthropic' means Anthropic Ireland, Limited if Customer resides in the
  European Economic Area ('EEA'), Switzerland or UK, and Anthropic, PBC if Customer resides
  anywhere else" ([Commercial Terms](https://www.anthropic.com/legal/commercial-terms), effective
  2025-06-17). Our company is in Germany, so the partner should be Anthropic Ireland, Limited (to
  confirm: the billing country of the organization that holds `MIRA_LLM_KEY`).
- **No training**: "Anthropic may not train models on Customer Content from Services" (same terms).
- **Role and transfers**: "Customer is the controller and Anthropic is Customer's processor"; the
  EU SCCs, Module Two (controller to processor) and Module Three (processor to processor), are
  incorporated and deemed executed, with a UK and a Swiss addendum
  ([DPA](https://www.anthropic.com/legal/data-processing-addendum), effective 2025-02-24). The
  DPA's description of processing lists special categories of personal data as "None", while Mira
  sends Art. 9 data (to raise with Anthropic). Anthropic's pages name no EU–US Data Privacy
  Framework certification (to confirm on the DPF list). Its list of subprocessors
  (trust.anthropic.com/subprocessors) only renders with scripts and was not read (to confirm).
- **Retention**: "we automatically delete inputs and outputs on our backend within 30 days of
  receipt or generation", except under a zero data retention agreement (none is recorded for Mira's
  workspace: to confirm), where the law requires it, or to enforce the Usage Policy: for a chat its
  automated trust and safety systems flag, inputs and outputs are kept for up to 2 years and the
  classification scores for up to 7 years
  ([privacy center](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data),
  dated 2026-07-01). The 30-day retention required for "covered models" (Mythos-class) does not
  apply to Sonnet or Haiku
  ([covered models](https://privacy.claude.com/en/articles/15425996-data-retention-practices-for-covered-models)).
- **Location**: "By default, we may route customer traffic to select countries in the US, Europe,
  Asia and Australia ... Note that data is stored in the US"
  ([privacy center](https://privacy.claude.com/en/articles/7996890-where-are-your-servers-located-do-you-host-your-models-on-eu-servers),
  dated 2026-06-15). The API's `inference_geo` offers `global` (the default) or `us` only, and a
  workspace's data stays in the US ([data residency](https://platform.claude.com/docs/en/manage-claude/data-residency)).
  Anthropic's own API has no EU option; Eman decided on 19 Nov 2026 to use it anyway (Mira's
  AGENT_README).

### 7.4 Necessity and proportionality

- **Lawful basis** per purpose: [LAWFUL_BASIS.md](LAWFUL_BASIS.md) A16 to A19 and A21 to A26.
  Coaching rests on explicit consent (Art. 6(1)(a), 9(2)(a)): a required tick before a first
  message without an account ("I'm 18 or older, and I agree that Mira may process what I share
  about my sex life and health to coach me, and to count, without my words, how Mira is used and
  whether she helps. Mira keeps our conversation, to coach me and so her team can read it to
  improve her. Our analytics tools also see what I type.", version `mira-2026-11-24`, which added
  its second sentence), or at sign-up a required "Mira may process what I share about my sex life
  and health to coach me, and to count, without my words, how Mira is used and whether she
  helps". The wording's version is stored with each consent, and with each chat kept without an
  account (only the current version's are kept).
- **Purpose limitation**: chats are used for coaching and, for chats kept without an account,
  read by the team to improve Mira (2026-11-24), never for advertising. We do not train models on
  them, and Anthropic may not.
- **Data minimisation**: Mira works without an account (one message, then a free account; a crisis
  message is always answered). The profile asks for little. An account's chats are stored only
  while memory is on, and a chat without an account only after the tick that names keeping it.
  The test result is used only on opt-in, off by default. A rating keeps the thumbs only. The
  labels and the log of steps hold ids, never words. The model gets the latest 24 turns. Prompts
  and chats are never logged. Nudge subjects are neutral, the inbox preview line is hidden, and a
  nudge's words live only in the chat. Ops alerts carry counts only. Team browsers are left out of
  the statistics.
- **Storage limitation**: §7.6.
- **Accuracy**: people change their profile and settings themselves.
- **Transparency**: the consent ticks link to Mira's notice, which has a recipients table; the
  privacy policy covers Mira in §3.5, §5, §6, §7 and §9.
- **Rights**: chats and the account can be deleted in Settings; data requests (access, copy,
  deletion) cover all Mira data, from 2026-11-22 also passkeys (ids, labels, public keys), devices
  and a pending change of email (never a code's hash or a challenge); the DPO is named in both
  notices. From 2026-11-23 a copy leaves out what a browser did before signing in, which on a
  shared browser can be someone else's (Art. 15(4)); the export's note says so, and the chat
  carried into the account at sign-in is the account's own and included. From 2026-11-24 the
  chats kept without an account are left out the same way, unless one came into the account;
  without an account, "Delete this chat" on the chat page deletes every chat kept from that
  browser, and the notice says an email request can't be matched to a browser's chat (Art.
  11(2)). The staff data-subject tool (`features/admin/server/data-subject.ts`) exports the
  weekly session's `mira_session_slot` and `mira_session_reminder` rows and erases them with the
  account (by cascade); a weekly session is changed, its reminders paused or the session cancelled
  in Settings, and every session email has a stop link.
- **Alternatives**: EU-only processing (Claude on Google Cloud or Amazon Bedrock in the EU) was
  asked for on Sanjin's coach board; Anthropic's own API was chosen on 19 Nov 2026. Revisit before
  Mira leaves the beta.

### 7.5 Risks and measures

#### M1 — Disclosure of what people tell Mira (HIGH before, LOW–MEDIUM after)

A breach, a wrong sign-in or an inbox read by someone else would reveal intimate and health
details.

- **Measures**: tables readable by the service role only (RLS), no database access from the
  browser, TLS, encryption at rest; sign-in by a code that works once for an hour, with 25 guesses
  reserved before each check and limits per address and network, or by Google (trusted only for
  Gmail and Workspace addresses, never for `admin_users`); Mira's own sign-in cookie; neutral
  sender and subject on every email and a hidden neutral preview line; backups encrypted and kept
  30 days; nothing logs the conversation.
- **Staff access**: AP's Mira pages show counts and ids, and the words of ratings waiting for
  approval (7.14); Jarvis's live-data tool can currently read the `mira_*` tables, chat words
  included (7.3, "The team's data tool"), an open decision for Eman (7.9, point 7). From
  2026-11-24 that includes chats kept without an account, which the team reads to improve Mira
  under that chat's consent.
- **Residual**: low to medium.

#### M2 — Minors (HIGH before, MEDIUM after)

- **Measures**: an 18+ tick before the first message and at sign-up; the terms of use require 18+.
  Anyone who says they are under 18 is stopped for good on that account or browser
  (`server/minor.ts`): a browser chat is cleared, with every chat Mira kept from that browser
  (2026-11-24), and nothing more is kept from it; the account's nudges go off, its reply language
  and display choices are cleared, and its saved chats, goals, journal, self-check and body check
  results (with the account's earlier counts of the mood check's support lines), voice sessions,
  rating and words, passkeys, weekly session (without any email), "Notify me" requests and the
  finder's outcome, and a pending change of email are deleted. From then on Settings refuses
  changes and Mira's feature routes refuse the account (403), except deleting goals, taking back a
  rating and signing devices out; no reminder job emails it.
- **Residual**: medium. Age is self-declared; there is no age verification.

#### M3 — Crises: suicide, self-harm, abuse (HIGH before, MEDIUM after)

- **Measures**: a plain crisis message gets a fixed reply and support lines without a model call,
  and is never stopped by any limit; the model ends a reply with `[[CRISIS]]` when a stop rail
  fires, which opens the support panel; support lines for nine countries, checked on 2026-11-20
  (re-check by 2027-02-20); no nudge, journal reminder or weekly-session reminder for 14 days
  after a crisis, and a weekly session never opens with a chat that held a crisis in the last 14
  days; a mood check whose question 9 was above "Not at all" starts the same 14 days for nudges
  and journal reminders (7.16, S2). Mira replies in the language the person writes in, or one they choose in Settings (from
  2026-11-21); the languages offered are only those whose crisis words the fixed check reads, and
  the fixed crisis reply, the under-18 message and the support lines stay in English.
- **Residual**: medium. Keyword and model detection can miss a crisis. A message in a language the
  fixed check doesn't read relies on the model's marker alone, as before.

#### M4 — Wrong or harmful model output (HIGH before, MEDIUM after)

- **Measures**: Sanjin's rules and safety rails in the instructions, research only from the
  evidence cards, replies of at most 250 words, a referral marker, "not therapy" on every page and
  in the terms, the beta label, a fallback model, and ratings and feedback read by the team.
- **Residual**: medium.

#### M5 — Analytics see the chat and every other Mira screen (HIGH, owner's accepted risk)

PostHog and Microsoft Clarity record Mira's pages unmasked, including everything shown on them:
the chat, goals, the journal, voice captions and sessions with their key points, the finder and
the picks, a rating's words, and the self-checks' answers and results. Google's tags and
our own cookie banner load too. Clarity runs without consent site-wide (owner decision 2026-08-10), and
Microsoft is an independent controller in the USA with no per-person deletion.

- **Measures**: disclosure only: the chat consent says "Our analytics tools also see what I type",
  the goals page, the journal's settings and the note before a first self-check say the tools see
  those screens, and Mira's notice lists what they see. PostHog is a processor in the EU.
- **Why it stays high**: Art. 9 content reaches an independent controller in the USA. The basis the
  privacy policy states for this measurement, legitimate interest (§7.4), is not an Art. 9(2)
  condition, and the explicit consent's purpose is coaching, so whether the sentence inside it
  covers analytics is doubtful.
- **What would lower it** (not taken, by owner decision): mask the chat in both tools
  (`data-clarity-mask`, PostHog's `ph-no-capture`), or not load them on `/mira`.
- **Since 2026-11-22, the self-checks too** (§7.16, S3): PostHog and Clarity also record the
  answers and results of the anxiety, mood and loneliness checks, health data under Art. 9, on
  the same basis the privacy policy states (legitimate interest, §7.4), which is not an Art. 9(2)
  condition. Mira's notice says so. By Eman's decision nothing on Mira's pages is masked, the
  self-checks and the journal included (7.7, item 1).

#### M6 — Transfers to the USA (MEDIUM)

- **Measures**: Anthropic as a processor under SCCs, deleting within 30 days and not training on
  the data; the context sent is minimal. AWS (hosting and Amazon SES) in Frankfurt, its US group
  under the DPF and SCCs; Resend under SCCs until 2026-12-05; Vercel under the DPF until
  2026-12-06; Google, Microsoft and PostHog under the DPF.
- **Residual**: medium. US authorities' access remains possible. Sex and health topics may trip
  Anthropic's trust and safety classifiers more often than other chats, and a flagged chat is kept
  for up to 2 years.

#### M7 — Email open tracking on nudges (owner's accepted risk)

- **Measures**: the open image is on for the whole sending domain (owner decision 2026-10-14, §6);
  our record keeps the nudge id and times only; disclosed in the privacy policy §7.3 and Mira's
  notice; images off stop it. Since 22 Nov 2026 Mira's emails (nudges, session emails, the journal
  reminder) also load Mira's portrait, and in mail apps that read web fonts the site's own fonts,
  from loveiq.org: no third party, nothing recorded beyond the server's request log, and images off
  stop these too.
- **Residual**: low to medium. Whether the open image needs consent under §25 TDDDG has not been
  reviewed by a lawyer.

#### M8 — Nudges on by default (owner's accepted risk)

- **Measures**: said on the sign-up's "About you" step, in Mira's notice and the terms, and in every
  nudge ("Daily nudges from Mira come with your free account"); at most one a day; a one-click
  stop in every email and in Settings, and a pause after signing in from the email's link (from
  2026-11-23 a link alone only stops); none while chatting, for 14 days after a crisis
  or a mood check that showed support lines (7.16, S2), to suppressed addresses or without
  remembered chats.
- **Residual**: medium. Whether a nudge counts as advertising that needs prior consent (§7 UWG) has
  not been reviewed by a lawyer.

#### M9 — Other, LOW

- **The LoveIQ result**: opt-in, off by default, matched only on the confirmed email.
- **One login with staff and Jarvis**: admin routes check `admin_users`, Jarvis checks its members,
  and no table grants the `authenticated` role anything; deleting a Mira account keeps only a staff
  or Jarvis login.
- **People named in chats**: no profile is built about them; their mention goes with the chat.
- **Sign in with Google**: Google learns that the person signed in to Mira; it is optional.

#### M10 — Account takeover through sign-in (MEDIUM before, LOW after; from 2026-11-22)

Passkeys, signed-in devices and a change of email add ways in and out of an account whose chats
are Art. 9 data.

- **Passkeys** are Mira's own WebAuthn relying party (not Supabase's project-wide passkeys, which
  any session in the shared project could use to add a way into the admin panel or Jarvis). The
  relying party and origin are each site's own; a challenge is single use, lives 5 minutes and is
  bound to the browser (httpOnly cookie) and, for a new passkey, to the account; user verification
  is required; the signature counter may only move forward. A passkey sign-in makes the same
  session an emailed code makes, never for `admin_users`.
- **A device left signed in** (a shared computer, a stolen cookie) can't add a passkey or change
  the address: both need a sign-in from the last 15 minutes. The person sees every signed-in device
  with its approximate city and can sign out one or all; Mira honours only sessions its own sign-in
  recorded, on every request, so signing out takes effect at once and a session minted elsewhere in
  the shared project is refused.
- **A change of email** needs an 8-digit code sent to the new address (an hour, 5 guesses, rate
  limited like sign-in codes, suppression-aware), never reveals whether an address has an account
  before the code proves it is the person's, and tells the old address. Staff and Jarvis logins
  can't be changed or moved onto.
- **Under 18**: the stop also deletes the account's passkeys, and none can be added again.
- **Residual**: Supabase Auth (run by us) keeps a signed-out device's refresh token until that device next calls
  Mira (then Mira ends it); it opens nothing in Mira, and no table grants the `authenticated` role
  anything. The device city is approximate, from CloudFront's geo lookup at sign-in.

### 7.6 Retention

- Without an account: the browser's copy until a new chat or clearing site data. From 2026-11-24
  Mira's copy too (`mira_chat` with an `anon_id`, kept only under the consent that names it):
  until "Delete this chat" (every chat kept from that browser), a sign-up (moved into the
  account, or deleted when it keeps no chats or the sign-in is refused as under 18), an under-18
  stop, or 12 months after its last message (`app/api/cron/mira-memory`, daily, the same run as
  account chats; the purge cron stays off).
- Saved chats: until deleted in Settings, with the account, or 12 months after the person's last
  message (`mira_forget_old_memory`, daily). With "Remember our conversations" off, no new chats
  are saved; earlier ones stay until deleted or the 12-month limit.
- Account, profile, nudge records: until the account is deleted. Body checks: until deleted in
  Settings with the check results (22 Nov 2026), or with the account.
- Self-check answers: until deleted in Settings ("Delete my check results"), with the account, or
  at an under-18 stop. A check not yet finished stays in that browser tab for up to a day.
- Weekly session: until cancelled (the cancellation email takes it out of the calendar), the
  account is deleted, or Mira stops the account as under 18; its reminder records go with it.
- `mira_event`: 12 months; deleting the account removes any words and unlinks the rest.
- Sign-in codes: deleted when used, otherwise after a day. Sign-ins that never finished sign-up:
  24 hours.
- Passkeys: until removed in Settings, the account is deleted, or Mira stops the person as under 18. Signed-in devices: until signed out, or 90 days after last seen (then that device signs in
  again). A change of email waiting for its code: deleted when used, otherwise after a day. Passkey
  challenges: deleted when checked, otherwise by the next daily run (they expire after 5 minutes).
- Backups: RDS point-in-time restore (prod 14 days) and the weekly copy for 30 days
  ([DISASTER_RECOVERY.md](../runbooks/DISASTER_RECOVERY.md)).
- Rate-limit counters: expire by themselves, within 30 days at most.
- Anthropic: 30 days; flagged chats up to 2 years, classification scores up to 7 years.
- ElevenLabs (from 2026-11-30): each clip, its text and sound, deleted from the account's history once sent (`forget` in `app/api/mira/voice/speak`); its backups keep a deleted clip for up to 30 days, and its debugging and moderation logs may keep data about a generation (zero retention is Enterprise only).
- Analytics: per tool (PostHog session recordings 30 days; Clarity recordings 30 days, heatmaps and
  marked or sampled recordings up to 9 months).

### 7.7 The owner's accepted risks

Recorded as owner decisions, not as risks this assessment found acceptable on its own:

1. **Analytics on Mira's pages stay as they are** (M5), including Microsoft Clarity without consent
   (owner decision of 2026-08-10, kept for Mira on 2026-11-20). The chat is not masked in Clarity
   or PostHog either (owner decision of 2026-11-21), so the Berlin Commissioner is consulted before
   Mira is promoted (7.10, condition 1). Nothing else on Mira's pages is masked either, by the
   same decision: goals, the journal, voice sessions, the finder, ratings and the self-checks'
   answers and results (7.16, S3) included.
2. **Nudges on by default** for new accounts (M8).
3. **Nudge open tracking** (M7).
4. **Mira stays on Eman's own Anthropic organization** ("Eman's Individual Org") and its keys, not
   a company account (owner decision of 2026-11-21). Who the contract is with is still to confirm
   (7.9 point 1).
5. **Anthropic's DPA as it is** (owner decision of 2026-11-21): Mira keeps calling Anthropic's API
   under its standard DPA, although Schedule 1 (B.3) lists no special categories and Mira sends
   Art. 9 data. Not chosen: asking Anthropic for a signed change, and moving the model calls to
   Google Cloud (Vertex AI) or AWS Bedrock in the EU, whose contracts cover such data but where the
   Team plan's monthly API credits do not apply. This does not follow the DPO's condition 2 (7.10).

### 7.8 Residual risk

Overall medium, with M5 high. Where a DPIA shows a high risk that the controller does not reduce,
Art. 36(1) GDPR requires consulting the supervisory authority (for us, the Berlin Commissioner for
Data Protection and Freedom of Information) before that processing continues. The DPO's opinion
below should say whether M5 is high after the measures. If it is, the choice is to consult or to
take one of the M5 measures.

### 7.9 Open points

1. **Anthropic**: confirm the contract partner (Anthropic Ireland, Limited for an organization in
   Germany) and that no zero data retention agreement exists; check the DPF list and the list of
   subprocessors. The DPA's "special categories: None" (Schedule 1, B.3) stays as it is (7.7,
   item 5).
2. **Supabase and Upstash**: retired on 6 Dec 2026, their projects and databases deleted, so no
   transfer continues. Still to confirm for the record: the SCCs for Supabase Inc.'s own access and
   Upstash's region while they held the data.
3. **Consent scope**: resolved 20 Nov 2026: the consent now names counting "without my words, how
   Mira is used and whether she helps" (labels, body check comparisons), within version
   `mira-2026-11-21`, which had not shipped yet.
4. **The DPO**: registered with the Berlin authority (Art. 37(7)), confirmed by Marcus on
   2026-11-21. Still to check, Art. 38(6): Eman also leads engineering and decides how Mira
   processes data, a role the Article 29 Working Party's DPO guidelines (WP243 rev.01) name as a
   typical conflict of interest.
5. **§25 TDDDG**: the browser id cookie is needed for the free limit but also links anonymous
   statistics; the nudge open image (M7).
6. **§7 UWG**: nudges on by default (M8).
7. **The team's data tool**: Jarvis's live-data tool can read the `mira_*` tables (7.3). For Eman
   to decide: leave them out, as the team export does, or keep them readable to staff.
8. **Chats kept without an account** (2026-11-24, staging only until confirmed): the DPO and
   Sanjin to confirm the tick's new sentence and its version, that the team reading such chats to
   improve Mira fits the consent and the notice, how a request without an account is answered
   (Art. 11(2): the notice points to "Delete this chat"), the 12 months counted per chat, and that
   deleting an account leaves the chats its browsers kept without carrying them unlinked rather than deleting them.
   Also known: a chat kept from a browser whose cookies were later cleared can't be reached from the chat any more,
   so only the 12-month limit deletes it; after "New chat", an earlier kept chat goes with the next kept chat's
   "Delete this chat".

### 7.10 DPO's opinion (Art. 35(2))

Eman Čičkušić, data protection officer:

- [ ] I agree with this assessment.
- [x] I agree on these conditions:
  1. M5 is still high after the measures, so Art. 36(1) applies: mask the chat in Clarity and
     PostHog (or don't load them on `/mira`), or consult the Berlin Commissioner. Until one of
     these is done, Mira is not promoted.
  2. Anthropic's DPA lists no special categories (Schedule 1, B.3), while Mira sends Art. 9 data.
     Before Mira is promoted, get that covered in writing, or move the model calls to a provider
     whose contract covers it.
  3. The other open points in 7.9 are settled by the review in 7.11.
- [ ] I disagree, because: …

Date: 2026-11-21

The controller's answer to the conditions, 2026-11-21 (advice that is not followed is written down
with its reasons, WP243 rev.01, 4.2):

1. Condition 1: the chat stays visible to Clarity and PostHog (7.7, item 1). M5 therefore stays
   high, and the Berlin Commissioner is consulted under Art. 36(1) before Mira is promoted.
2. Condition 2: not followed (7.7, item 5). Anthropic's DPA does not exclude special categories and
   leaves the categories of data subjects and personal data to the customer (Schedule 1, B.1 and
   B.2). A signed change is unlikely for an organization of our size, and the providers whose
   contracts name such data are cloud platforms where the Team plan's monthly API credits do not
   apply. The residual risk is accepted and looked at again in the review (7.11).
3. Condition 3: as the DPO set it.

### 7.11 Review

By 2027-02-20 (with the crisis-line re-check), and earlier when Mira's data, recipients, model or
consent wording change, or before Mira leaves the beta.

### 7.12 Coaches, suggestions and search (from 2026-11-22)

What changed (`features/mira/content/coaches.ts`, `features/mira/ui/coaches`,
`app/api/mira/coaches`): a coaches page listing Mira and five coaches who are not live yet, "Notify
me" for each of them, a two-question "Find my challenge", "Picked for you" and "Your coaches" on
Home, a search on Home, and "Ask Mira about this" after each of the guide's practices.

- **New processing**: a chat's topic label (`chat_topic`, already kept to count topics) is now also
  used to coach the person: Home suggests guide practices, and sometimes a coach, from it. Only
  rows written under the account (`user_id`) are read, never a browser id's, because a browser can
  be shared and another person's topics must not shape the account's picks. Nothing is used while
  "Remember our conversations" is off, and nothing from before the person's last "Delete all
  chats". The suggestions show only on the person's Home page.
- **New labels in `mira_event`**, ids and numbers only: which coach a "Notify me" was for
  (`notify_me`), which coach the finder suggested (`finder_done`, never the answers), the coaches
  page and finder opened, picks shown and tapped, which practice a chat was opened from
  (`guide_ask`), and searches that found nothing (`search_empty`, never the words; the search runs
  in the browser). A "Notify me" or a finder outcome says which sex-related challenge the person
  is interested in, so it is Art. 9 data, like the topic labels.
- **Analytics**: PostHog and Clarity see these screens (M5): the roster, the finder's questions
  and taps, the picks and Home's search, as they show on the page.
- **Basis**: the A16 consent, as for Mira's other labels (LAWFUL_BASIS A21).
- **Measures**: "Notify me" needs an account (there is no one to tell otherwise); the route lets in
  only the listed ids and numbers, so no words can reach the log; someone stopped as under 18 is
  refused (403) and their "Notify me" requests and the finder's outcome are deleted
  (`stopForMinor`), so no one under 18 is told a coach for sex is ready; no new table, so data
  requests and account deletion cover these rows as all of `mira_event`.
- **Retention**: 12 months, as `mira_event` (7.6). A "Notify me" request older than that is gone,
  so nobody is told about a coach a year after asking. The finder's outcome is kept as long; it
  shows the challenge the person picked.
- **Risk**: LOW after the measures. Who is told when a coach is ready, how and by whom, is to be
  decided before the first such email (7.9).
- **Open**: the system prompt lets Mira name only Jonas and Ana as coming soon; the coaches page
  names five. Whether Mira may name the other three is Sanjin's call.

### 7.13 Challenges & goals (added 2026-11-22, before release)

A signed-in person can keep a few small goals (at most five on the go) in their own words, with an
optional number of days a week, tick the days they do one, and see the last 8 weeks. Mira can offer
a goal in a reply (`[[GOAL:…]]`, shown as "Add as a goal"), and while the person chats she is given
their goals on the go with this week's ticks, so she can check in at most once a chat. How it works:
[`features/mira/AGENT_README.md`](../../features/mira/AGENT_README.md), "Challenges & goals".

- **Data (Art. 9)**: each goal's words (often about sex), the days a week, whether it came from
  Mira's suggestion, put away or done, and one row per day ticked, the day in the person's time
  zone (`mira_goal`, `mira_goal_log`). Account holders only: an anonymous visitor's "Add as a goal"
  leads to sign-up and sends nothing.
- **Purpose and basis**: coaching (purpose 1), under the same explicit consent as the chat (A16;
  [LAWFUL_BASIS.md](LAWFUL_BASIS.md) A22). Counting goals is purpose 4, by ids and numbers only
  (`goal_suggested`, `goal_set`, `goal_logged`, `goal_completed`, `goal_archived`, `goal_deleted`,
  `goals_deleted`); AP's Goals card reads the tables by ids and times, never a goal's words.
- **Recipients**: Anthropic gets the goals on the go with each message of a signed-in person, as
  part of the person's context (7.3). PostHog and Clarity see goals as they show on the goals page
  and on Home (M5, the owner's accepted risk, 7.7 item 1). `mira_*` tables stay out of the team's
  data export (R3.8), but Jarvis's live-data tool can read the goals' words (7.3).
- **Minors (M2)**: the under-18 stop deletes the account's goals with its chats, and such an account
  or browser can no longer see, add, change or tick goals; deleting them always works.
- **Rights**: one goal or all of them can be deleted on the goals page, with their ticks; deleting
  the account deletes them (cascade); the data-request tool exports and erases both tables (§4).
- **Retention**: until deleted on the goals page or with the account.
- **Risks and measures**: a goal can be as sensitive as a chat message, so it has the chats'
  protections (service role only, RLS on, every query scoped to the account, a tick tied to its own
  goal by the database, no words in the log). A coach that nags or shames would do harm: Mira's
  instructions allow one check-in a chat, celebrate what was done and never call a week missed, and
  the screens show a quiet week only as an empty bar while the total keeps growing.
- **Open points**: (1) unlike saved chats, goals have no 12-month limit: forget goals with no
  activity for 12 months in `mira_forget_old_memory`, or decide that they stay with the account;
  (2) Jarvis's live-data tool (`query_product_data`, `app/api/mcp/route.ts`) masks columns by name
  but does not leave out `mira_*` tables, so `mira_goal.text` can be read through it, as the chats
  can: whether to leave `mira_*` out, as the team export does, is Eman's decision (7.9, point 7).

### 7.14 Ratings and quotes (from 2026-11-22, to be checked by Eman)

**What**: a signed-in person who has talked with Mira (at least 3 messages of their own) may rate
her from 1 to 5 at any time in Settings › Your rating and, only with a separate tick, give one
sentence for others, shown with the first name or initials and the optional age range they choose
(no photos). Mira also asks at a good moment in the chat (a 9 or 10 on the recommend question, or
the third thumbs-up in one chat; never in a chat with a crisis, after an under-18 stop, a referral
or the body check, at most once in 30 days per browser), so ratings are not collected only after
good moments. Every rating counts in the average, high or low. Mira's pages show the average, how
many people rated and one approved quote a day, whatever its stars, only once 20 different people
who have talked with Mira and are not the team's or under 18 have rated and a quote is approved
(`features/mira/reviews.ts`). Code, table and checks: `features/mira/AGENT_README.md`, "Ratings
and quotes".

**Data**: `mira_review`, one row per account: the stars and where they were given (Settings or the
ask); with the tick, the words, the name and age range, the consent's wording version and time, the
review status and which staff address decided; for a quote not shown or taken down, the reason
(one of four); whether it came from a team browser. Before taking a rating the server counts up to
3 of the account's own messages (`mira_message` through its chats, or the `message_sent` events
when "Remember our conversations" is off); it reads no words for it and keeps no count. Events
`review_prompt_shown`, `review_prompt_not_now`, `review_given` (whether words came with it) and
`review_withdrawn`, never stars or words.

**Basis**: the stars, counted into an average shown without names, and the message count that
admits them: (f) legitimate interest (honest ratings for visitors, one real user per rating). The
words, name and age range, which may reveal the person's sex life or health: (a) explicit consent
with Art. 9(2)(a), a separate box the person ticks themselves ("I agree that Mira's pages may show
these words publicly, with the name and age range above. Our team reads them first and may take
out a detail that could identify someone, marked […]; nothing else is changed. I can take this
back in Settings at any time."), version `mira-review-2026-11-22` stored with the words
([LAWFUL_BASIS.md](LAWFUL_BASIS.md) A23).

**Recipients**: anyone who opens Mira's pages, for approved words (publication); staff with AP
access read the words waiting for approval.

**Risks and measures** (M11 to M14; M10 is the account takeover measure in §7.5)

- **M11, someone identified from published words (MEDIUM before, LOW after)**: one sentence, a
  first name or initials and an age range only; every quote read by staff before it shows; the only
  edit allowed is replacing an identifying detail (at most three words, never a negation) with a
  visible […] (`redacted()` refuses anything else, in AP and on the server), and the writer sees
  both versions in Settings; rejecting deletes the words; the person can stop showing them or
  remove the rating in Settings, effective from the next page view (the cached figures are
  revalidated at once), and deleting the account or a data request does the same.
- **M12, fake, gated or selectively shown reviews (UWG §5b(3), Annex Nos. 23b, 23c)**: only
  accounts that have talked with Mira rate (at least 3 messages of their own, checked on the
  server, 403 otherwise), once each (unique per account), so 20 ratings need 20 verified accounts
  that each wrote to her; anyone who may rate can do so in Settings at any time, and every rating
  counts in the average, high or low; staff hold back or take down a quote only for one of four
  stated reasons (identifying details that can't be removed, harmful or abusive, not about Mira,
  spam or a duplicate), never because it is critical; the reason is stored and shown to the
  writer, and approved quotes of any star count take their turn; the team's accounts and browsers
  and under-18s never count; nothing shows below 20 people or without an approved quote; "How we
  check reviews", beside every rating and in the ask, says who can rate, when we ask, that every
  rating counts and the only grounds for removing a quote. No sample figures anywhere.
- **M13, minors**: an under-18 stop deletes the rating and words, even approved ones; Mira's rating
  routes refuse such an account (403), except taking back, which is never refused; the public
  figures leave such accounts out, from the next request even if the delete failed.
- **M14, pressure to rate**: rating is open in Settings without any ask; the ask comes once at a
  good moment, "Not now" respected for 30 days, never near a crisis, a referral or the body check,
  nothing withheld for not rating.

**Retention**: until the person takes it back or deletes the account; words not approved are
deleted when rejected, and the reason stays with the rating; events as `mira_event` (12 months).
**Residual risk**: low.

### 7.15 Talking to Mira by voice (2026-11-22)

Built on 2026-11-22 from Eman's brief for Mira's post-MVP features and Mark's boards "Main" (Talk)
and "Home" (session recordings). How it works: [`features/mira/AGENT_README.md`](../../features/mira/AGENT_README.md),
"Talking to Mira by voice". Mira's notice says it in its own section.

**What changes**

- Speech becomes text in the person's browser, never on our side: on the device where the browser
  can (Chrome's on-device recognition), else in the browser maker's own speech service (Apple's
  for Safari; Google's for Chrome without on-device support). The text goes to `/api/mira/chat`
  like a typed message, through the same consent, crisis rails, minor stop, limits and sign-up
  card. No audio reaches us or Anthropic, and none is stored. Talk listens in the language chosen
  for Mira's replies, else the browser's language.
- Before the first Talk, an explicit tick: "I agree that my browser's speech service (for example
  Apple's or Google's) hears what I say to Mira, under that company's terms, possibly outside the
  EU." The agreement is logged as `voice_notice_agreed` with its wording version
  (`mira-voice-2026-11-22`).
- Mira's replies are read aloud only by a voice on the device (`localService`): an online voice
  would send her words, which reflect what the person said, to another company.
- With an account and memory on, a voice session is kept as words (`mira_voice_session`, migration
  20261122030000): its turns stay `mira_message` rows tagged with the session; the row adds the
  start, end, length, the words per side, the recognition mode and up to three key points that
  Anthropic's model writes under Mira's rules. Art. 9 data: the key points sum up what the person
  said about their sex life and body.
- KPI events `voice_session_ended` (seconds, mode, turns, kept, the session's id, the number of
  key points) and `voice_points_opened` (the session's id): ids and numbers, never words.
- The site's Permissions-Policy lets Mira's pages, and only them, use the microphone
  (`microphone=(self)` on `/mira` and `/mira/*`; `microphone=()` everywhere else).

**Recipients**: a browser maker's speech service, when used, works under the browser's own terms,
not on our instructions, so it can't be our processor. Anthropic (processor, 7.3) gets the
session's words a second time, to write the key points.

**Risks and measures**

- **V1, the browser maker hears the voice (MEDIUM)**: on-device first; the explicit tick before
  the first Talk names the service and says it may be outside the EU, and is logged with its
  wording version; Talk is not offered where no recognition exists.
  Residual: what Apple or Google keep of the audio is set by their terms, which we can't change,
  and Safari offers no way to ask for on-device recognition.
- **V2, key points are new sensitive data (MEDIUM before, LOW after)**: the same rules as her
  replies; none when the session holds a fixed stop message (crisis, refusal, under 18) or crisis
  words, and the model is told to answer NONE for a session where a stop rail fired, so a crisis
  it marked itself rests on that instruction; kept only with memory on; deleted with the
  session, the chat, the account, the 12-month forgetting and the under-18 stop
  (`deleteRecordings` in `stopForMinor`); staff data requests export `mira_voice_session` with the
  account (`features/admin/server/data-subject.ts`).
- **V3, captions and sessions on screen (as M5)**: PostHog and Clarity see these screens (M5):
  the words as they are spoken, like typed text, and the voice sessions' pages with their words
  and key points: no new kind of exposure, the same owner's accepted risk.
- **V4, someone nearby, or a misheard word (LOW)**: the caption shows what was heard before it is
  sent; Mute and End stay on screen; a pause or a tap sends; leaving the tab or opening a panel
  pauses the microphone; someone stopped as under 18 is refused on every voice route.

**Retention**: as the chat (7.6): the session and its words go with the chat or the account, at the
latest 12 months after the person's last message. Without an account, from 2026-11-24 a spoken
turn's words are kept in the chat like typed ones (7.6), without a voice session; of the session
itself nothing is kept beyond the events (the session's count and the voice tick's record, 12
months, as `mira_event`).

**Open**: (1) whether a browser maker's speech service must be named per browser in the notice
(it names Apple's and Google's as examples); (2) Android: whether Chrome reports its own voices as
on the device; where it does not, Mira answers in writing there.

### 7.16 Self-checks: anxiety, mood and loneliness (from 2026-11-22)

Assessed 2026-11-22 with the feature, before its release; to be checked by the DPO. How it works:
[`features/mira/AGENT_README.md`](../../features/mira/AGENT_README.md), "Self-checks".

**Intended purpose.** The self-checks let an adult with a Mira account reflect on how they have
been feeling, follow it over time and, if they choose, let Mira tailor her coaching on body
confidence to it. They are not intended to diagnose, screen for, prevent, monitor, predict, treat
or alleviate any disease, and they recommend no treatment. A result is said in plain words ("Your
answers suggest moderate anxiety over the last two weeks") with "It is not a diagnosis"; from each
scale's published point for further evaluation, the person is pointed to a doctor or therapist
and to the support lines.

**What is processed.** The answers to the GAD-7, the PHQ-9 and the Three-Item Loneliness Scale
with the date (`mira_check`), scored by the app, never by the browser, with a result's support
flag (the PHQ-9's question 9 above "Not at all", worked out from the stored answers); the switch
`mira_user.use_checks`, each change logged as `use_checks_set` with its wording version
(`mira-checks-2026-11-22`); events naming the check and whether it was a retake; a count of the
support panels the PHQ-9's question 9 opened, without any account or browser link (the
account's earlier rows of that count are deleted with "Delete my check results" and at an
under-18 stop); never answers, scores or bands in an event; an unfinished check's answers in the
browser tab's session storage for up to a day. All of it is health data (Art. 9).

**Lawful basis.** Explicit consent (Art. 6(1)(a), 9(2)(a)). The sign-up tick covers "what I share
about my sex life and health to coach me"; before a first check, a plain note says what is kept,
who sees it, that analytics tools see the screen and how to delete it, and starting confirms it
("By starting, you agree that we keep your answers this way"). Open point 1.

**Measures.** Signed-in accounts only; service-role tables; one result per scale and day, and a
retake only after 14 days (28 for loneliness); results shown to the person (and seen by the
analytics tools, S3), a change only as points higher or lower than last time; a result with the
support flag keeps the support lines at its top on every visit, and Home and Assessments show it
(for example "Minimal · support for you"); Mira sees each check's latest band from the last 90
days and, with the flag, that the person reported thoughts of being better off dead or of hurting
themselves in that check, never answers or scores, and only with `use_checks` (off by default);
she then checks in gently once a chat, offers the support lines and follows the crisis rail if
there is risk now; "Delete my check results" in Settings; deleted with the account
(cascade) and at an under-18 stop, after which the routes answer 403; included in a staff
data-subject export (`features/admin/server/data-subject.ts`, `mira_check`).

**Risks.**

- **S1, a result read as a diagnosis, or as reassurance (MEDIUM):** plain wording, "not a
  diagnosis" on every result and on the cards, the professional step from the published points;
  a change is shown only as how many points higher or lower than last time, never called a real
  change.
- **S2, thoughts of suicide or self-harm reported with no clinician to follow up (HIGH before,
  MEDIUM after):** any answer above "Not at all" on the PHQ-9's question 9 opens the support
  lines at once, the person's country first, with warm words and a way to Mira, whose crisis
  rails apply; the result keeps that support at its top. As with the chat, no person follows up.
  The panel's opening is counted for the weekly safety review, as a count only, never linked to
  an account or browser. Such a result starts 14 days without Mira's nudges and journal reminders,
  read from `mira_check`; deleting the results ends that early.
- **S3, analytics see the answers (HIGH; it extends M5):** PostHog and Microsoft Clarity record the
  check screens as they record the chat: every answer tapped, and the result with its band and
  score, which are Art. 9 health data, in session recordings and, for PostHog, in the taps it
  captures by itself. The basis the privacy policy states for these tools, legitimate interest
  (§7.4), is not an Art. 9(2) condition. Disclosed in the note before a first check and in Mira's
  notice. The option that would lower it: mark the check screens `ph-no-capture` (PostHog then drops
  the taps and blanks the screens in its replays) and `data-clarity-mask="true"` (Clarity masks
  them), or not load the two tools on `/mira/assessments`. Not taken: reducing analytics is Eman's
  decision alone, and by his decision nothing on Mira's pages is masked (7.7, item 1).
- **S4, bands reach Anthropic (as M6):** only with the switch on, the bands and the support flag
  only.

**Medical device question (EU MDR 2017/745), for the owner to decide.** Software its manufacturer
intends for the diagnosis, prevention, monitoring, prediction, prognosis, treatment or
alleviation of disease is a medical device (Art. 2(1)); the MDCG 2019-11 guidance counts software
that screens for a condition as diagnostic, and its Rule 11 would make such software class IIa or
higher. The GAD-7 and PHQ-9 were built to screen for and grade anxiety and depressive disorders,
so offering them with severity bands sits near that line. What keeps the self-checks outside it is
the intended purpose above, carried by every text: the product, its terms and its marketing must
never say the checks detect, screen for or monitor a condition. Recommendation: keep that purpose
in every text, never call the checks screenings or the bands diagnoses, and get a regulatory
opinion before Mira leaves the beta or before the checks are promoted.

**Licenses, read 2026-11-21.** GAD-7 and PHQ-9: "No permission required to reproduce, translate,
display or distribute" ([phqscreeners.com](https://www.phqscreeners.com/select-screener) and the
forms there). The Three-Item Loneliness Scale (Hughes et al. 2004): no license published by its
authors or the journal; the UCLA lab allows the full UCLA scale for non-profit research without
permission ([UCLA Loneliness Studies](https://peplau.psych.ucla.edu/loneliness)). The WHO-5 was not
used: WHO publishes it under CC BY-NC-SA 3.0 IGO (2024), so commercial use needs WHO's permission.

**Open points.**

1. Whether the sign-up consent and the note before a first check are specific enough for health
   questionnaires, or a tick of their own is wanted.
2. Permission to use the three-item loneliness scale in a commercial product.
3. **Settled by Eman's decision**: the owner's acceptance of M5 extends to the self-check answers
   and results in PostHog and Clarity (Art. 9 data in recordings, on a basis that is not an Art.
   9(2) condition): nothing on Mira's pages is masked (7.7, item 1), and the notice says the tools
   see the screens.
4. The regulatory opinion on the medical device question.

### 7.17 The daily journal (added 2026-11-22)

**What**: account holders can check in once a day: mood, body, closeness and energy, each rated 1
to 5 or skipped, and an optional one-line note (`mira_journal_entry`, one row per person and local
day). Health and sex-life data (Art. 9). Purposes: showing it back to the person (patterns, day by
day), and, only on their explicit choice, Mira's context in a chat; counting use without ratings or
words (AP › Mira's "Journal" card reads only who checked in on which day and today's settings).
A check-in that couldn't be saved because the sign-in was lost stays in the browser tab's session
storage for up to a day, kept for that account only, until the person signs back in (round 4).

**Basis**: the account's explicit consent (LAWFUL_BASIS A26). "Let Mira read my journal" is a
separate opt-in, off by default (the last 7 days' ratings join the person's context sent to
Anthropic, §7.3), and "Include my notes" a second one; `mira_user.journal_share_at` records the
latest choice, each change is logged as `journal_share_set`, and turning one off applies from the
next message. The reminder email is an opt-in with a one-click stop.

**Risks and measures**:

- **J1 Disclosure (MEDIUM)**: service-role-only table with RLS, every read and write scoped to
  the signed-in account; AP shows no entries (its Journal card reads days and settings only), but
  Jarvis's live-data tool can currently read them, ratings and notes included (7.3; Eman's
  decision, 7.9 point 7); PostHog and Clarity see these screens, as the chat (M5, the owner's
  accepted risk; nothing on Mira's pages is masked); emails never carry journal content, and the
  reminder's subject is neutral; its stop link carries a token of its own purpose
  (`journal-stop`) that opens nothing else.
- **J2 Model processing (MEDIUM)**: only after the opt-in, only 7 days, notes only after the
  second opt-in, and nothing is read from the table while it is off. Anthropic's terms as §7.3.
- **J3 Crisis (MEDIUM before, LOW after)**: a note with crisis words is kept and shows the chat's
  own support lines and crisis message (no model call), logged as `crisis_shown` with
  `from: "journal"`, so nudges and reminders wait 14 days.
- **J4 Minors**: every journal route refuses an account Mira stopped as under 18, and that stop
  deletes the journal and switches its sharing and reminder off.

**Rights**: entries or the whole journal can be deleted on the journal page or in Settings; data
requests export `mira_journal_entry` (`features/admin/server/data-subject.ts`) and erase it with
the account (ON DELETE CASCADE).

**Open points**:

1. Whether the sign-up consent ("to coach me") covers keeping a journal for the person's own view,
   or a short consent at the first check-in is wanted.
2. Retention: entries stay until deleted with no automatic limit, unlike the chats' 12 months
   after the last message (§7.6). To decide.
3. The DPO's review of this addition (§7.10).

## 8. The Libido Blueprint survey (staging, before launch)

Drafted 2026-12-19 from the code, updated 2026-12-29, before launch. The DPO's opinion is in 8.9.
How it works:
[`features/libido-blueprint/AGENT_README.md`](../../features/libido-blueprint/AGENT_README.md).
Nothing runs on production yet: its pages and routes answer 404 unless `LIBIDO_BLUEPRINT_ENABLED` is
`true`, and its tables are on staging only. It will live on the company's own site,
`https://appliedpsychometrics.org/libido-blueprint` (Eman, 2026-12-24); the same path on
`www.loveiq.org` forwards there. ROPA activity 32, [LAWFUL_BASIS.md](LAWFUL_BASIS.md) A28. The licensed questionnaires' wording and the report's texts stay out of this repo, so this
section names what is asked by topic only.

### 8.1 Why a DPIA is required

The survey asks adults about their sex life and about their mood, worry, stress and health (Art. 9
GDPR), scores the answers into a profile of the person, sends answers in the person's own words to
a language model during the survey, and sells the full report under an email address. That is
likely to result in a high risk (Art. 35(1)), as for the main survey and for Mira (§7.1).

### 8.2 Description of the processing

**Controller**: Applied Psychometrics UG (haftungsbeschränkt), as in §7.2. The survey, its consent
and its emails carry the Applied Psychometrics name.

**Purposes**

1. The report: the server scores the answers and shows the report on its private link, the free
   part first and the rest after payment (`server/reportView.ts`).
2. The payment that opens the full report: Stripe Checkout at a price the reader picks
   (`server/checkout.ts`, `server/confirm.ts`).
3. Mira's one follow-up question after each of the two free-text questions (AI.1, AI.2), written
   by Anthropic's model during the survey (`server/followUp.ts`). The survey says these answers are
   "Not scored and not in your report": they help the team understand what brings people here.
4. One paragraph per reason page of the paid report, written once by Anthropic's model after
   payment (`server/aiParagraphs.ts`).
5. Three emails, off until `LIBIDO_BLUEPRINT_EMAILS` is `true`: the private link after the survey, the
   confirmation when a payment opens the report (with the link again for the reader, without it for a
   buyer who paid under another address), and the retake reminder a reader asked for, on the day they
   chose (`server/emails.ts`; the last from a daily job, `/api/cron/libido-reminders`). The follow-ups
   are purpose 10.
6. Requests on the report's last pages (`libido_blueprint_request`): that reminder, "notify me" for a
   guide, and help finding a therapist. Nothing sends the "notify me" emails yet: they go when the
   guides are ready. The team looks for a therapist by hand (Mark, 2026-12-23): each request posts
   the person's name and email in the private Slack channel #expert-talks, and taking it back posts
   that too (`server/therapistRequest.ts`).
7. The newsletter switch and the State of Desire tick ("I am interested in the study. Email me a
   5€ off code."), kept with their wording's version. Each tick posts the person's email address in
   Slack, so Mark can send the code by hand (his decision, 2026-12-21). No newsletter goes out yet.
   Proposed on 2026-12-29 and off (`email_libido_sd`, `server/stateOfDesire.ts`): once that study is
   sold somewhere and its coupon exists, an email with a code of the person's own. It goes once per
   person, also after an unsubscribe, because they asked for it. Slack then gets the address only when
   that email can't go.
8. Research and published statistics, once what identifies the person is removed. Only the privacy
   policy says so (§5a): the consent screen no longer mentions it (Mark, 2026-12-23). No code does
   this yet (8.7).
9. Counting use: AP-Analytics' Libido Blueprint page, from our own tables: with the surveys and
   payments, how often the start page was opened, a survey started and each part of it reached, and
   on a report not paid for yet, that it was opened and its paywall and prices reached
   (`libido_blueprint_step`). The survey's steps carry what brought the visit: the link's
   `utm_source`, `utm_medium` and `utm_campaign`, or without a source the hostname of the site the
   link was on. The report's carry its survey's day and an id made from the report's link
   (`reportCounter`, `server/store.ts`): our tables hold neither the link nor the key it is made
   with, so on their own they can't lead from such a row to the answers. Someone who has the link or
   that key could, so it is pseudonymous, not anonymous, and an export and an erasure take these rows
   too. And the analytics tools in 8.3. On the company's site Google Analytics and Clarity
   wait for the visitor's yes in the cookie banner; PostHog records the survey and the report
   without it. It gets the answers too, and copies of our tables and of Stripe.
10. Follow-up emails, from Mark's boards of 2026-12-29: built and all off, each behind a switch of its
    own (`email_libido_i2`, `i3`, `i4`, `u2` to `u6`, `c2` to `c5`; `logic/journey.ts`). An
    hourly job (`/api/cron/libido-emails`, `server/journey.ts`) sends them to every reader, whatever they
    answered to "free Applied Psychometrics hints and insights" on the last screen. The email field
    there says that they come, that some have offers, and that each has a link that stops them.
    - A reader who doesn't buy gets up to eight in the week after the survey: what the full report
      opens, two about choosing a price, the rest of the report, a sample chapter, an invitation to a
      call with Mark and Marcus, "still yours", and the question what held them back.
    - A buyer gets up to four in the week after the payment: a way back into the report that was paid
      for, not the newest one, two that invite somebody else to take the test, and a request for a
      review on Trustpilot (8.7, 16). A buyer who got their money back or disputed the payment is asked
      for one too, because Trustpilot forbids choosing whom to ask.
    - Who gets one follows from time and the payment, never from an answer. No email says what a person
      answered or what their report found. One says how many minutes the survey took (`i3`), from the two
      times its row already holds.
    - Each has a one-click unsubscribe, which stops all of them and LoveIQ's marketing. A payment ends
      the offers. A bounce, a spam complaint, an erasure or a LoveIQ reader's restriction ends all of
      them.
    - Two in ten readers, drawn by the report's id, are left out of each new email but two, so we can
      see whether it sells anything.
    - What held them back: each of the eight answers is a link to a page of the report, whose script
      keeps the one that was tapped. Opening the link alone keeps nothing, since mail scanners open
      every link. The team reads the answers as counts, to improve the survey and the report.
    - AP's Emails page counts, per email, how many were sent, opened and clicked, and how many of their
      readers paid within 7 days: totals only.

**Data subjects**: adults (18+) who take the survey and give an email, those who pay for the full
report, and whoever opens a report by its link (8.3). An age under 18 ends the survey: our database
and the device keep nothing, PostHog what was tapped before it, under no name (LB7).

**Personal data**

- Art. 9 (sex life, health), as given, in `libido_blueprint_response.answers`: arousal, what turns
  the person on and off, and sexual desire (two licensed questionnaires, the SESII-W/M and the
  SDI-2); how desire is now and how it starts; worry about the body during sex; guilt and shame
  about desire; mood and worry over the last two weeks (the PHQ-2 and GAD-2 items) and stress over
  the last month (PSS-4); health and life factors that may affect desire, such as medicines,
  illness, hormones, sleep or alcohol; with a partner, the relationship and its tensions; the two
  free-text answers, with Mira's question and the answer to it; the closing questions (what they'd
  like to change, how much it matters, which help they'd choose, how they liked the survey).
- About the person: gender, age, whether they're in a relationship and for how long, and whether
  they have a regular sexual partner.
- Derived (Art. 9): the result the server computes (`result`: the desire profile, the mood, worry
  and stress scores with their flags, and more), the report built from it, and after payment the
  reason paragraphs (`ai`, with the model and the time).
- With the answers: the consent wording's version (`consent_version`, `libido-consent-2026-12-23`)
  and when "I agree" was pressed (`consent_at`); a sha256 of the report link's token, never the
  token, which our server makes from the row's id with a key that isn't in the database
  (`reportLink`), so that a later email can carry the link again; the report's rules version; `unlocked_at`; what brought the visit that finished the survey
  (`utm_source`, `utm_medium`, `utm_campaign`, as in purpose 9), so the team sees which ad's surveys
  are finished and paid; and for a retake, a link to the newest earlier report under the same email
  (`previous_response_id`).
- Apart from the answers (`libido_blueprint_contact`, one row per response): the email, trimmed and
  in lower case, never verified; an optional name; the newsletter switch with its wording's
  version; the State of Desire tick's time and wording version. Its `country` column is no longer
  filled (since 2026-12-19).
- Payments (`libido_blueprint_payment`): the Stripe session and payment intent ids, the price
  picked and the amount paid, the status, a staff flag and when it was paid. No email or card
  details: Stripe has those. Each Stripe webhook's own object is kept in `payment_webhook_event`,
  with the buyer's details in it.
- Requests (`libido_blueprint_request`): the kind, the reminder's day, when each was made or
  cancelled, and when the reminder's email went. Proposed on 2026-12-29: the answer to "What held you
  back?" (kind `held_back`), one of eight fixed answers with its time and no words of the person's
  own. A later answer replaces it.
- Emails (`email_journey_send`): which emails a report got or was kept back from, when, how the send
  went and Amazon's id for it, under the report's id, never the address. By Amazon's id
  `resend_webhook_event` holds that email's delivery, opens and clicks: its name, the event and the
  time, never the link that was clicked.
- An unsubscribe (`email_suppression`, one list with LoveIQ's): the address and the email it came from
  (`libido_full_report`, for one), so a row there can tell that this address took the test.
- On the device: Pause's draft, and during checkout the report's address in the tab (Flow below);
  the answer to the cookie banner (`cookieyes-consent`, which the company's site shares) and
  `__Host-csrf`, a day's protection against forged requests. Anything an analytics tool stores
  waits for the yes to cookies, PostHog's in the survey and the report too. Proposed on 2026-12-29:
  the answer tapped in the email "What held you back?", on its way to us (`lb_answer` cookie,
  httpOnly, an hour at most, sent only to that report's answer page and ended once the answer is
  kept), so the answer stays out of page addresses, which Google Analytics and Clarity read.
- Rate-limit keys in our own Redis: the IP address, and a hash of the email's mailbox for the email
  cap. They expire within a minute to a day.

**Flow**

1. Answers stay in the page's memory until the survey is sent. Pause keeps a draft in the browser's
   storage (`libido-blueprint-draft`: the answers, the screen and when "I agree" was last pressed)
   for 7 days from that time. Continue asks for consent again first, as on a shared device the next
   person may press it, and the State of Desire tick isn't kept. Start over, a sent survey or an age
   under 18 removes the draft; one 7 days old is removed the next time the survey opens.
2. After AI.1 and after AI.2, the browser sends that one answer to `/api/libido-blueprint/follow-up`.
   An answer with self-harm or suicide words never reaches the model: fixed support words show,
   with a support line for the country the request comes from (not kept, not sent to the model).
   Otherwise the answer and whether the person has a partner go to Anthropic (`claude-sonnet-4-6`,
   through Mira's `askOnce` and her key `MIRA_LLM_KEY`) with a fixed prompt, and no name or other
   answer. When the model asks nothing, the same support words show. Nothing is stored at this
   step, and the answer is never logged.
3. The last screen asks for an optional name, the email and the newsletter switch. The submit
   (CSRF, 5 an hour per IP) refuses an age under 18 and a consent older than 7 days, drops answers
   to questions the person didn't see, scores on the server, stores the response and the contact
   row in one step (`libido_blueprint_save`: both or neither, so no answers stay behind that a
   request for them couldn't find), and answers with the private link
   `/libido-blueprint/report/<token>`. If the person ticked State of Desire, one line with their
   email address goes to Slack (8.3), until the code goes by email (purpose 7).
4. With the emails on, the link goes to the address typed. Nobody checks that the address is the
   reader's, so one mailbox gets at most 3 of these emails a day, and at most 3 follow-ups or codes: a
   measure against misuse. A retake reminder goes once, on its day, while the report is open. It links
   to the survey, never to the report. The follow-ups carry the report's link again, made from its id
   with our server's key and sent only while the stored hash still matches, so an erased report's link
   never goes out. The two invitations carry the test's own address instead.
5. The report page finds the response by the token's sha256, and sends only the free part until a
   payment sets `unlocked_at`.
6. The price sheet keeps the report's address in the tab (sessionStorage) and starts a Stripe
   Checkout; the token goes in the request's body only. The webhook, the return page's poll or the
   next checkout confirms the payment once and opens the report. A full refund or an opened dispute
   locks it again. The confirmation email goes to the address typed at the survey's end and, if another
   was typed on Stripe's page, to that one too, since the order is the buyer's: without the reader's
   name, and never with the link.
7. The first visit after payment has the reason paragraphs written and stored (8.3); later visits
   read them.

### 8.3 Recipients and transfers

| Recipient                                                    | Role                                                | What it receives                                                                                                                                                                                                                                                                                              | Where, and transfer basis                            |
| ------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Amazon Web Services EMEA SARL (hosting, database, SES)       | Processor                                           | everything above; our emails, with each open and click (the report's link in them holds the token, a tapped answer's link the answer)                                                                                                                                                                         | Frankfurt (`eu-central-1`); a US group: DPF and SCCs |
| Anthropic                                                    | Processor (as §7.3)                                 | during the survey, each answer to AI.1 and AI.2 with whether the person has a partner; after payment, per reason page, a card of our own sentences picked by the answers, with "a woman", "a man" or "a person" (on a new try also the model's last version and the rules it broke); never a name or an email | as §7.3: stored in the USA, routed globally; SCCs    |
| Stripe                                                       | Processor                                           | what the buyer types on Stripe's page, the amount, the product name "Libido Blueprint: your full report", and the metadata below                                                                                                                                                                              | USA: SCCs (its DPA)                                  |
| Slack                                                        | Processor                                           | the #payments and #ops lines below, the email address of a person who ticked State of Desire, and the name and email of one who asks for a therapist                                                                                                                                                          | USA: SCCs (its DPA)                                  |
| PostHog Inc.                                                 | Processor                                           | events, autocapture with the answers tapped, recordings: of the survey and the report for everyone, of the other pages after a yes to cookies; always: its copies of our tables, without the licensed wording and the name, and of our Stripe account (below)                                                 | EU (Frankfurt); PostHog Inc. is in the DPF           |
| Google Ireland Ltd. (Analytics and Ads, on production only)  | Processor (Analytics); independent controller (Ads) | after a yes: the named events, the page's path (a report's holds its token), and the purchase with the product's name. Ads gets nothing from the company's site                                                                                                                                               | USA: DPF                                             |
| Microsoft Ireland Operations Ltd. (Clarity, production only) | Independent controller                              | after a yes: recordings and heatmaps of the pages before the first question and the report with its words masked, never a question or an answer (below)                                                                                                                                                       | USA: DPF                                             |

**What Stripe gets** (`server/checkout.ts`): the Checkout Session's metadata is `journey`
(`libido_blueprint`), `paymentId`, `priceOption`, `listPriceCents`, `origin`, and the GA4 client and
session ids with the analytics consent flag. The PaymentIntent's is `journey` and `paymentId`. Never
the report's token, a name, an email, an IP address, the campaign (since 2026-12-26) or the browser's
PostHog id (since 2026-12-27). Stripe's page takes the terms (18+, the Terms and the Digital Content
Terms, and the loss of the right of withdrawal) and creates an invoice. For a State of Desire code
(purpose 7) Stripe gets the coupon, the code and its end, never whose it is.

**What Slack gets**: nothing for a finished survey, unless the person ticked State of Desire. Then
the survey channel gets one line with their email address, so Mark can send the code they asked for
(`app/api/libido-blueprint/route.ts`): it shows that this address took the Libido Blueprint, and
nothing they answered. The private #expert-talks gets the name and email of a reader who asks for a
therapist on the report's last pages, and a line when they take it back
(`server/therapistRequest.ts`). From a payment (`server/confirm.ts`), #payments: the amount
paid, the price picked, the survey's source and campaign (or "no campaign"), the price chosen and the
promotion code when they differ, and the first 8 characters of the payment's id; a staff payment is
marked internal. #ops: a failed checkout, Stripe Radar's elevated or highest risk with its score, a
redeemed promotion code, a report paid twice, refunds, disputes with Stripe's reason, a paid session
without a payment row (its session id and amount), a report that couldn't be locked again, a delayed
payment that failed, a confirmation email that reached nobody, and an unsubscribe: the address masked
(`a***@example.com`) and the email it came from. #payments and #ops never get a name, a whole email
address or a report link.

**Analytics**

- On the company's site none of these tools loads before the visitor says yes to analytics in the
  cookie banner, with one exception (next point), and taking the yes back reloads the page without
  them (`whenAnalyticsAllowed`, `shared/consent/browser.ts`, since 2026-12-25). Taken back in
  another tab, it also ends what an open page sends. That site's own privacy policy says so, and one
  answer holds for both. The Google Ads tag and the tag manager never load there. The full report's
  purchase reaches Google Analytics only with the buyer's yes, and PostHog always
  (`server/confirm.ts`); LoveIQ's guide, bought there, reaches either only with that yes
  (`features/guide-purchase`). PostHog's copies hold both sales either way (below). Without that yes
  the guide's return page on LoveIQ sends no `purchase` either (`measured`); the page itself is
  measured as LoveIQ's pages are. Our own counts (8.2, 9) don't depend on it.
- The exception (Eman, 2026-12-27): PostHog records the survey from "I agree" on, and on every visit
  a report that opens and the page a buyer comes back to from the checkout, whatever the visitor
  answered on cookies (`recordTest`). An erased report's link and a wrong one record nobody. The
  cookie banner, its settings and the privacy policy say so. The tick before the first question
  doesn't, as LoveIQ's doesn't (Eman, 2026-12-27; 8.4). Without a yes to cookies it keeps nothing on
  the device (`disable_persistence`; what an earlier yes left there goes first), so each page load starts
  as a visitor of its own. The survey's becomes the email address at its end; the report's goes by
  the first eight letters of its link (`reportReader`), which the survey's end ties to the same
  address (`$create_alias`). So whoever opens the link is recorded under its owner, a partner too (8.4).
  That name is never stored: after a yes given on the report, PostHog's
  storing starts with the next page, under an id of that browser's own. The company site's own pages,
  the start page and the short guide still wait for the yes to cookies. The way back to the consent
  screen, an age under 18 and "Start over" end the recording until the next "I agree".
- Before the yes these pages keep the banner's answer and the form protection's cookie on the
  device, nothing else; a paused survey, a purchase begun, an answer tapped in an email and the
  auto-advance switch keep what they need. A no after a yes removes the tools' cookies and storage, our visitor id and the visit's tags
  (`clearDeclinedCookies`). "Cookie settings" is on the consent screen and the report's last page.
- PostHog (on every environment) and, on production, Google Analytics get the named events: the
  short guide's cards, the consent screen seen and agreed, that a question was answered or skipped
  (never the answer), pauses and resumes, the short screens with the State of Desire tick (`ticked`),
  the last screen's missing fields, Mira's follow-up, a report page turned, the price sheet, checkout
  and the next-step cards.
- What could tell something about the person goes to PostHog only: since 2026-12-26 what names a
  finding of the report (the reason a product link was pressed on, the tile that was opened, the card
  whose "notify me" was pressed), and since 2026-12-27 the question's id and part, which report page
  is open and how many there are, and the guide offered. Which questions and pages a person gets
  follows from their answers.
- Mira's support words (after an answer about self-harm, abuse or feeling unsafe) go to PostHog like
  the rest (Eman, 2026-12-27): its recordings show them, and the follow-up's event says `support`.
  Google Analytics and Clarity get neither (LB6). The policy says so (7.4), and the cookie settings
  say that the reply to typed words is recorded.
- PostHog gets the survey as it gets LoveIQ's (Eman, 2026-12-27; until then the question area, the
  taps and the heatmap were kept from it): its recordings show the questions, the answers tapped,
  Mira's words and the report (the free part, and all of it once paid), and its events carry the
  text of each tapped answer. The banner and its settings say so in both places, and only an answer
  given to those words counts: whoever answered CookieYes on the company's site, with a yes or a no,
  is asked once more (`readCompanyConsent`). What is typed stays out of the recordings: fields are
  masked (`maskAllInputs`, set in our code too), and "You wrote", which shows an answer back,
  carries `ph-no-capture`. An own price shows on the pay button, and Mira's follow-up question can
  repeat the person's words. Checked on 2026-12-27 with PostHog's own recorder in Chromium, WebKit
  and Firefox, its uploads caught on our side: all 82 questions and the 76 answers tapped were in
  them, and none of the words, the age, the name or the email address typed.
- When the survey is sent, PostHog gets the email address as the visitor's id (`posthog.identify`),
  so the visit's events and recording sit under it. On a shared device the next person is a new
  visitor (`newVisitor`, `ui/LibidoBlueprintSurvey.tsx`): from "I agree" and from the landing page's
  sample question once PostHog knows the browser by an address, and from "Start over", the way back
  to the start page and the stop for an age under 18 always. Three limits: what the next person reads
  before that sits with the last one's visits, since most often it is the same person coming back;
  after a yes to cookies, a survey left by closing the page looks like the same person starting
  again, so its taps join whoever finishes there next; and the banner's answer is the browser's, not
  the person's.
- PostHog's feature flags are off on the company's site (`advanced_disable_feature_flags`). We use
  none, and their requests carry the visitor's id and email every few minutes, past what stops an open
  page once the yes is taken back in another tab.
- The company site's pages about the test (`/libido-test`, `/challenges`, `/glossary`) send to the same
  PostHog project after the same yes, the pick on the landing page's sample question included
  (`libido_test_sample`), so a visit is one visitor from the ad to the report.
- **PostHog's copies.** Whatever the visitor chose, PostHog reads our production database every six
  hours and our Stripe account directly, for LoveIQ since 2026-08-24, and gets the Libido Blueprint's
  the same way (Eman, 2026-12-27): the answers and scores with the typed words, the details without
  the name, the requests, the payments and the steps. The database itself refuses PostHog's role the
  licensed wording and the name (migrations `20261218150000` and `20261219100000`). A new table is
  never added by itself: someone switches it on in PostHog after the launch (8.7, 14).
- An AI reviewer of PostHog's (Replay Vision, a Google model) watches LoveIQ's recordings with a survey
  begun, a report opened or an angry click. The Libido Blueprint doesn't send the first two events, and
  on the company's site the third has a name of its own, so the reviewer watches none of these. Our own
  hourly check of LoveIQ's pages leaves this site's visits out too (`scripts/verify-ux-findings.mjs`).
- Clarity (production only) stops at "I agree", before the first question, until the next full page
  load (`stopClarity`, `shared/consent/browser.ts`, since 2026-12-23), so it gets no question, no
  answer and no details. A mask alone wouldn't do: it hides words, not which answer is tapped. The
  question card has one all the same (`data-clarity-mask`), because Microsoft doesn't document the
  stop. The report is masked as a whole: Clarity gets its layout, the shape of its charts, taps,
  scrolling and a tapped link's address, but none of its words. Checked on 2026-12-23 with Clarity's
  own production script (0.8.78), its uploads caught on our side: no text of 13 questions or of five
  whole reports was in them.
- The report's address carries its token, so every PostHog event on a report page holds a working
  link, and on production so do Google Analytics' page path (`app/layout.tsx`) and Clarity's
  recordings (8.7).
- On a first payment the server sends PostHog a `purchase` under the survey's address, whatever the
  buyer chose on cookies (since 2026-12-27), with `last_plan_purchased` set to `libido_blueprint`
  (`features/analytics/server/posthog.ts`). A partner may pay, so neither the address paid with nor
  the paying browser's id goes with it (since 2026-12-27); without the survey's address nothing is
  sent.
- The page behind "What held you back?" (2026-12-29) belongs to the report: PostHog records it
  whatever the visitor answered on cookies, and gets the answer as an event (`libido_held_back`).
  Google and Clarity don't: the page is masked, and `proxy.ts` takes the answer out of the address
  before any script runs.
- The record LoveIQ keeps per email and reader (`email_message_event`) skips these emails: they name
  no LoveIQ submission. What we keep of them is in 8.2 (Emails).
- Pressing the Body Confidence guide's buy button on the report is counted with the guide's other
  events in `mira_event` (`place: libido-report`), under the browser's random Mira id, or the Mira
  account when signed in: it shows that this person has a Libido Blueprint report, and nothing in it.

**Staff access**

- AP-Analytics' Libido Blueprint page (`features/admin/server/ap/libido-blueprint.ts`, behind the
  admin sign-in) shows counts by day. It reads the email only to leave the team's runs out, and
  never a name or a survey answer. The answers to "What held you back?" show there as totals, and so do
  the emails on AP's Emails page.
- AP's raw data explorer and data catalog list the answers with their scores and AI texts, the
  details, the requests and the steps since 2026-12-27, as they list LoveIQ's rows (Eman; 8.9), and
  never the licensed wording. Masked, an email reads as a code that is new every day, and the name
  and the report link's hash as `[masked]`. Typed answers keep their words, so a name in them can
  remain. Everyone signs in with the one team password, as an admin: they can unlock one table for
  15 minutes with a written reason, or export up to 10,000 rows. Both are logged under that shared
  account, so the log doesn't say which of us it was. An export's log names the fields it was
  filtered by, but not what was typed for a personal field or a comment, since the team export
  (R3.8) and Jarvis take in that log.
- PostHog's recorder and Clarity run on the admin too. These rows stay out of both, and out of
  PostHog's clicks (`ph-no-capture`, `data-clarity-mask`), because the policy says that recordings
  don't show the words a person types (§7.4). So do the filters and the query on the page. Both
  tools and Google read the page's address: a filter on a personal field stays out of it, one on an
  id or a country doesn't. Checked on 2026-12-27 with both tools' own scripts, the uploads caught on
  our side: none of the 1,005 words shown in these rows was in them, nor anything of a person looked
  up by their email with the table unlocked, nor after a change of table on the page. That check
  ran on a local address, where PostHog records no requests. Elsewhere it records each request's
  address, and the explorer's carries the filters and the unlock token: both are blanked before it
  leaves the browser (`instrumentation-client.ts`), checked on 2026-12-29 on a real host name.
- The tick names only the report, so a look at one person's answers is for their own request or for
  a fault in their report, never for research before the balancing (8.7, 4). These tables have no
  switch for someone who restricts processing (Art. 18). While a LoveIQ reader has theirs set, the
  whole explorer is closed, these tables included. For someone who took only this test it is done by
  hand: the GDPR tool's export, kept closed, then its erasure here (recital 67).
- Jarvis's live-data tool refuses the answers, the details, the requests and the licensed wording,
  and the team export (R3.8) leaves them out (`LIBIDO_PRIVATE_TABLES`, 8.7). Both keep the payments
  (Stripe ids, price and status) and which emails a report got, by the report's id: never a name or an
  email address.
- PostHog's five members can open the recordings, the events and its copies. Whoever uses Jarvis can
  read the events with its PostHog tool, tapped answers included, with the email address masked. The
  same holds for LoveIQ's survey.

### 8.4 Necessity and proportionality

- **Lawful basis**: [LAWFUL_BASIS.md](LAWFUL_BASIS.md) A28. The answers and the report rest on
  explicit consent (Art. 6(1)(a), 9(2)(a)): before the first question, two ticks, "I’m 18 years of
  age or older." and "I agree that Applied Psychometrics processes my answers, including answers
  about my sex life and my mood, worry and stress, to create my report. I can withdraw my consent
  at any time.", and the terms by continuing. The payment, its emails and the paid report: contract
  (Art. 6(1)(b)). Decided on 2026-12-30 (8.9): the follow-ups rest on our legitimate interest in
  telling readers what the full report holds and in hearing how it was (Art. 6(1)(f); LB11), the
  answer to "What held you back?" and the counts per email on our legitimate interest in improving
  the report and the emails (Art. 6(1)(f)), as LoveIQ's do (A6, A15).
- **PostHog in the survey and the report** has no consent: Eman wants it out of the tick, as it is in
  LoveIQ's survey (2026-12-27). So it rests on our legitimate interest in seeing how both are used and
  improving them (Art. 6(1)(f)) and, for the answers and the report, on Art. 9(2)(j) with § 27 BDSG
  (privacy policy §7.4). The same goes for whoever only opens a report's link; of them it holds what
  they tap and their browser's details. This is the least certain ground in this section. § 27 asks
  for a statistical purpose, for need, for an interest that substantially outweighs the person's, and
  for what names the person to be stored apart from the answers; PostHog files them under the email
  address. A supervisory authority may ask for an explicit yes instead, for the answers and for the
  script's reading of the browser's details (§ 25 TDDDG). The DPO approved the balancing on
  2026-12-29 (8.7, 15).
- **Objection (Art. 21)**: met in part. Staff delete the person in PostHog, but the next visit to the
  report is recorded again unless the report goes too, as there is no switch per report. The policy
  says so (§7.4). A visitor who gave no email can't be found (Storage limitation).
- **Purpose limitation**: the tick names one purpose, the report. Four uses reach past it: PostHog's
  recording (above); the two free-text answers and the closing questions, which the report never
  reads; Mira's follow-up on those answers; and research, which rests on § 27 BDSG as well (8.7).
- **Data minimisation**: an email is the only detail required, and the screen says an anonymous one
  will do; the name is optional, and the country is no longer asked. The details sit apart from the
  answers, and only the token's hash is stored. Answers to questions a person didn't see are
  dropped. The follow-up sends one answer and whether there's a partner; the paragraphs' prompts
  carry none of the person's own words. Stripe gets no token, name or email from us; Slack gets the
  email of a person who ticked State of Desire, the name and email of one who asks for a
  therapist, and no other.
- **Storage limitation**: until the person asks; no fixed period (8.6). PostHog's events of someone
  who stopped before giving an email carry no name, so nobody can find them on request (Art. 11); the
  policy says so.
- **Accuracy**: a retake is linked by an email nobody verified, so it can sit next to someone else's
  earlier report. Nothing shows the earlier report to the new reader.
- **Transparency**: the consent links the privacy policy, whose Libido Blueprint parts (§3.7, §5,
  §5a, §6, §7.4, §7.7, §7.9 and §9) are written from Mark's draft of 2026-12-17 and have Mark's
  yes (2026-12-23). They go live before launch. The lines on PostHog (§7.4) are new since 2026-12-27
  and name its copies for LoveIQ's data too, which no policy did before. That PostHog records the test
  after a no as well is said in the cookie banner, in its settings and in the policy, not at the tick.
  The lines on the follow-ups (§3.7, §5, §7.4, §7.7) follow the DPO's decisions of 2026-12-30 (8.9).
- **Rights**: staff export and erase on request (8.7, 1); there is no page to withdraw on, so the
  policy gives the addresses to write to (8.7, 2). Each follow-up has its own way out of all of them.

### 8.5 Risks and measures

- **LB1, a breach or a staff read of the answers (HIGH before, MEDIUM after)**: RLS on every table,
  no grants to `anon` or `authenticated`; only our server reads them, with the service role, and
  PostHog's role, which gets neither the licensed wording nor the name; the details sit apart from
  the answers; Jarvis's live-data tool and the team export leave them out. AP's explorer shows them
  with the person masked, until someone unlocks a table with a reason, which is logged (8.3).
  Residual: the server's own access; the payments, which the first two keep (8.3); since 2026-12-27
  the shared team password, which opens the explorer; and since the same day PostHog, where the
  answers of everyone who takes the survey sit next to the email address, for everyone who can open
  it or ask Jarvis. The DPO accepted that, for visitors who allow cookies on 2026-12-27 and for the
  others on 2026-12-29 (8.9).
- **LB2, a report link in the wrong hands (MEDIUM)**: the link is the only key, with no expiry and
  no revocation. The email isn't verified, so a mistyped address gets the link and can read the
  report. In place: 24 bytes that nobody can work out without our server's key, only their hash
  kept, so a copy of the database opens no report; the report page sends no referrer and
  isn't indexed; never sent to Stripe or Slack; AP-Analytics, the count of AI robots' visits and the
  company brain leave the token out (2026-12-25); at most 3 emails a day to one mailbox; a plain
  subject and preview that never name the topic ("Your report is ready", "You asked us to remind you").
  Raised by the follow-ups (2026-12-29, all off): up to eight more emails with the link go to the same
  unverified address. Residual: medium, and LB3.
- **LB3, analytics see the answers, the report and a working link (HIGH before, MEDIUM after; Eman,
  19 Dec 2026: the link stays as the main report's; the DPO accepted the answers in PostHog, 8.9)**:
  PostHog records the survey and the report pages, and every event on a report page carries the
  token; on production Google Analytics' page path and Clarity carry it too, and Microsoft is an
  independent controller in the USA. In place: since 2026-12-23 Clarity stops before the first
  question and gets none of the report's words (8.3; the DPO's condition 1, 8.9); since 2026-12-25
  all three wait for the visitor's yes on the company's site; since 2026-12-27 that yes names the
  answers and the email address, and PostHog, a processor in the EU, is the only tool that gets
  them. The same day PostHog stopped waiting for it in the survey and the report (8.3; 8.4). Residual:
  whoever can open a recording can open the report by its link, and a masked chart's shape can still tell something to
  a person who knows the report. What would lower it further: keeping the token out of the page's
  address (8.7).
- **LB4, the person's own words go to a language model (MEDIUM)**: the free-text answers can hold
  anything about a person's sex life, and they go to Anthropic in the USA during the survey. In
  place: self-harm words never reach the model; one answer at a time, with no name; a fixed prompt;
  no training, and deletion within 30 days (§7.3); daily ceilings of 400 follow-up and 1,000
  paragraph calls. Residual: as M6. Anthropic's DPA lists no special categories, and the key is
  Mira's, on Eman's own organization (§7.7, items 4 and 5).
- **LB5, a draft on a shared device (MEDIUM before, LOW after)**: Pause keeps the answers, typed
  words included, in the browser, where anyone using it can read them. In place: only after Pause;
  "Not yours? Start over removes them."; Continue asks for consent again; 7 days from the last "I
  agree". Residual: a draft 7 days old stays in the browser until the survey opens again or the
  site's data is cleared.
- **LB6, crisis words (MEDIUM)**: an answer about self-harm or suicide gets fixed support words and
  a support line without a model call; no person follows up. PostHog is told too, whatever the
  person chose on cookies (Eman, 2026-12-27; 8.3): its recording shows the words for 30 days, and
  its event stays, next to the email address once the survey is sent. Residual: everyone who can
  open PostHog or ask Jarvis can see who got them; the typed answer itself is in our database and in
  PostHog's copy.
- **LB7, minors (MEDIUM)**: the 18+ tick and the age question; an age under 18 ends the survey,
  keeps nothing in our database, and the server refuses it. PostHog has what was tapped before it,
  under no address. Age is self-declared.
- **LB8, a purchase that tells (LOW)**: Stripe's page and receipt, PostHog and Google name the
  product; PostHog keeps it under the survey's address; `payment_webhook_event` keeps Stripe's objects
  with the buyer's details, outside the staff data-subject tool by design (ROPA activity 7), and
  PostHog's copies hold both, whatever the buyer chose in the banner.

- **LB9, an address in Slack (MEDIUM)**: a State of Desire tick puts the person's email in a channel
  the team reads, in a line that names the Libido Blueprint, so it tells that they took a survey
  about their sex life. A therapist request tells more: it puts the name and email in #expert-talks,
  next to a wish for help. In place: only on the person's own press, which asks for an email; nothing
  they answered; the therapist request only in the private channel, which Jarvis never indexes, with
  no name or email in its notification text or in our logs; an erasure tells staff to delete either by
  hand, and taking a request back asks for the same. Residual: a post stays until someone deletes it.
  The State of Desire code by email (purpose 7, off) would keep most addresses out of Slack.
- **LB10, follow-ups to somebody who never took the test (MEDIUM; 2026-12-29)**: nobody checks
  that the address is the reader's, so one mistyped, or typed on purpose, gets up to eight emails in a
  week about a test on desire, with a link to the report. In place: a subject and preview that never
  name the topic; one click stops them all; each email once, and at most 3 a day to one mailbox, against
  misuse; no answer and no finding in them; nothing after a bounce or a spam complaint. Residual: medium,
  accepted by the DPO on 2026-12-30 (8.7, 16). The other way was a link that confirms the address before
  the first follow-up.
- **LB11, follow-ups without a yes to them (MEDIUM; 2026-12-30)**: most of them also offer the full
  report, one asks for a review, and nobody is asked whether they want them. That is less certain ground
  than a yes: a supervisory authority or a reader may ask for one (§ 7 UWG), all the more because having
  taken this test may itself say something about a person's sex life (Art. 9). In place: the email field
  says so before the address is typed; one click stops them all, from the first email on; no answer and
  no finding chooses who gets one or stands in it; LB10's limits. Residual: medium, accepted by
  the DPO on 2026-12-30 (8.7, 16). The other way was to send them only after a yes to hints and insights.

### 8.6 Retention

- Until the person asks, as the privacy policy says (§9): nothing in the code deletes a response,
  its details, its requests or its payments, and the retention purge (postponed) doesn't name these
  tables.
- Erasure doesn't delete a survey row: the staff tool empties it (8.7, 1), so its payments, kept for
  accounting, stay. Deleting a survey row by hand would still take its payments with it
  (`ON DELETE CASCADE`).
- The draft: 7 days from the last "I agree" (8.2, Flow). The tab's note for checkout: until the tab
  closes.
- The answer to "What held you back?" and which emails a report got: until the person asks, and erased
  with the rest. What stays of an email then is Amazon's id with its opens and clicks, which leads to
  nobody on our side. The cookie with a tapped answer: an hour at most.
- An unsubscribe: until an erasure, so that nothing goes out by mistake.
- Rate-limit keys: a minute to a day.
- The State of Desire line and a therapist request in Slack: until someone deletes them.
- Anthropic: 30 days; flagged requests up to 2 years (§7.3).
- Amazon SES, Stripe, Slack and the analytics tools: as §7.6 and the ROPA.
- Backups: as §7.6.

### 8.7 Open points (before launch)

1. **Export and erasure (done 19 Dec 2026)**: the staff data-subject tool
   (`features/admin/server/data-subject.ts`) finds a person's surveys by the email on their details
   and exports the details, answers and report, requests, payments and, since 29 Dec 2026, the report's
   steps in our own count and which emails it got. Erasure empties each survey row (answers, scores, AI
   paragraphs, the link's hash, the retake link) and deletes its requests, steps, emails and details,
   and the address's row on the suppression list; the payments stay for
   accounting, like `payment`. Once `UNSUBSCRIBE_SECRET` has been changed, the steps of reports made
   before that can't be found any more, and its answer says so. It can't reach Slack or PostHog, so
   its answer says when a State of Desire line or a therapist request is to be deleted there by hand,
   and to delete the address's person in PostHog, with the events and recordings (since 2026-12-27).
   PostHog's copies of the tables follow with their next full refresh (14).
2. **Withdrawal**: the tick says "I can withdraw my consent at any time", and there's no page for
   it. A person writes to us and staff run the erasure (1); the privacy policy says so (§5, §10),
   with Mark's yes (2026-12-23). Their person in PostHog goes with it. Whoever only objects to
   PostHog keeps the report (8.4, Objection).
3. **Retention**: the policy says "until you ask us to delete it" (8.6), with Mark's yes
   (2026-12-23). No fixed period at launch; the DPO sets one at the review (8.9, condition 6).
4. **The research use (doesn't hold the launch; holds the first use)**: Mark keeps the consent screen
   to the report and wants research in the privacy policy only (2026-12-23). So it can't rest on
   consent. Anonymising Art. 9 data needs an Art. 9(2) ground of its own beside Art. 6 (EDPB
   Guidelines 02/2026, point 38): the policy names Art. 6(1)(f), and Art. 9(2)(j) with § 27 BDSG,
   says that nobody is asked first, and lets anyone say no without a reason. § 27(1) BDSG only
   allows it where it is necessary and our interest **substantially** outweighs the person's. Before
   any answer is used, the DPO signs that balancing, and it is settled who does the work, how the
   answers are taken apart from the email and the free text (§ 27(3)), where a "no" is recorded, and
   the smallest group a published number may describe. If the balancing fails, research needs an
   optional tick; the details screen has room for one and the consent screen stays as it is.
5. **Purposes past the report**: the two free-text answers, Mira's follow-up on them and the closing
   questions; the tick names the report only. Mark keeps the closing questions without a note
   (2026-12-25), so the privacy policy says what these answers are for (3.7). The DPO accepts that
   (2026-12-26; 8.9, condition 2).
6. **Analytics**: the working report link stays in PostHog, Google Analytics and Clarity as the main
   report's (Eman, 19 Dec 2026). How the follow-up ended goes to PostHog only (2026-12-27), and
   Clarity gets no question, no answer and none of the report's words (2026-12-23, 8.3). The policy
   names what PostHog and Clarity see (Mark's yes, 2026-12-23, given before Clarity's part shrank).
   On the company's site Google Analytics and Clarity wait for the visitor's yes (2026-12-25, 8.3),
   so only those who agree are in their numbers; PostHog has everyone from "I agree" on
   (2026-12-27). It gets the questions and the answers tapped, like the main survey's, which stays
   unmasked by the owner decision of 2026-08-10 (§6; Eman, 2026-12-27).
7. **Anthropic**: its DPA lists no special categories, and the key is Mira's, on Eman's own
   organization (§7.7, items 4 and 5; §7.9, point 1). The DPO's view: 8.9, condition 5.
8. **Staff access (done 19 Dec 2026)**: the answers, details, requests, steps and licensed wording
   (`LIBIDO_PRIVATE_TABLES`) are left out of the team export and refused by Jarvis's live-data tool;
   the payments stay in both. Since 2026-12-27 two ways lead around it: the admin's explorer, which
   lists all but the wording, masked, and PostHog (8.3, Staff access).
9. **The privacy policy**: written on 2026-12-22 from Mark's draft of 2026-12-17, with what the draft
   had wrong put right (the model does get sentences built from answers and scores). Mark said yes on
   2026-12-23. Mark's other answers of that day changed the research basis (4) and the therapist
   request (10). It goes live first.
10. **Promises without a sender**: the "notify me" requests for the guides have no email yet, and the
    newsletter switch has no newsletter (the retake reminder has its email since 22 Dec 2026). A
    therapist request is
    answered by a person (Mark, 2026-12-23): the #expert-talks post carries the name and email,
    never an answer or a result, names only the survey in its notification text, and ends with "How
    we match": write from a work email with a plain subject, ask the reader what they need, and tell
    a therapist about them only once they've said yes. A therapist who then gets their details is a
    controller of their own. The policy rests the requests on explicit consent (a "therapist"
    request hints at health). State of Desire codes go out by hand, from the Slack line, until
    their email is on (8.2, 7); AP-Analytics counts the ticks.
11. **Emails (done 19 Dec 2026)**: they skip an address that bounced hard or marked our mail as
    spam, as transactional mail does (`isUndeliverable`); an unsubscribe from marketing doesn't stop
    them. It does stop the follow-ups (16).
12. **The report link**: no expiry or revocation; deleting the response is the only way. The DPO
    accepts it (8.9, condition 7).
13. **Medical device question**: the survey uses the PHQ-2 and GAD-2, so §7.16's question applies
    here too. Since 24 Dec 2026 its intro says only what it describes (8.9, condition 3): "This test
    describes how your desire works. It's not a diagnosis."
14. **PostHog's copies of our database and of Stripe**: they stay on, and the Libido Blueprint's
    tables join them (Eman, 2026-12-27; on 2026-12-26 both were to stop before launch). The policy
    says so (§7.4), on Art. 6(1)(f) and, for the answers, Art. 9(2)(j) with § 27 BDSG, because the
    consent names only the report. The DPO's balancing covers the answers' table too (15). When
    someone switches the tables on, after the launch: as full refreshes, so an
    erased person leaves the copy as well (LoveIQ's tables add rows only, so there a deleted row stays
    until a full refresh), and the details with their columns picked by hand, because the database
    refuses the name.
15. **PostHog's recording without a consent (settled 2026-12-29)**: the DPO approved the balancing,
    that our interest substantially outweighs the visitors' (§ 27(1) BDSG), for the recording and for
    the copy of the answers (14). It doesn't cover research (4). What would strengthen
    it, none of it built: PostHog knowing people by a random number instead of the email address, an
    end date for the taps, a switch that stops the recording of one report. Eman was offered the first
    two and keeps both as on loveiq.org: the email address, and no end date (2026-12-27).
16. **The follow-up emails (they hold their own switches, not the launch)**. On 2026-12-30 the DPO first
    agreed that they go only to readers who switched on hints and insights, and later that day decided
    that they go to every reader, as Mark asked (8.9, LB11). So the switch's words no longer name the
    offers, which a no wouldn't stop: "Insights on desire, intimacy and new tests. We see which emails you
    open and click, to improve them." (`libido-optin-2026-12-30.2`; the two versions before it were on
    staging only). The email field names them instead: "We’ll send your report there, and emails about it,
    some with offers. Each has a link that stops them."

    A reader doesn't confirm the address first, so nobody checks that it's theirs (as LoveIQ's
    newsletter). The DPO accepted that the same day (LB10).

    The request for a review (`email_libido_c5`) has the DPO's yes too. The policy (3.7) names it. The
    link to Trustpilot carries nothing about the reader or the email, and the email says that a review is
    public and needn't mention results or answers.

    The invitation to a call needs two more things before its switch goes on. Its booking page is Google
    Calendar's, so Google joins the recipients in 8.3, the ROPA and the policy, with what a reader types
    there. And nobody records or transcribes a call, with a meeting tool or a bot, unless the reader said
    yes to that first.

### 8.8 Review

By 2027-02-20, together with Mira's (7.11), and earlier when the survey, its recipients, the model or
the consent wording change.

### 8.9 DPO's opinion (Art. 35(2))

Eman Čičkušić, data protection officer:

- [ ] I agree with this assessment.
- [x] I agree on these conditions:
  1. LB3 is still high after the measures, so Art. 36(1) applies. Before launch, hide the report and
     the answers tapped from Clarity's recordings, or consult the Berlin Commissioner.
  2. The four closing questions are required, the report doesn't use them, and they don't say so.
     Before launch they carry the same kind of note as the two free-text questions: not scored, not
     in your report, and what we use them for.
  3. The intro says "This test screens and describes." Before launch it says only that it describes:
     software meant for screening can count as a medical device. Mira's self-checks already say they
     aren't meant to screen (§7.16).
  4. Research (8.7, item 4): no answer is used before I have signed why our interest substantially
     outweighs the person's (§ 27(1) BDSG).
  5. Anthropic's terms (8.7, item 7): my advice for Mira stands (7.10, condition 2), and so does the
     controller's answer to it, until the review in 7.11.
  6. Retention (8.7, item 3): no fixed period at launch; I set one at the review.
  7. The report link without an end (8.7, item 12): accepted, as for the main report.
- [ ] I disagree, because: …

Date: 2026-12-23

Where the conditions stand: 1 is met since 2026-12-23 (8.3; LB3), 3 since 2026-12-24 (8.7, item 13).
2 asked for a note at the questions; Mark wants them without one (2026-12-25), the privacy policy says
it instead (3.7), and the DPO accepted that on 2026-12-26. 4 holds the first research use.

Changed since the opinion, on 2026-12-25, each lowering a risk above: the survey's address is the
company's own site, the analytics tools wait there for the visitor's yes, and PostHog no longer gets
the spot of a tapped answer (8.3; LB3). The DPO agreed to all three on 2026-12-26, with the privacy
policy's lines on them (3.7, 7.4, 7.5).

Changed on 2026-12-27, raising LB1, LB3 and LB6: after the visitor's yes PostHog gets the questions,
the answers tapped, which takes back the third change of 2026-12-25, and Mira's support words; and its
copies of our database and of Stripe stay on and take in the Libido Blueprint's tables (8.3; 8.7, 14).
Eman decided this as the controller. The DPO agreed the same day, with the policy's new lines (3.7, 7.4
and 9), and the answers' table was to stay off until the balancing of 8.7, 15. The policy's lines on
the support words and on what a person saw (7.4), and the cookie settings' line on the reply, came
later that day; the DPO agreed to them too. Lowering LB3 the same day: Google no longer gets the
question ids, the report's pages or the guide offered, and a payer's browser is no longer tied to the
reader's address.

Changed again on 2026-12-27, raising LB1, LB3, LB6 and LB7: PostHog records the survey and the
report whatever the visitor answered on cookies (8.3), without a consent of its own (8.4). Eman
decided both as the controller; a line naming PostHog in the tick had been written, and he took it
out. As DPO he agreed the same day to the words of the banner, the settings and the policy (3.7, 7.4),
and then to the sentences rewritten once that line was gone: the banner's and the settings' on a no,
and the policy's on the ground, on objecting and on the copies. The balancing was still open (8.7, 15).

Changed once more on 2026-12-27, raising LB1: the admin's raw data explorer lists the answers, the
details, the requests and the steps, masked as LoveIQ's rows are (8.3, Staff access). Eman decided it
as the controller and agreed to it as DPO the same day. Condition 1 still holds: Clarity gets none of
it on the admin either.

On 2026-12-29 the DPO approved the balancing of 8.7, 15: after a no to cookies, too, PostHog records
the survey and the report and keeps the answers. Condition 4 stands: research needs a balancing of its
own.

On 2026-12-30 the DPO agreed to three things. The follow-up emails, which raise LB2 and add LB10, go only
to readers who switched on hints and insights (8.2, 10). The switch says that offers come too (8.7, 16).
And the privacy policy's lines (3.7, 5, 7.4 and 7.7, and one word in 7.3, so that LoveIQ's promise of a
free report isn't read as this survey's) cover those emails, the answer to "What held you back?" with its
cookie, and the State of Desire code by email (8.2, 7), which lowers LB9. A reader doesn't confirm the
address first, which the DPO accepted the same day (8.7, 16). Every switch stays off until Mark's yes to its trial.

Changed later on 2026-12-30: the follow-ups go to every reader, whatever they answered about hints and
insights (8.2, 10; 8.7, 16). Mark had asked for that, and Eman decided it as the controller and as DPO, which
raises LB10 and adds LB11. The same day the DPO agreed to the request for a review among them.

## 9. Sign-off

By committing this file, the data controller (Eman) confirms the DPIA has been reviewed and the residual risks are accepted given the documented mitigations.

Next mandatory review: 2027-05-26.
