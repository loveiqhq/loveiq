# Security Guide

> Owner: CODEOWNERS default
> Last verified: 2026-05-31
> Verified against: `.env.example`, `proxy.ts`, `shared/http/csrf.ts`, `shared/http/ratelimit.ts`, `.github/workflows/security.yml`

## Environment & secrets

- **Server-only secrets** (set only in AWS SSM Parameter Store `/loveiq/prod/app/` for production, never in client bundles): `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `RECAPTCHA_SECRET_KEY`, `SLACK_CONTACT_WEBHOOK_URL`, `SLACK_SURVEY_WEBHOOK_URL`, `SLACK_PAYMENTS_WEBHOOK_URL`, `STAGING_PASSWORD`, `GA4_API_SECRET`, `SES_ACCESS_KEY_ID` + `SES_SECRET_ACCESS_KEY` (Amazon SES, read only with `EMAIL_PROVIDER=ses`).
- **Server config** (not secret but server-only): `SUPABASE_URL`, `RESEND_FROM`, `RESEND_REPLY_TO`, `CONTACT_TO_EMAIL`, `EMAIL_PROVIDER`, `SES_REGION`, `SES_CONFIGURATION_SET`, `SES_SNS_TOPIC_ARN`.
- **Client-safe** (`NEXT_PUBLIC_*` prefix, exposed in browser bundles by design): `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_RECAPTCHA_SITE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_GTM_ID`.
- Never expose the Supabase service role key to the client; keep all DB access server-side.
- **Staging password gate** (`proxy.ts`, on when `STAGING_PASSWORD` is set): every path redirects to
  `/login` except `/login`, `/api/health`, `/api/build-info` (commit sha and deploy env only, public on
  production too; deploys read it), the signed webhooks, the bearer-token routes (`/api/mcp`,
  `/api/cron/*`), `/api/staging-*`, `/admin` (its own sign-in) and static files.

## Secrets rotation schedule

> Production runs on AWS since 3 Dec 2026. Where a step below says "Vercel env" or "redeploy", change the value in AWS SSM Parameter Store `/loveiq/<stage>/app/<KEY>` (`prod` or `staging`; how: `infra/host/README.md`, "App environment") and run "Deploy (AWS)" for that stage (production needs `aws-production` approval). The Vercel projects are paused and hold nothing live. Supabase is frozen since 4 Dec 2026 and deleted on 18 Dec.

| Secret                                         | Rotation                | How to rotate                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SUPABASE_SERVICE_ROLE_KEY`                    | Quarterly / on incident | The Supabase dashboard no longer applies. The key is a JWT signed with the JWT secret; the keys and the secret are in the host's `HOST_` keys under `/loveiq/<stage>/app/` (Parameter Store) (`HOST_SERVICE_ROLE_JWT`, `HOST_ANON_JWT`, `HOST_SUPABASE_JWT_SECRET`; `infra/host/deploy.sh` checks them). **Gap:** no rotation procedure is written in the repo yet |
| `RESEND_API_KEY`                               | Quarterly / on incident | Resend Dashboard → API Keys → Create new → Delete old                                                                                                                                                                                                                                                                                                              |
| `SES_ACCESS_KEY_ID` / `SES_SECRET_ACCESS_KEY`  | Quarterly / on incident | IAM → the stage's SES user (`loveiq-ses-sender` or `loveiq-ses-sender-staging`) → Create access key (IAM keeps two at once) → set both `SES_*` keys in SSM Parameter Store `/loveiq/<stage>/app/` → Deploy (AWS) → watch a send → deactivate, then delete the old key                                                                                              |
| `RECAPTCHA_SECRET_KEY`                         | Annually / on incident  | Google reCAPTCHA Admin → Settings → Regenerate                                                                                                                                                                                                                                                                                                                     |
| `SLACK_*_WEBHOOK_URL`                          | On incident only        | Slack App → Incoming Webhooks → Add new → Remove old                                                                                                                                                                                                                                                                                                               |
| `STAGING_PASSWORD`                             | On incident only        | Update in Vercel env vars → Redeploy                                                                                                                                                                                                                                                                                                                               |
| `STRIPE_WEBHOOK_SECRET`                        | Annually / on incident  | See §Webhook secret rotation below                                                                                                                                                                                                                                                                                                                                 |
| `RESEND_WEBHOOK_SECRET`                        | Annually / on incident  | See §Webhook secret rotation below                                                                                                                                                                                                                                                                                                                                 |
| `UNSUBSCRIBE_SECRET`                           | Annually / on incident  | `crypto.randomBytes(32).toString('hex')` → Vercel env → redeploy. Existing unsubscribe links in already-sent emails break — accept that or schedule rotation to coincide with low-email-volume window.                                                                                                                                                             |
| `SHARE_VERIFY_SECRET`                          | Annually / on incident  | `crypto.randomBytes(32).toString('hex')` → Vercel env → redeploy. All existing share-recipient cookies invalidate immediately; users re-prompt at next access.                                                                                                                                                                                                     |
| `CRON_SECRET`                                  | Annually / on incident  | `crypto.randomBytes(32).toString('hex')` → Vercel env → redeploy. The vercel.json cron entries automatically pick up the new value on next fire.                                                                                                                                                                                                                   |
| `SHORT_LINK_API_KEY`                           | Annually / on incident  | `crypto.randomBytes(32).toString('hex')` → Vercel env (Production) → redeploy → send it to Seedlane privately, never in the shared channel. Also rotate when Seedlane's work ends. Existing short links keep redirecting.                                                                                                                                          |
| `GITHUB_DISPATCH_TOKEN`                        | Annually / on incident  | Regenerate at github.com → Developer settings → Fine-grained tokens (owner `loveiqhq`, only `loveiqhq/loveiq`, only "Actions: read and write") → Vercel env (Production) → redeploy. Expired: `start-github-jobs` errors hourly in #prod-alerts.                                                                                                                   |
| `STRATEGY_DIGEST_SIGNING_SECRET`               | Annually / on incident  | `crypto.randomBytes(32).toString('hex')` → Vercel env → redeploy. Slack-cached PNG images signed with the old secret keep working until Slack's image-proxy TTL expires (~24h, then broken-image icon until the next Monday's digest re-signs everything).                                                                                                         |
| `BACKUP_DATABASE_URL` (GitHub secret)          | Annually / on incident  | In psql as postgres: `\password loveiq_backup` (sends only a hash) with a new `openssl rand -hex 24` (hex only: the backup workflow splits the URL on `:` and `@`) → `gh secret set BACKUP_DATABASE_URL`. Also after a restore into a new RDS instance, where `bootstrap.sql` creates the role without a password (`docs/runbooks/DISASTER_RECOVERY.md` §1).       |
| `BACKUP_BLOB_READ_WRITE_TOKEN` (GitHub secret) | On incident             | Vercel → Storage → `loveiq-db-backups` (only until Vercel is retired on 17 Dec 2026; the S3 copy replaces it) → rotate the token → `gh secret set BACKUP_BLOB_READ_WRITE_TOKEN`, and update the Keychain item "LoveIQ DB backup Blob token".                                                                                                                       |
| Backup age key (Eman's Keychain)               | On loss or exposure     | `age-keygen` → the new public key into `AGE_RECIPIENT` in `.github/workflows/db-backup.yml`; keep the old private key until the last copy made with it is 30 days old.                                                                                                                                                                                             |

## Webhook secret rotation (R-25)

Stripe and Resend webhook secrets cannot be swapped atomically — for a brief
window after the new key lands in Parameter Store and is deployed but BEFORE the dashboard is
updated (or vice versa), incoming webhooks will fail signature verification.
For Stripe specifically, failed webhooks retry with exponential backoff for
3 days, so the swap is recoverable but messy. Plan a 30-second window.

### Stripe `STRIPE_WEBHOOK_SECRET`

1. **Add a second signing secret in Stripe dashboard.** Stripe → Developers → Webhooks → your endpoint → Signing secret → "Roll secret". Stripe accepts BOTH the old and new secret for 24 hours during the rollover window.
2. **Update `STRIPE_WEBHOOK_SECRET`** in Parameter Store `/loveiq/<stage>/app/` to the new value. Trigger "Deploy (AWS)".
3. **Verify** by triggering a test event from the Stripe dashboard (`Send test webhook` → `checkout.session.completed`). Confirm the event is processed (look in CloudWatch Logs `/loveiq/<stage>/app` for `"Stripe webhook processed"`).
4. **Disable the old secret** in the Stripe dashboard once the redeploy is stable (≥10 min). Stripe stops accepting it; in-flight retries with the old secret start failing — fine because step 3 confirmed the new secret works.

### Resend `RESEND_WEBHOOK_SECRET`

1. **Generate a new signing secret in Resend dashboard.** Resend → Webhooks → your endpoint → Reveal → "Generate new". Unlike Stripe, Resend does NOT support overlapping secrets — the swap is atomic and any in-flight webhook fails signature verification during the seconds-long window.
2. **Update `RESEND_WEBHOOK_SECRET`** in Parameter Store `/loveiq/<stage>/app/` AT THE SAME TIME you click "Generate new" in the Resend dashboard. Trigger "Deploy (AWS)".
3. **Verify** by waiting for the next email-engagement webhook (or sending a test email and tracking the open). Confirm Slack ops doesn't fire the `resend_webhook_signature_fail` alert.
4. **Bound the failure window**: if step 2 takes >30s, Resend will retry the failed webhooks up to ~24h, so the bounce/complaint/click data isn't lost — it lands slightly late.

### Health check during rotation

Both webhook handlers post a Slack ops alert on signature failure
(`stripe_webhook_signature_fail`, `resend_webhook_signature_fail`). During
rotation, expect 1-5 of these immediately after the swap. If they continue
firing >5 minutes after step 2, rollback: revert the env var and re-enable
the old dashboard secret.

## Resend domain tracking (T-13 / T-14)

**Decision, 14 Oct 2026 (owner): keep click tracking and turn open tracking
on, for the whole sending domain, with the disclosure.** Click tracking had
stayed on (84 `email.clicked` webhooks in the 30 days before, no
`email.opened`). The disclosure is privacy policy §7.3 and the Q16015 guide
line (T-11 version `2026-10-14`); the owner switches **Open tracking** on in
the Resend dashboard once it is live. Every nurture email is kept per reader,
whatever the Q16015 answer: the send tags it `stage` + `sub`, and the webhook
keeps its delivery, opens and clicks in `email_message_event` (ids and a time
only, never the address, IP, user agent or link) for the admin Report page.
Transactional emails carry the image and wrapped links too, because tracking
is per domain; since AP-Analytics' Emails page (November 2026) every email
with a reader (report ready, receipts, invite reminders) is kept per reader
the same way, and only when it went to that submission's own reader (the
webhook also receives staging's test sends). Since December 2026 every event's replay-guard row
(`resend_webhook_event`) also names its email, the provider's message id and its `template`
tag, never the address, so AP-Analytics can count every email by template. The problems below are
what the decision accepts; the turn-off steps further down still work.

Resend enables open-tracking pixels and click-link wrapping by DEFAULT on
every verified domain. With tracking on:

- Every recipient's click hits `x.resend-links.com/...` before reaching
  `loveiq.org`. Resend logs the click (IP, UA, timestamp). The user sees
  the Resend redirect domain in their email client's hover preview.
- A 1×1 transparent pixel embedded in every HTML email fires on first
  render. Resend records "opened" + IP + UA.

Both behaviours have three problems for us:

1. **Privacy disclosure gap** — our privacy policy did not list Resend as
   a click/open tracking processor. Closed 2026-10-14 (privacy policy §7.3).
2. **Brand** — `resend-links.com` in hover-preview erodes trust on
   transactional emails (purchase confirms, share links).
3. **Compliance** — the open pixel is a tracking technology that requires
   consent in some EU jurisdictions; transactional emails arguably escape
   under legitimate interest, but marketing nurtures do not.

Resend's per-message override is NOT available in SDK v6.12 (the
`emails.send` payload accepts no `tracking` field — verified against
`node_modules/resend/dist/index.d.mts`). Tracking is controlled at the
DOMAIN level only.

### One-time disable (operator action)

1. Open Resend dashboard → Domains → `send.loveiq.org` (or whichever
   sending domain is verified for this project).
2. Toggle **Click tracking** OFF.
3. Toggle **Open tracking** OFF.
4. Save. Changes apply to ALL future sends from this domain.

There is no rollback gotcha — existing in-flight emails keep whatever
tracking config they were sent with; new sends pick up the new domain
config.

### Verification

Send a test email from any of our routes (e.g., trigger an invite reminder
manually) and inspect the raw HTML in the recipient inbox:

- Hover any link — destination should be the real `loveiq.org` URL, NOT
  `x.resend-links.com/...`.
- Search the HTML body for `<img` — no 1×1 tracking pixel pointing at
  Resend's domain should be present.

### Re-enabling

The path, as taken on 2026-10-14:

1. Update the privacy policy to disclose Resend as a click/open processor
   (done: §7.3).
2. Add the disclosure to the marketing-email opt-in copy at Q16015 (done:
   the guide line; T-11 version `2026-10-14`).
3. Re-enable in the Resend dashboard (clicks were on; the owner turns opens
   on after step 1 is deployed).

**Rotation checklist:**

1. Generate new key in the service dashboard
2. Update the value in Parameter Store `/loveiq/<stage>/app/`
3. Trigger "Deploy (AWS)" for that stage
4. Verify functionality (test form submissions)
5. Revoke/delete the old key
6. Log the rotation date

**Rotation reminders:** Set calendar reminders for:

- January 1, April 1, July 1, October 1 (quarterly review)

## Amazon SES switch (`EMAIL_PROVIDER`)

Every send goes through `shared/emails/mailer.ts`: Resend while `EMAIL_PROVIDER` is unset, Amazon
SES (account 674033097305, `eu-central-1`, configuration set `loveiq`) when it is `ses`. Resend's
contacts and audience calls stay on Resend, and the send paths still check `RESEND_API_KEY`: keep
it set. Switch only once SES production access is granted and the `loveiq.org` identity (DKIM)
and MAIL FROM `bounce.loveiq.org` verify.

1. **Set the env** in SSM Parameter Store, one SecureString per key under `/loveiq/<stage>/app/`
   (how: `infra/host/README.md`, "App environment"): `SES_ACCESS_KEY_ID` and
   `SES_SECRET_ACCESS_KEY` (the stage's send-only IAM user: `loveiq-ses-sender` for prod,
   `loveiq-ses-sender-staging` for staging), `SES_SNS_TOPIC_ARN`
   (`arn:aws:sns:eu-central-1:674033097305:loveiq-ses-events`, staging `…:loveiq-ses-events-staging`)
   and, on staging only, `SES_CONFIGURATION_SET=loveiq-staging` (prod uses the default `loveiq`).
   Leave `EMAIL_PROVIDER` unset, and deploy ("Deploy (AWS)"): sends stay on Resend.

2. **Subscribe the webhook**: an HTTPS subscription on that topic to
   `https://www.loveiq.org/api/ses/webhook` (staging: `https://staging.loveiq.org/api/ses/webhook`), with raw message delivery off (the webhook checks
   SNS's signed envelope). It confirms itself: the subscription reads "Confirmed" and the log has
   `SES webhook: SNS subscription confirmed`. The topic's delivery policy already retries for an
   hour, and only SES in our account may publish to it (both set 5 Dec 2026).
3. **Switch**: set `EMAIL_PROVIDER=ses` and deploy. `/api/health` now needs the SES keys, and the
   admin health page shows "Amazon SES (Email)".
4. **Watch the first sends**: `email_message_event` rows keyed by SES message ids
   (`resend_id`, about 60 characters), deliveries and opens arriving, AP-Analytics' Emails page
   still counting, and no `ses_webhook` alert in the ops channel (a refused message from one of our
   own topics, or a removed subscription). A refused send logs `SES <error>: …`; a broken
   account or setup (paused, unverified, bad keys) leaves due emails to retry, not failed.

**Rollback**: unset `EMAIL_PROVIDER` and deploy. Sends go back to Resend at once; events of
emails SES already sent keep arriving and are handled. Keep the Resend webhook until Resend is
retired.

## DNS email-authentication records (P-11)

Resend deliverability rests on three DNS records published on the sending
domain (`send.loveiq.org`). All three live in the DNS zone, not in code —
this section documents the canonical expected values so an operator can
diff against `dig` output during an incident.

### SPF (TXT record at apex of sending domain)

```text
v=spf1 include:_spf.resend.com -all
```

- `-all` (hard-fail) is intentional: Gmail and Outlook treat soft-fail
  `~all` as nearly a pass these days, so a third party that ever spoofs
  the apex domain still wins. We control all senders via Resend.
- If a future provider is added (e.g. a separate transactional service),
  EXPAND the include list before flipping providers — do NOT mix `-all`
  with a missing include or every legitimate send hard-fails.

### DKIM (2 CNAME records, selectors provided by Resend)

Resend issues two selectors per verified domain (`resend._domainkey` and
`resend2._domainkey`). Both CNAMEs MUST resolve and BOTH MUST be signed
on every outgoing message. Re-verify any time a new sending sub-domain is
added.

To check from a shell:

```text
dig TXT resend._domainkey.send.loveiq.org +short
dig TXT resend2._domainkey.send.loveiq.org +short
```

Both should return CNAME chains terminating at a Resend-hosted record.

### DMARC (TXT record at `_dmarc.<sending-domain>`)

Current policy:

```text
v=DMARC1; p=quarantine; rua=mailto:dmarc-reports@loveiq.org; pct=100; aspf=s; adkim=s
```

- `p=quarantine` (not `p=reject`) gives us a recovery window if a Resend
  outage briefly breaks DKIM — quarantine sends fail to the spam folder
  instead of being rejected outright. Move to `p=reject` once we have
  90 days of clean reports.
- `aspf=s` and `adkim=s` are strict alignment — the From: header domain
  must match the SPF Return-Path and DKIM-Signature `d=` exactly. Resend
  satisfies this by default.

### DKIM rotation cadence

- **Annual.** Resend rotates the underlying keys on a 12-month cycle; the
  selector CNAMEs do not change, so DNS does not need re-editing on the
  app side. Operator action is to confirm the two selectors still resolve
  during the annual security review.

### Monitoring

- `rua=mailto:dmarc-reports@loveiq.org` collects aggregate DMARC reports.
  Inspect quarterly: a spike in "fail" sources means either a spoofing
  attempt OR a new legitimate sender we forgot to add to SPF.
- Resend dashboard → Deliverability → Authentication status. Should be
  "Verified" for both DKIM selectors. A "Pending" or "Failed" line is the
  early warning before bulk inbox rejections.

## Stripe webhook IP allowlist (P-12)

We currently rely on **signature verification only** (`STRIPE_WEBHOOK_SECRET`
HMAC). Stripe publishes the list of webhook source IPs
(<https://stripe.com/files/ips/ips_webhooks.json>) but we do not enforce it
at the route level.

This is accepted-as-documented: the signature is a cryptographically strong
defense, and an attacker who somehow obtained the webhook secret would also
have the keys to fake the signature regardless of source IP. The IP
allowlist would add brittleness (Stripe updates the IP set without prior
notice) for marginal defense-in-depth.

**Operator note.** If this is ever revisited (e.g. an audit specifically
requests IP allowlisting), do it at the CloudFront WAF (`infra/README.md`), not in
the route handler. The route runs after the request reached the host, so adding
an IP check there preserves zero of the cost-avoidance the allowlist
would otherwise provide.

## Monitoring & alerts

- Watch the CloudWatch Logs group `/loveiq/<stage>/app` for spikes or 429/500s on `/api/survey` and `/api/contact`.
- Monitor the gateway and PostgREST streams of the same log group for insert anomalies and rate spikes; row-level auditing is not set up yet.
- Monitor Resend dashboard for bounce/complaint rates; alert on send failures.
- Add Google Search Console/GA alerts for traffic anomalies.

## Backups & exports

- RDS keeps point-in-time restore for 14 days on prod and 7 on staging, and `.github/workflows/db-backup.yml` keeps a weekly
  copy outside the database, encrypted with age, in the private Vercel Blob store `loveiq-db-backups` for 30 days.
  When the repository variables `AWS_BACKUP_ROLE_ARN` and `AWS_BACKUP_BUCKET` are set, the same copy also goes to an S3 bucket with Object Lock
  in the AWS backup account (OIDC role, PutObject only; the bucket's lifecycle expires it).
  Where they are, who holds the key, and how to restore: `docs/runbooks/DISASTER_RECOVERY.md` §1.
- A copy decrypted on a laptop is every customer's data in plain text: delete it when done.

## Jarvis sign-in (company brain, `/api/mcp`)

Since 2026-09-26 each person signs in to Jarvis as themselves. Supabase Auth's OAuth 2.1
server issues the tokens, and `/jarvis/connect` is its authorization path. The operator
detail is in `docs/runbooks/COMPANY_BRAIN.md` ("Connecting Claude to it").

- **Membership is the people registry:** an `@loveiq.org` address on an active person in
  `brain_person`. It is checked on every call, cached for at most a minute, so setting
  `active = false` revokes every client that person connected.
- **Tokens are verified by Supabase** (`/auth/v1/user`, which checks the signature and
  that the session still exists). Only tokens carrying a `client_id` (OAuth-issued) are
  accepted. An admin-panel session token is not a Jarvis sign-in.
- **Open client registration is safe only with the callback allowlist.** Approvals go
  back only to claude.ai, claude.com or localhost (Claude Code). Any other app is refused
  on the consent page and in `/api/jarvis/decision`. That includes a request Supabase
  approves on its own because the person allowed the app before: consent is kept per app,
  not per return address, so the address is checked again there (fixed 2026-09-27; before
  that, an app allowed once through Claude could collect codes at another address).
- **The authorization id is checked before it reaches Supabase** (32 letters and digits).
  The SDK puts it into the request path unencoded.
- **Signing out on the page ends that browser's session only.** An unreadable registry is
  a 503, never a sign-out.
- **Staff accounts in Supabase Auth reach no data directly.** Every public table's RLS
  policy is `service_role` only, and no function is executable by `authenticated` that
  `anon` could not already run (checked 2026-09-26). Creating an auth user for a member
  therefore grants nothing but the Jarvis sign-in.
- **The shared `LOVEIQ_MCP_TOKEN`** remains for the unattended jobs. Rotate it after
  everyone has connected as themselves. Its calls log as `actor = 'shared'`.

## Admin sign-in: the team password (since 2026-11-22)

Eman's decision (22 Nov 2026): the admin signs in with one password for the whole team, as staging's
`/login` does, instead of an emailed link per person. He chose it knowing the trade-offs below.

- **How it works.** `/admin/login` asks only for the password. `POST /api/admin/login` (CSRF first,
  5 tries a minute per address) has Supabase Auth check it as the password of the team account
  `ap-team@loveiq.org` (`shared/auth/admin-team.ts`), mixed first with the server-only secret
  `ADMIN_TEAM_PASSWORD_SECRET` (HMAC-SHA256). Supabase's own sign-in endpoint is open to anyone with
  the project's public key, so the team password alone opens nothing there. The account must be in
  `admin_users` (role `admin`): if it is not, the new session is ended and the answer is a wrong
  password's (same status, body and headers). Every sign-in writes a `login` row to
  `admin_audit_log` and posts "Admin login with the team password" to #ops.
- **Only the team account opens the admin.** `proxy.ts` refuses any other session on every
  `/admin` page and `/api/admin` call, and the one-time link's callback refuses any other account.
  A session made elsewhere on the site (a Jarvis sign-in code, a teammate's own account, still in
  `admin_users`) shares the cookie but opens nothing. So the ways in are the password, and an
  operator's one-time link for the team account (`generate_link` with the service key, never
  emailed).
- **Shared account, so nothing ends the teammates' sessions:** not a sign-in, not a sign-out
  (`signOut({ scope: "local" })`, this browser only), not the callback's refusals (also local).
- **Idle.** After 30 minutes without activity, or with no activity stamp at all (every sign-in
  writes one; it lives 7 days, the session cookie 400), the proxy sends the browser back to the
  sign-in and keeps refusing until a sign-in writes a fresh stamp. The Supabase session itself
  stays, opening nothing.
- **The session cookies** are `httpOnly` (forced in `sign-in.ts`, the proxy's refresh in
  `shared/auth/supabase-middleware.ts` and `features/admin/server/supabase-server.ts`; the SDK's own
  default leaves them readable by page scripts, and nothing in the browser reads them).
- **What it costs.** Everyone signed in is the same admin: the audit log, saved filters and the
  explorer's unlocks no longer say who. Whoever has the password can read raw survey answers and
  send emails to customers. The password is in Notion and indexed by the brain (his choice), so
  anyone with Notion or Jarvis access has it.
- **Where it lives.** The row "AP-Analytics admin (loveiq.org/admin)" in Notion's Company Accounts
  Directory (Operations & Admin), where the team keeps its log-ins; the brain indexes that
  database, `pass` column included. Supabase holds only the mixed value (bcrypt), the same in
  production and staging. The secret is in AWS SSM Parameter Store (`/loveiq/prod/app/` and
  `/loveiq/staging/app/`) and in Eman's Keychain (`loveiq-admin-team-password-secret`).
- **Keep `ap-team@loveiq.org` an address nobody receives mail at.** Supabase emails a sign-in or
  recovery link to an account's address to anyone who asks with the public key, so a mailbox,
  group or catch-all for it would be a way in without the password.
- **Change it** (a leaver, or a leak): pick a new random password of 29+ characters (a password
  generator's, never a memorable one), compute the value Supabase must hold,
  `node -e 'console.log(require("crypto").createHmac("sha256", process.env.ADMIN_TEAM_PASSWORD_SECRET).update(process.argv[1]).digest("base64url"))' '<new password>'`
  with the secret in the environment, set it on `ap-team@loveiq.org` on both stages
  (`PUT /auth/v1/admin/users/<id>` with the service key, `{"password": "<that value>"}`), end its
  open sessions (`DELETE FROM auth.sessions WHERE user_id = '<id>'`), then update the Notion row.
  A leaver's own account opens nothing in the admin already. Changing the secret itself needs the
  same `PUT` with the new mix, and a "Deploy (AWS)".
- **Jarvis shares the session cookie.** `/jarvis/connect` reads the same Supabase session, so a
  browser signed in to the admin says "`ap-team@loveiq.org` cannot use Jarvis" there; its "Sign
  out" (this browser only) and the person's own code fix it, after which the admin asks for the
  password again.

## Admin sign-in return path (`next`)

Since 2026-10-16 a link to an AP-Analytics view keeps its view through the sign-in. `proxy.ts`
sends a signed-out (or idle) visitor to `/admin/login?next=<the page>`, the login page posts
`next` with the password, and `/api/admin/login` answers with it after the session, allowlist and
audit steps; the page then opens it. An operator's one-time link carries it the same way to
`/admin/auth/callback`.

- **Every hop reads it through `safeAdminNext` (`shared/url/admin-next.ts`)**, so it cannot
  become an open redirect. Only a same-site path passes: it starts with `/admin/`, uses only
  letters, digits and `- . _ ~ / ? & = #`, and has no `//` and no `..` segment. That leaves out
  backslashes, schemes, `@`, whitespace and all percent-encoding (an encoded `//` or `\`).
  Anything else is dropped and the sign-in lands on `/admin/ap`, as before.
- `shared/url/tests/admin-next.test.ts` lists the hostile forms it refuses (`//evil.com`,
  `/\evil.com`, `/admin/..//evil`, `%2F%2F`, `https://…`, `/admin@evil.com` and more), and the
  login, callback and proxy tests check each hop. The login's CSRF check, rate limit and
  allowlist are unchanged; a bad `next` never fails a sign-in, it is only left off the link.

## Abuse protection

- Rate limit and cooldown on `/api/survey` and `/api/contact` (in place).
- Honeypot field on forms; consider adding CAPTCHA via env-flagged toggle if abuse increases.
- Keep generic error messages to avoid information disclosure.

## Secure headers & CSP

- Security headers are set in `proxy.ts` (HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, CSP). The CSP is a host allowlist with `'unsafe-inline'` scripts: a nonce-based policy was tried and blocked React hydration in Safari (see the comment in `proxy.ts`).
- If you add new third-party scripts/resources, update CSP in `proxy.ts` accordingly.
- Inline scripts still take the `nonce` prop passed from the layout, but that alone does not make a nonce-based policy safe again: Next.js's own bootstrap and streaming scripts carry no nonce, which is what broke Safari. Restoring one needs those covered first and a hydration check in Safari.
- Measurement hosts (GA4, Google Ads) belong in both `img-src` and `connect-src`: a browser may send the same ping as an image or as a request, and Safari sends Google Ads conversions as images. `shared/auth/tests/proxy.test.ts` checks both directives.
- **SRI (Subresource Integrity):** Google Analytics and reCAPTCHA don't support SRI hashes because their scripts change dynamically. The `script-src` host allowlist limits which origins can serve scripts.

## Dependencies

- Run `npm audit` regularly; patch high/critical issues. Avoid shipping dev-only tooling to production if not needed.
- **Automated scanning**: See `.github/workflows/security.yml` for comprehensive dependency scanning
- **SBOM**: Software Bill of Materials generated on every build (90-day retention)
- **Dependabot**: Configured in `.github/dependabot.yml` for automated security updates

## Security Scanning

The repository uses multiple layers of automated security scanning:

### 1. Secret Scanning (TruffleHog)

- Runs on every push, PR, and weekly (`.github/workflows/security.yml`).
- Scans the **last 10 commits** (`fetch-depth: 10`), `--only-verified` — recent
  leaks are caught; older history / unverified patterns are NOT. A periodic
  full-history scan is a known gap (see CI/CD enforcement below).
- Fails the job if verified secrets are detected.

### 2. SAST - Static Analysis

- **Semgrep**: runs in a digest-pinned container; **note** the SARIF output is
  not uploaded (requires GitHub Advanced Security) and the job does not yet fail
  on findings — results are in the workflow logs only.
- **CodeQL**: `security-extended` / `security-and-quality` queries, but
  `upload: false` (no GHAS) — findings are computed, not surfaced in the Security
  tab and not gated. See CI/CD enforcement below for the path to make SAST gate.

### 3. Dependency Scanning

- **npm audit** (`--audit-level=high`): **blocks the merge** in `ci.yml` (Dependabot PRs exempted) and runs again in `security.yml`.
- **OSV-Scanner**: pinned binary (sha256-verified), config in `.osv-scanner.toml`.
- **Accepted advisories**: `.osv-scanner.toml` is the one list of reviewed exceptions,
  and both scanners in `security.yml` read it: OSV natively, npm audit through
  `scripts/npm-audit-gate.mjs`. Every entry needs a `reason`. An entry for a bug that
  upstream has not fixed yet also gets an `ignoreUntil` date; once it passes, both
  scanners fail again, so someone looks again. The blocking audit in `ci.yml` covers
  production dependencies only and accepts nothing.
- **SBOM generation**: CycloneDX format, stored as a 90-day artifact (not signed/attested).
- **Dependency Review**: currently **disabled** (commented out in `security.yml`; requires GHAS for private repos). npm audit + OSV cover the gap.

### 4. Custom Security Rules

- API routes must have CSRF protection, rate limiting, Zod validation
- Checks for dangerous patterns (eval, dangerouslySetInnerHTML)
- Verifies security headers in middleware
- Scans build output for leaked secrets

### 5. Enhanced Linting

- `eslint-plugin-security` for security anti-patterns
- `eslint-plugin-no-secrets` for secret detection
- Custom rules in `eslint.config.mjs`

## CI/CD enforcement (branch protection: partly on)

**Corrected 2026-09-19.** This section used to say branch protection was a paid
feature we could not have. That was wrong on both counts, and it had been used
as the reason not to pursue it: `loveiqhq/loveiq` is a **public** repository, so
protected branches are free on every GitHub plan — and the organisation is on
**Team** anyway, which includes them for private repos too. It costs nothing.
`main` had simply never had a rule (`404 Branch not protected`).

**What is enabled on `main` now:**

|                        |                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------ |
| Force pushes           | **blocked**                                                                          |
| Branch deletion        | **blocked**                                                                          |
| Required pull request  | **required** (0 approvals) — enabled 2026-09-19, see below                           |
| Required status checks | **`Lint`, `Test`, `Build`** (2026-09-19), **`E2E`** (2026-11-28)                     |
| Auto-merge             | **off, deliberately** (Eman, 2026-11-28): every PR into `main` is merged by a person |
| Admin bypass           | allowed (`enforce_admins: false`), deliberately — see below                          |

Verified by attempting both against an identically-configured throwaway branch:
`remote rejected … (protected branch hook declined)`.

**Why the other two were off until 2026-09-19** (kept as history; both are on now —
the table above is the current state). Requiring a pull request or a green
status check also blocks direct pushes, and `main` takes around twenty a day from
several people and agent sessions. Turning it on mid-stream would stop everyone
working, so it is staged rather than skipped: it is the prerequisite for letting
anything merge its own work, and it goes on at the same time as that, not before.

To enable it when that day comes:

```bash
gh api -X PUT repos/loveiqhq/loveiq/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": { "strict": true, "contexts": ["build"] },
  "enforce_admins": false,
  "required_pull_request_reviews": { "required_approving_review_count": 1 },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
```

**Enabled 2026-09-19, after the above.** `main` now also requires a pull request
and green checks before merge: `Lint`, `Test`, `Build`, and `E2E` since 2026-11-28 (the
summary of the sharded browser tests):

```bash
gh api repos/loveiqhq/loveiq/branches/main/protection --jq \
  '{checks:.required_status_checks.contexts, pr:(.required_pull_request_reviews!=null)}'
```

Three choices in that rule worth knowing, because each was deliberate:

- **Zero required approvals.** The rule is "nothing reaches `main` without a PR
  and green CI", not "someone must click approve". GitHub forbids approving your
  own pull request, so requiring one approval would stop a two-person team from
  merging anything at all.
- **`strict: false`.** Requiring branches to be up to date would force a rebase
  on every PR each time `main` moves, and `main` moves about twenty times a day.
- **`enforce_admins: false`, and admins really do bypass it** — verified, a direct
  admin push to `main` succeeds with a warning. That is the intended shape: the
  rule exists to stop AUTOMATION merging its own work, and the automation runs on
  `GITHUB_TOKEN`, which is not an admin. It pushes a feature branch and opens a
  draft; it cannot reach `main`. Do not read the rule as protection against a
  human with admin rights, because it is not one.

### Letting the pipeline propose fixes (`generate-fix.yml`)

It authenticates with the **team Claude subscription, not an API key**:

```bash
claude setup-token     # requires a Claude subscription; prints a long-lived token
```

Add the result as the repository secret `CLAUDE_CODE_OAUTH_TOKEN`. Without it the
workflow skips with a warning rather than failing. Nothing it writes can merge
itself: `scripts/prove-fix.mjs` refuses any diff outside presentation code, and
the pull request it opens is reviewed and merged by a person.

**It also needs one organisation setting, and nothing in this repository can see
it.** At <https://github.com/organizations/loveiqhq/settings/actions>, under
**Workflow permissions**, _"Allow GitHub Actions to create and approve pull
requests"_ must be ticked. It was off until 2026-09-20, which is why no workflow
in this repository had ever opened a pull request — every attempt died with
`GitHub Actions is not permitted to create or approve pull requests`, including
`scripts/lib/replay-pr.mjs`, which had therefore never once worked since it was
written. The proof runs, the branch is pushed, and only the last step fails, so
the run looks like a proof failure and is not one. Check it from here, which
needs no `admin:org`:

```bash
gh api repos/loveiqhq/loveiq/actions/permissions/workflow \
  --jq '.can_approve_pull_request_reviews'   # must be true
```

Leave the radio buttons on **read-only**; each workflow declares the write
permissions it needs. The one thing to watch: that same checkbox also lets
Actions _approve_ a pull request. Harmless today because `main` requires **zero**
approvals, so an approval buys nothing — but if approvals ever become the human
gate, this checkbox has to be reconsidered at the same time, or automation could
satisfy its own gate.

A red commit can still reach `main` when pushed by an admin, so the layered
enforcement below is still what actually holds, and is not redundant:

### A dependency check must not turn someone else's outage into ours

`npm audit` calls a registry endpoint. On 2026-09-19 that endpoint answered
`503 Service Unavailable — We are currently performing maintenance` for the
better part of an hour, and because `Lint` and `Build` had just become required
checks, **nothing in the repository could be merged by anyone** while it lasted.

Both audit steps (`ci.yml` and `security.yml`) now tell the two cases apart:

| what came back                                      | what it means               | what happens             |
| --------------------------------------------------- | --------------------------- | ------------------------ |
| a parseable report with high or critical advisories | a finding                   | **build fails**          |
| a parseable report with none                        | we are clean                | passes                   |
| nothing parseable                                   | the registry did not answer | **warns**, does not fail |

The distinction is `metadata.vulnerabilities` in the `--json` output. An
unreadable report is a gap in our visibility, not a verdict about our
dependencies, and a check that is red for reasons nobody can act on is one
people learn to scroll past. `security.yml` then subtracts the advisories
accepted in `.osv-scanner.toml` (see Dependency Scanning above).
`__tests__/scripts/npm-audit-gate.test.ts` pins the counting, including the
three shapes an outage actually takes and an acceptance that has expired.

### Every action is pinned to a commit, never a tag

A tag is a movable pointer: whoever controls an action's repository can make
`@v4` mean different code tomorrow, and that code runs with our secrets. A
commit cannot move. `survey-db-sync.yml` was the last workflow still trusting a
tag — found by hand on 2026-09-19, which is exactly the kind of check that
should not depend on someone looking, so
`__tests__/scripts/workflow-pinning.test.ts` now enforces it across every
workflow. Commented-out `uses:` lines are ignored, since they execute nothing.
The same goes for a container an action pulls: the TruffleHog action runs
`ghcr.io/trufflesecurity/trufflehog:<version>` and defaults to `latest`, so
`security.yml` pins `version` to a digest, which that test also checks.
Dependabot does not update it; move it together with the action's `uses:` pin.

### Layer 1 — local pre-push gate (preventive)

`.husky/pre-push` runs `lint` + `typecheck` + `test` + `docs:check` before any
push — the same checks as the CI `lint` and `test` jobs. For our small team that
pushes from local, this is the primary gate. It is bypassable with
`git push --no-verify`; don't, except for a documented emergency.

### Layer 2 — CI red-main alert (detective)

`ci.yml` runs the full gate on every push to `main`. The `notify-failure` job
fires a **Slack alert** the instant `lint`/`test`/`integration`/`build` fail on
`main`, so a bad commit is caught in minutes and can be reverted before/just
after it deploys. It reuses the existing `SLACK_COMMITS_WEBHOOK_URL` Actions
secret (posts to the commits channel); the job no-ops safely if that secret is
unset.

### Layer 3 — build gate (preventive, for compile errors)

Production deploys only when someone runs "Deploy (AWS)" and approves it in `aws-production`. The image build fails on a broken `next build`, so a build-breaking
commit cannot reach production — prod stays on the last good deploy. This does not
catch logic/test failures that still compile (Layers 1–2 do).

### Layer 4 — review convention (social)

`.github/CODEOWNERS` auto-requests review from both owners on PRs and the PR
template carries the checklist. Unenforced without branch protection, but it
keeps the 2-reviewer norm visible.

### Revert-red-main runbook

On a Layer-2 alert: open the linked Actions run, confirm the failure is real
(not flaky), then `git revert <sha> && git push` (fastest, keeps history) — or by
re-running "Deploy (AWS)" for the last good commit while the fix is
prepared (see `DISASTER_RECOVERY.md` §2). Then fix forward.

### If the plan is upgraded (Team/Enterprise)

Add a ruleset on `main` (and `staging`): require status checks `Lint`, `Test`,
`Build` (+ `Documentation Impact Check` on PRs, `docs-truth` on doc paths);
require Code-Owner review (≥1) with stale-approval dismissal; require linear
history; block force-push + deletion. Also enable **Require signed commits** once
contributors have signing keys — signed tags give `release.yml` the provenance
the pipeline otherwise lacks (no SBOM signing / SLSA today).

### Other known gaps (tracked / accepted)

- **SAST gating:** Semgrep now **fails the job on error-severity findings** with
  the explicit rule packs (`security.yml`; the old `--config auto` ignored them).
  CodeQL still runs with `upload: false` — surfacing it in the Security tab needs
  GHAS (paid); the Semgrep error-gate is the free substitute.
- **Secret scan depth:** TruffleHog scans only the last 10 commits; add a
  scheduled full-history (`fetch-depth: 0`) scan to catch older leaks.
- **Dependency Review** is GHAS-gated and disabled; `npm audit --audit-level=high`
  (blocks merge) + OSV-Scanner cover dependency CVEs.
- **E2E is a required check since 2026-11-28**: `ci.yml` runs it on every push
  to `main` and every pull request from a branch in this repository
  (Dependabot's included; PRs from forks are skipped), as 19 shards summed up by
  the `E2E` check, which branch protection requires with Lint, Test and Build.
- **Prod deploy gating** is the `aws-production` GitHub environment approval on
  "Deploy (AWS)" (`.github/workflows/deploy.yml`). Merging to `main` does not deploy.
  The revert runbook above is the rollback path.

## Report tokens in analytics (database closed, analytics ACCEPTED 2026-09-20)

`/report/<token>` is how a paid report is opened. **The token is the auth** — it
does not expire, there is no second factor, and the page behind it is an
intimate psychological profile. Anywhere that URL is stored is a credential
store.

**Closed:** `ux_finding.url_path` stored the live path verbatim — 14 rows
holding 13 distinct working tokens three days after the table was created, one
more with every report finding. The verifier now redacts to
`/report/<redacted>` before writing (`scripts/lib/redact-report-token.mjs`) and
the existing rows were scrubbed. The probe still gets the real path inside the
run, so reproduction on the reader's own report is unaffected; only what
PERSISTS is redacted.

**Closed 2026-09-21, and the reason the first pass missed it:** that audit
checked the table it had just built. `analytics_event.metadata` had been storing
the same credential since **2026-05-22** — 2,424 rows across `scroll_depth_25`,
`_50`, `_75`, `_100` and `rage_click`, still writing daily — because
`trackScrollDepth`/`trackRageClick` call `persistAnalyticsEvent` with
`pathname`, and `pathname` carries `location.search`. Nothing analytical was
lost by redacting it: every row already carries `survey_submission_id`. (Since
2026-09-23 campaign and ad-click parameters — `utm_*`, `gclid`, `gbraid` and
the rest — are stripped by `withoutTrackingParams` in `shared/url/utm.ts`: in
the browser before the tap tracker sends `pathname`, and again where the
verifier reads a tap (`sessionClickTarget`), because PostHog keeps the older
events for 30 days. They identify one person's ad click and their search
words, and the dead-control probe was replaying them against production. The
token is still redacted on the server, not there, for the reason above.) `ux_finding.probe_runs[].tail` held one too, one column
over from the `url_path` that had just been fixed —
`verify-dead-click-target.mjs` prints "what this reader tapped at /report/rpt_…"
and that line is stored verbatim. `brain_query.args` held four.

**Two shapes, not one.** 403 of the 2,424 carry the token as a QUERY PARAMETER
(`/checkout?plan=…&token=rpt_…`), not in a `/report/` path. A guard keyed on
`/report/` cleans 2,021 rows, leaves 403 and every future checkout event, and
reports success. `shared/format/redact-report-token.ts` handles the path form
first (keeping the `/report/<redacted>` shape the digest reads) and then matches
the credential itself anywhere else. Every token in `report_access_token` is
exactly `rpt_` plus 20 alphanumerics, 2,114 of 2,114.

**Scrub after the guard is live, not before.** The 2026-09-21 scrub ran the day
before its guard reached production (PR #240, merged 2026-09-22 09:42 UTC), so
the ten rows written in between — 21 Sep 19:01 to 22 Sep 06:57 UTC, every one a
live `/report/rpt_…` — kept their tokens until the sweep below found them on
2026-09-23. They are scrubbed. A scrub proves the table was clean at that
moment; only the sweep, re-run after the deploy, proves it stayed clean.

**Enumerate, do not re-check.** The way to answer "where is this credential" is
to sweep every `text`/`jsonb` column in the schema, not to revisit the table the
last fix named. Doing that found eight places. Three were incidental and are now
closed; the other five are FUNCTIONAL and must not be scrubbed:

| where                                     | rows  | why it is there                             |
| ----------------------------------------- | ----- | ------------------------------------------- |
| `report_access_token.token`               | 2,114 | the token table itself                      |
| `personal_report.url`                     | 2,099 | the report's own address                    |
| `report_price_quote.metadata.reportToken` | 6,584 | pricing locks + nurture promos key off it   |
| `payment.metadata.reportToken`            | 388   | how fulfilment knows which report to unlock |
| `payment_webhook_event.event_data`        | 389   | Stripe's own payload, kept for replay/audit |

Re-run the sweep any time:

```sql
do $$ declare r record; n bigint; begin
  create temp table if not exists tok(t text, c text, hits bigint); delete from tok;
  for r in select c.table_name t, c.column_name col from information_schema.columns c
    join information_schema.tables tb on tb.table_name=c.table_name and tb.table_schema=c.table_schema
    where c.table_schema='public' and tb.table_type='BASE TABLE'
      and c.data_type in ('text','character varying','jsonb','json') loop
    begin execute format('select count(*) from public.%I where %I::text ~ ''rpt_[A-Za-z0-9]{8,}''', r.t, r.col) into n;
      if n > 0 then insert into tok values (r.t, r.col, n); end if;
    exception when others then null; end;
  end loop; end $$;
select * from tok order by hits desc;
```

**NOT closed, and deliberately stated rather than quietly left:** PostHog holds
the same URLs — 3,041 events in seven days with a live token in
`$current_url`, plus the replay's own rrweb stream. A `sanitize_properties`
hook would clean the event properties and **would not touch the replay**, which
renders the URL from the recording itself, so it would look like a fix without
being one. Anyone who can open a session replay can open that reader's report.

**And it is TWO recorders, not one.** Microsoft Clarity also loads in
production (`public/clarity-init.js`, gated on `productionAnalyticsEnabled`) and
records the same URLs, in a separate vendor with a separate access list and its
own masking configured in the Clarity dashboard rather than in this repo. Any
decision below has to be applied there too, or it is half a decision — and
Clarity is the easier one to forget, because nothing in the codebase configures
what it captures.

Access today is four PostHog members, all `@loveiq.org`, so this is internal
exposure rather than public. That is a reason to decide calmly, not a reason it
is fine: the data is special-category-adjacent under GDPR and the principle is
data minimisation.

The real options, none of them free:

- Stop putting the token in the path (signed short-lived URL, or token in a
  cookie set by a one-time link). Correct, and a product change.
- Exclude `/report/*` from session recording (`session_recording_url_blocklist_config`,
  currently `[]`). Cheap and immediate, and it removes exactly the recordings
  the UX-review pipeline exists to watch.
- Accept it, and write down that it was a decision.

**DECIDED 2026-09-20 (Eman): accept it.** The report URLs stay in PostHog and
in Clarity. This is a decision, not an oversight, and it is recorded here so
the next person to find it does not spend an evening rediscovering it and does
not "fix" it by blocklisting `/report/*` from session recording — which would
delete exactly the recordings the UX-review pipeline exists to watch.

What that acceptance is scoped to, so the scope is not quietly widened later:

- **Four internal `@loveiq.org` accounts**, today. If PostHog or Clarity access
  is granted to anyone outside the company — a contractor, an agency, a support
  vendor — this decision has to be taken again, because it was made about that
  access list and nothing else.
- **The URL only.** Inputs stay masked (`maskAllInputs: true`). If masking is
  ever relaxed, this is a different question.
- **Not the database.** `ux_finding.url_path` is redacted and stays redacted;
  that half was closed on the same day and is not part of what was accepted.

Check the current state with:

```bash
curl -s "https://eu.posthog.com/api/projects/244778/" -H "Authorization: Bearer $POSTHOG_API_KEY" \
  | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['session_recording_masking_config'], d['session_recording_url_blocklist_config'])"
```

Inputs are already masked project-wide (`maskAllInputs: true`); this is about
the URL, which masking does not cover.

## Incident response

- On suspected compromise: rotate the database and Resend keys (Parameter Store, then "Deploy (AWS)"), invalidate sessions if added later, and review CloudWatch Logs. Notify affected users if data exposure is confirmed.
- Review GitHub Security tab for any active alerts
- Check TruffleHog and CodeQL findings for indicators of compromise
- Generate fresh SBOM to audit all dependencies
