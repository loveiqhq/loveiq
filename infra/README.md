# AWS infrastructure

LoveIQ's AWS setup as code (AWS CDK, TypeScript), Frankfurt (`eu-central-1`). A separate
package: its own dependencies, lockfile and tests. Run every command inside `infra/`. The app's
root lint, typecheck, tests and docs checks skip this folder.

Plan and reasoning: Notion "Cloud hosting: stay or move" and the move plan (29 Nov 2026).

## What it builds

Two stages, `prod` and `staging`, plus `backup`. Until AWS raises our account limit, prod and
staging share one account, and `backup` is deployed to the management account (445224746181):

- No two resources share a name (`npm test` checks), and each host, deploy role and secret
  reaches only its own stage. Prod's image registry is `loveiq-prod-web`, staging's `loveiq-web`.
- An account has one GitHub sign-in provider. Staging's `Ci` stack made it; prod's uses it
  (`createsGithubProvider` in `infra/lib/config.ts`). It stays if that stack is deleted, so a
  stack that later replaces it in this account must not create another.
- No GitHub role deploys infrastructure: through the CDK bootstrap roles it would reach the
  whole account, prod included, and a pull request reaches `main` with green checks alone (no
  approval required). Infra deploys stay manual.

When the limit rises, staging moves to its own account and prod stays where it is.

| Stack                    | Region       | What                                                                                                                                                                                                                         |
| ------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LoveIQ-<stage>-Alerts`  | eu-central-1 | Alarm topic.                                                                                                                                                                                                                 |
| `LoveIQ-<stage>-Network` | eu-central-1 | Dual-stack VPC, 2 zones, no NAT gateway. Database subnets have no internet route.                                                                                                                                            |
| `LoveIQ-<stage>-Data`    | eu-central-1 | RDS PostgreSQL 17: private, encrypted, TLS only, point-in-time recovery (14 days prod, 7 staging), alarms.                                                                                                                   |
| `LoveIQ-<stage>-Host`    | eu-central-1 | The EC2 host (Docker Compose, see `infra/host/`), Elastic IP, recover and reboot alarms, image registry, static-files bucket, host role (its own parameters only), host watch alarms, Route 53 sub-zone for the origin name. |
| `LoveIQ-<stage>-Edge`    | us-east-1    | CloudFront, WAF, the viewer-request function, certificates, and (prod) the alias-domain redirects.                                                                                                                           |
| `LoveIQ-<stage>-Ci`      | eu-central-1 | Keyless GitHub role `deploy` (deploy.yml). No GitHub role deploys infrastructure.                                                                                                                                            |
| `LoveIQ-<stage>-Sites`   | us-east-1    | Prod: appliedpsychometrics.org and novutalent.com (S3, CloudFront, vercel.json's headers and redirects, a GitHub deploy role per site repository). The first's Libido Blueprint paths go to the app. Staging: a copy of it.  |
| `LoveIQ-backup`          | eu-central-1 | Management account: the weekly database dumps, locked for 28 days, gone after 30.                                                                                                                                            |

Logs: Vector on each host ships every container's output to CloudWatch Logs, group
`/loveiq/<stage>/app` (30 days, one stream per service). Read them with
`aws logs tail /loveiq/prod/app --follow` or CloudWatch Logs Insights.

Request path: viewer → CloudFront (TLS, WAF, host allow-list) → Origin Shield in Frankfurt
(one layer next to the host, so distant edges don't reopen connections to it) → Caddy on the host
(only CloudFront's address ranges, and only with the `X-Origin-Verify` header) → Next.js. Static
`/_next/static` files come from S3. `/relay/*` goes
straight to PostHog EU.

`appliedpsychometrics.org/libido-blueprint` takes the same path from its own distribution
(`LoveIQ-prod-Sites`): the same origin, cache rules and WAF, from `infra/lib/app-behaviors.ts`. Only
the paths in `appPaths` (`infra/lib/sites-stack.ts`) reach the app there; a new API route the Libido
Blueprint calls has to be added to it (a test reads the feature's code and fails) and deployed by hand.

`staging.appliedpsychometrics.org` (`LoveIQ-staging-Sites`) is a copy of that site for looking at a
change before it goes live: the website repository's `staging` branch deploys to it, its Libido
Blueprint is staging's app behind the staging password, and it asks search engines to stay away. Its
other pages have no password: they are in a public repository anyway. To set it up:

1. Deploy the stack: `npx cdk deploy LoveIQ-staging-Sites -c stage=staging -c account=<12-digit id>`.
   It waits for the certificate, so add the CNAME that ACM lists at united-domains meanwhile.
2. At united-domains, point `staging.appliedpsychometrics.org` (CNAME) at the stack's
   `AppliedPsychometricsDomainName` output.
3. Add the name to staging's `HOST_SITE_HOSTS` (`infra/host/README.md`) and deploy staging's app.
4. In the website repository, set the variables `STAGING_AWS_DEPLOY_ROLE_ARN`,
   `STAGING_AWS_SITE_BUCKET`, `STAGING_AWS_DISTRIBUTION_ID` and `STAGING_SITE_ORIGIN` from the
   stack's outputs, then push its `staging` branch.

## Commands

```sh
cd infra
npm ci
npm run build && npm test   # typecheck + assertion tests, no AWS access needed
npx cdk diff   --all -c stage=staging -c account=<12-digit id>
npx cdk deploy --all -c stage=staging -c account=<12-digit id>
npx cdk deploy LoveIQ-backup -c stage=backup -c account=<12-digit id>
```

Always `diff` first and read it: a replaced database or host shows as `[-]` plus `[+]`.

## One-time steps outside CDK

1. **Bootstrap** each stage account in both regions:
   `npx cdk bootstrap aws://<id>/eu-central-1 aws://<id>/us-east-1`. The backup stack's account
   (the management account, bootstrapped 6 Dec 2026) needs `eu-central-1` only.
2. **CloudFront quota:** raise "Response timeout per origin" to 120 seconds (Service Quotas,
   us-east-1) before the first Edge deploy. Mira chat can take 75 seconds.
3. **Certificates:** the first Edge deploy waits until ACM validates. Add the CNAME records ACM
   lists to the zones at united-domains.
   **CAA trap:** a name that is still a CNAME to a host whose CAA record allows no Amazon CA
   makes ACM validation FAIL (staging, 1 Dec 2026, with Vercel's record). Check a name's CAA
   before its first certificate.
4. **Origin sub-zone:** after the Host deploy, add one NS record at united-domains for
   `aws.loveiq.org` (staging: `aws-staging.loveiq.org`) with the four name servers in the
   `OriginZoneNameServers` output. The main zones stay at united-domains.
5. **GitHub:**
   - Include `job_workflow_ref` in the repository's OIDC subject, so each role matches one
     workflow file on main: `gh api -X PUT repos/loveiqhq/loveiq/actions/oidc/customization/sub -F use_default=false -f 'include_claim_keys[]=repo' -f 'include_claim_keys[]=context' -f 'include_claim_keys[]=job_workflow_ref'`.
     No workflow used OIDC before this.
   - Create the environments `aws-staging` and `aws-production`, deployable from `main` only,
     with a required reviewer on production.
6. **Slack:** connect AWS Chatbot to `#prod-alerts` and subscribe both topics:
   `loveiq-<stage>-alerts` (eu-central-1) and `loveiq-<stage>-edge-alerts` (us-east-1).
7. **Google sign-in from AWS:** the host's token sidecar calls STS `GetWebIdentityToken`.
   Check that outbound identity federation is enabled for the account before relying on it.
8. **Secrets:** before the first deploy, put each app value in Parameter Store as a SecureString
   `/loveiq/<stage>/app/<KEY>` (eu-central-1; `infra/host/README.md`, "App environment"), and a
   random 48-character String `/loveiq/<stage>/origin-verify` in us-east-1 (CloudFront's header).

## Alarms (email to the stage's alerts topic)

| Alarm                                                                                                      | Means                                                                              | First look                                                            |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Host `DiskFilling`                                                                                         | root disk over 80%                                                                 | `docker system df`; `docker builder prune`                            |
| Host `LowMemory`                                                                                           | under 10% of the host's memory free for 15 min                                     | `docker stats`                                                        |
| Host `ContainerNearMemoryCap`                                                                              | a container above 80% of its `mem_limit` for 15 min                                | `journalctl -u loveiq-watch` names it; raise its cap or find the leak |
| Host `ContainerKilled`                                                                                     | the kernel killed a container for memory                                           | `journalctl -k \| grep "Killed process"`                              |
| Host `ContainerRestarted`                                                                                  | a container crashed and Docker restarted it                                        | `docker logs` of that container                                       |
| Host `ContainerUnhealthy`                                                                                  | a healthcheck failing for 10 min                                                   | `docker ps`                                                           |
| Host `WatchStopped`                                                                                        | no report from `infra/host/watch.sh` for 15 min                                    | the host itself, then `systemctl status loveiq-watch.timer`           |
| Host / Data `CpuHigh`                                                                                      | CPU above 85% (host) or 80% (database) for 15 min                                  | what is busy, then size up within the family                          |
| Data `LowMemory`, `LowStorage`, `ManyConnections`, `CpuCreditsCharged`; Host status checks; Edge `Edge5xx` | as named                                                                           |                                                                       |
| Edge `SiteDown` (prod)                                                                                     | `https://www.loveiq.org/api/health` failing from 3 outside regions for 3 min       | the other alarms, then DNS, certificate, WAF                          |
| Alerts `SesBounceRate`, `SesComplaintRate` (prod: the account's SES)                                       | bounces at 4% or complaints at 0.08% in an hour; AWS pauses sending near 5% / 0.1% | SES reputation metrics and the suppression list; what was just sent   |
| Alerts rule `GuardDutyFindings` (prod: the account)                                                        | a GuardDuty finding of medium severity or higher                                   | GuardDuty > Findings; the email names the type                        |

The host metrics come from `infra/host/watch.sh` (systemd timer `loveiq-watch`, every 5 minutes,
installed by `deploy.sh`) in namespace `LoveIQ/<stage>`, which only that stage's host may write.

## Safety

- CI (`infra.yml`) runs `vector validate` on `host/vector/vector.yaml` with the image
  `docker-compose.yml` pins: a config that does not compile would crash-loop log shipping.
- Prod stacks have termination protection. The database has deletion protection and leaves a
  snapshot if removed. The buckets and the image registry are kept if a stack is deleted.
- The database is reachable only from the host. The host has no SSH and takes HTTPS only from
  CloudFront. IMDSv2 is required.
- Secrets are in SSM Parameter Store (since 5 Dec 2026). `AmazonSSMManagedInstanceCore` lets every
  instance read any parameter by name, and prod and staging share an account, so each host's role
  denies every parameter except its own app path and origin value (the other stage's and its own
  `/loveiq/<stage>/db` logins included).
  No template holds a value: parameters are made by hand or script, never by CloudFormation.
- Prod's WAF counted for its first week (3–15 Dec 2026) and blocks since 15 Dec, except the rules our own traffic meets (body, cookie and size rules, a missing user agent, and the per-address rate rule), which still count (see `infra/lib/edge-stack.ts`). The EC2-metadata query rule counts in its group too but blocks by its label everywhere except Jarvis's OAuth sign-in page (`/auth/v1/oauth/authorize`, where it checks no query argument), whose localhost callback it took for an attack until 20 Dec 2026. To undo, set `waf: "count"` and deploy the Edge stack. Blocked requests, and the React rule's matches, are logged to S3 in Frankfurt (`aws-waf-logs-loveiq-prod-<account>`, made by the Alerts stack): kept 30 days, with the page, its query, the referring page, cookies and sign-in headers blanked (a report link carries its token in the page path).
  in `infra/lib/config.ts`.
- `npm test` asserts all of the above, plus the backup lock and the GitHub role bindings.

## Monthly cost, before credits

About $85 for prod: host $28, Elastic IP $3.65, disk $2.40, database about $30 with storage
and backups, CloudFront and WAF about $11, Route 53, secrets and alarms a few dollars.
Staging about $30, the backup bucket under $1.
