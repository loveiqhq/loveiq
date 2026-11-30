# Azure infrastructure (infra/)

LoveIQ runs on Microsoft Azure, West Europe (Netherlands), in one subscription. Everything here is Bicep.
Nothing in this folder talks to Azure on its own: the tests only compile the templates, and deploys are a
person running `infra/deploy.sh` or the manual `infra-deploy.yml` workflow. The decisions (region, Front Door
Standard, one subscription with a resource group per stage) are final; this file is the runbook.

The host runtime (Caddy, Compose, deployer, scripts) lives in `infra/host/` and is documented in its own README.
It is not Bicep: it ships to the VMs as a zip in blob container `host-bundle`.

## What exists

| Resource group      | Contents                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `rg-loveiq-shared`  | Front Door `afd-loveiq` (+ WAF policy), 8 DNS zones, ACR, ops storage, static storage, action group, GitHub identities  |
| `rg-loveiq-prod`    | VNet + NSG, VM `vm-loveiq-prod`, PostgreSQL `psql-loveiq-prod`, Key Vault `kv-loveiq-prod`, host identity, VM/DB alerts |
| `rg-loveiq-staging` | the same, smaller database, `staging` names                                                                             |
| `rg-loveiq-backup`  | immutable backup storage account, `id-gh-backup`                                                                        |
| subscription        | policy "allowed locations" (westeurope + global), $250/month budget with 50/80/100% alerts, resource groups             |

```text
infra/
  main.bicep          subscription scope: resource groups, policy, budget; picks one stack
  common/common.bicep    names, built-in role IDs, GitHub OIDC subject builder (exported)
  modules/            shared.bicep and stage.bicep compose the rest (network, host-vm, postgres, frontdoor, ...)
  params/             shared | staging | prod .bicepparam
  bicepconfig.json    strict linter rules
  deploy.sh           compile params, what-if, optionally create
  test/               vitest over the compiled ARM JSON:  npm run test:infra
  host/               host runtime (separate README)
```

One template, three stacks, deployed in this order: **shared, then staging, then prod**. Stage stacks read the
shared resources by their fixed names (`common/common.bicep`), so they never need shared outputs.

## Checks

```bash
bicep build infra/main.bicep && bicep lint infra/main.bicep   # also each params file via build-params
npm run test:infra                                            # assertions on the compiled templates
(cd infra/host && node --test)                                # host validators; the root vitest skips infra/**
```

CI (`infra.yml`) runs the same on PRs that touch `infra/`, with Bicep v0.49.2 pinned by SHA-256
(`.github/actions/install-bicep`). Bump the version and the checksum together.

## Design notes worth knowing

- **Network.** The NSG allows inbound 443 only from service tag `AzureFrontDoor.Backend` and everything from the
  Azure platform address 168.63.129.16; an explicit deny at priority 4096 overrides the default allow-VNet rule.
  No SSH. Caddy additionally rejects requests whose `X-Azure-FDID` is not our Front Door, or whose `X-Origin-Verify`
  is that stage's secret, which Front Door stamps on every app request (rule sets `ProdHeaders` and `StagingHeaders`,
  overwritten so a client value never survives). One `@secure()` param per stage, `originVerifySecretProd` and
  `originVerifySecretStaging` (env `LOVEIQ_ORIGIN_VERIFY_SECRET_PROD` / `_STAGING`, CI secrets
  `ORIGIN_VERIFY_SECRET_PROD` / `_STAGING`); put each into its own stage's `app-env` Key Vault secret as
  `ORIGIN_VERIFY_SECRET`. A secret is visible to anyone who can read the Front Door profile, which is why FDID is
  the primary check.
- **No health probes.** Every origin group has one origin (Caddy would 403 a probe anyway), so probes are off and
  there is no origin-health alert: the metric would have no data. Front Door 5xx and the VM/PostgreSQL alerts remain.
- **One identity per VM.** Only the user-assigned host identity, never a system-assigned one: caddy-dns/azure and the
  IMDS calls use the default identity. cloud-init writes `/etc/loveiq/host.env` (keys per `infra/host/README.md`);
  the Front Door ID is read from the existing profile at stage deploy time, so shared must exist first.
- **Static files are public on purpose.** Front Door Standard has no Private Link to storage, so the `static`
  container is anonymously readable (the files are public build output). Every other container is private and no
  account allows shared keys. Upload as `static/_next/static/...`; the route maps `/_next/static/*` to `/static`.
- **PostHog uses two origin groups** (`posthog` = eu.i.posthog.com, `posthog-assets` = eu-assets.i.posthog.com),
  not one group with two origins, because an origin group load-balances and PostHog needs `/relay/static/*` on the
  assets host and everything else on the ingest host.
- **Backups use version-level immutability**, not a container-level policy. The ARM API cannot create a container
  policy in the Locked state (locking is a separate call); version-level immutability can be deployed Locked, and
  needs versioning, which is on. Every blob version is immutable for 28 days and deleted by lifecycle at 30. The
  Locked state cannot be shortened or removed, ever, so add `param backupImmutabilityState = 'Unlocked'` to
  `params/shared.bicepparam` for rehearsals, and deploy Locked only when sure.
- **DNS.** Zones are created empty; records move later. The origin A records (`origin`, `origin-staging`) and the
  empty `_acme-challenge.<origin>` TXT record sets are created by the stage stacks. Each host identity gets DNS Zone
  Contributor on its own TXT record set only (record-set RBAC, per Microsoft Learn). Front Door domain-validation
  TXT records (`_dnsauth.*`) are written too, so a domain validates as soon as its zone is delegated.
- **Passwords and keys** come from environment variables read by the params files (`LOVEIQ_PG_ADMIN_PASSWORD_PROD`,
  `..._STAGING`, `LOVEIQ_ADMIN_SSH_PUBLIC_KEY`, `LOVEIQ_OPS_EMAIL`); nothing secret is in the repo. The database
  admin password is `@secure()` and at least 24 characters. Application secrets live in Key Vault, set by people.
- **WAF** starts in Detection. Switch `wafMode` in `params/shared.bicepparam` to `Prevention` after a week of logs.

## One-time manual steps, in order

1. **Tenant.** Sign in with the Microsoft account that owns the tenant. Turn on security defaults (MFA for everyone),
   create Entra users for Eman and Fatih, and give each a role on the subscription (Owner for Eman; Fatih as you decide).
   Check the subscription is the sponsorship one (credits only apply there).
2. **Resource providers.** `az provider register --wait --namespace <name>` for: `Microsoft.Authorization`,
   `Microsoft.Cdn`, `Microsoft.Compute`, `Microsoft.Consumption`, `Microsoft.ContainerRegistry`,
   `Microsoft.DBforPostgreSQL`, `Microsoft.Insights`, `Microsoft.KeyVault`, `Microsoft.ManagedIdentity`,
   `Microsoft.Network`, `Microsoft.PolicyInsights`, `Microsoft.Storage`. Then check quota: Standard BPSv2 family vCPUs
   in westeurope (need 4) and that Burstable PostgreSQL is offered there.
3. **First deploy, from a laptop** (`az login` as an Owner). This is the bootstrap: it creates `id-gh-infra` and,
   only with `LOVEIQ_BOOTSTRAP=true`, its subscription-level rights (Contributor, RBAC Administrator limited by an
   ABAC condition to the eight roles this repo grants, and a small custom role that can write locks and policy
   assignments but not delete them).

   ```bash
   az account set --subscription <id>
   export LOVEIQ_OPS_EMAIL=<ops mailbox>
   export LOVEIQ_BOOTSTRAP=true
   infra/deploy.sh shared          # what-if: read it
   infra/deploy.sh shared apply
   ```

   Do not export `LOVEIQ_BOOTSTRAP` again after this: the pipeline identity must not be able to change its own rights.

4. **GitHub OIDC subject template.** Federated credentials match `job_workflow_ref`, so the repo must put it in the
   token subject (already set 30 Nov 2026; verify):

   ```bash
   gh api repos/loveiqhq/loveiq/actions/oidc/customization/sub
   # expect include_claim_keys: ["repo", "context", "job_workflow_ref"], use_default: false
   # to set: gh api -X PUT repos/loveiqhq/loveiq/actions/oidc/customization/sub \
   #   -F use_default=false -f 'include_claim_keys[]=repo' -f 'include_claim_keys[]=context' \
   #   -f 'include_claim_keys[]=job_workflow_ref'
   ```

   Subjects then look like
   `repo:loveiqhq/loveiq:environment:azure-production:job_workflow_ref:loveiqhq/loveiq/.github/workflows/deploy.yml@refs/heads/main`.
   Environment names are exact and case-sensitive; Vercel owns "Production" and "Preview", so ours are dedicated.

5. **GitHub environments and variables.** Environments `azure-production`, `azure-staging` (main branch only) and
   `azure-infra` (main only, required reviewer). Repository variables for `infra-deploy.yml`: `AZURE_TENANT_ID`,
   `AZURE_SUBSCRIPTION_ID`, `AZURE_CLIENT_ID_INFRA` (= `az identity show -g rg-loveiq-shared -n id-gh-infra --query clientId`),
   `OPS_EMAIL`, `ADMIN_SSH_PUBLIC_KEY` (a public key, kept for break-glass). Secrets in environment `azure-infra`:
   `ORIGIN_VERIFY_SECRET_PROD`, `ORIGIN_VERIFY_SECRET_STAGING` (random, 24+ characters each), `PG_ADMIN_PASSWORD_PROD`, `PG_ADMIN_PASSWORD_STAGING` (random, 24+ characters; keep a copy in the password manager,
   a redeploy with a different value resets the database password). The client IDs of `id-gh-deploy-prod`,
   `id-gh-deploy-staging` and `id-gh-backup` go into the variables the deploy and backup workflows read.
   Until the three Azure variables exist, `infra-deploy.yml` is skipped, not failed.
6. **Publish the host bundle and deploy the stages.** Run **Infra deploy** (stack `all`, apply ticked). It deploys
   shared again (a no-op), uploads `infra/host` as `host-<sha>.zip` and `latest.zip` to `host-bundle`, then deploys
   staging and prod. The bundle must exist first: each VM downloads `latest.zip` on first boot.
7. **Google workload identity federation.** In Entra, create an app registration and set its Application ID URI to
   `api://loveiq-google-wif`. In Google, add a workload identity pool provider with issuer
   `https://sts.windows.net/<tenant id>/` and allowed audience `api://loveiq-google-wif`, mapping `google.subject`
   to `assertion.sub` (the VM identity's object ID); let that subject impersonate the service account. The VM asks
   IMDS for a token for that resource and the host's sidecar refreshes the token file the app reads
   (`GOOGLE_OIDC_TOKEN_FILE`). Verify issuer and claims in the staging spike before trusting this.
8. **Front Door ID into the host config.** Automatic: stage deployments read it from the shared profile and
   cloud-init writes it to `/etc/loveiq/host.env` as `FRONT_DOOR_ID`. To check:
   `az afd profile show -g rg-loveiq-shared --profile-name afd-loveiq --query frontDoorId -o tsv`. Also put each stage's
   origin secret into its `app-env` secret as `ORIGIN_VERIFY_SECRET` (see design notes).
9. **Nameserver delegation, per zone.** `az network dns zone show -g rg-loveiq-shared -n <zone> --query nameServers`,
   set those at the registrar, lower TTLs to 60 first, and keep the old DNS provider for 72 hours. Then migrate
   the records and add the CNAME or alias records to the Front Door endpoint hostname (output `frontDoorEndpoint`).
10. **Later, by hand.** Defender for Cloud Foundational CSPM (free), cost anomaly alerts to the ops mailbox, Microsoft
    for Startups business verification within 90 days, and Key Vault secrets (`app-env`) per stage.

## Staging spike checklist (things only Azure can answer)

- **Caddy ACME cleanup against the DNS lock.** The zones carry a CanNotDelete lock, and locks apply to child record
  sets. If caddy-dns/azure removes its `_acme-challenge.<origin>` TXT record set after validation (instead of emptying
  it), that delete is refused and renewals fail. Test a certificate issue and a forced renewal on staging. Fallback:
  keep the lock, create a small unlocked zone for challenges, delegate `_acme-challenge.<origin>` to it with a CNAME
  and point Caddy there.
- Quota for Standard_B2pls_v2 and Burstable PostgreSQL in westeurope; an empty TXT record set is accepted.
- `{geo_country}` reaches the app as `x-viewer-country`; `/relay/*` reaches PostHog with the prefix stripped.
- Front Door adds `X-Azure-FDID` and `X-Origin-Verify`, Caddy accepts both and refuses direct requests.
- Mira's 75 s requests complete through the 120 s origin timeout.

## Deploying and rolling back

- **Order:** shared, staging, prod. `infra-deploy.yml` does this for `all`; the default run is what-if only.
- **What-if first, always.** Read it. Bicep deploys are incremental: removing a resource from the code does not
  delete it, so deletions are manual (and locked resources need their lock removed by an Owner first).
- **Rollback of infra:** revert the commit on main and run Infra deploy again. Things that cannot be rolled back by
  redeploying: a Locked immutability policy, deleted Key Vaults (soft-deleted 90 days, purge protected), and a
  changed database password.
- **Rollback of the app** is not infra: send action `rollback` through the deploy queue (see `deploy.yml`).
- **Host bundle rollback:** copy an older `host-<sha>.zip` over `latest.zip`; running hosts take it on their next deploy.

## Rough monthly cost

Estimates from list prices as remembered, not from the Azure calculator. Check them there before trusting.

| Item                                                 | USD/month  |
| ---------------------------------------------------- | ---------- |
| 2 x VM B2pls_v2 + 2 x 32 GiB Premium SSD             | 55 to 70   |
| PostgreSQL: prod B2s, staging B1ms, 2 x 32 GiB       | 60 to 75   |
| Front Door Standard (base fee, plus requests/egress) | 35 to 50   |
| 2 static public IPs                                  | 7          |
| ACR Basic, DNS (8 zones), storage, Key Vault, alerts | 12 to 20   |
| **Total**                                            | 170 to 220 |

The budget is $250 a month (alerts at 50/80/100%), above this estimate. Sponsorship credits cover it; tune `budgetAmount` once real
numbers are in.

## What each identity can do

| Identity                 | Can                                                                                                                                                                                       | Cannot                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `id-gh-deploy-prod`      | push images to ACR; write blobs in container `static`; send to queue `deploy-prod`; read and delete `deploy-prod-results`                                                                 | run code on a host, read secrets, touch staging              |
| `id-gh-deploy-staging`   | the same for `deploy-staging` and `deploy-staging-results`                                                                                                                                | touch prod                                                   |
| `id-gh-backup`           | write blobs in container `db-backups`                                                                                                                                                     | read, overwrite or delete within 28 days                     |
| `id-gh-infra`            | Contributor on the subscription; assign only the eight roles in the ABAC condition; create (not delete) locks and policy assignments; write `host-bundle`                                 | grant Owner, Contributor or itself more rights; remove locks |
| `id-loveiq-<stage>-host` | pull from ACR; read secrets in its own Key Vault; read `host-bundle`; read and delete its deploy queue; post to its results queue; edit its own `_acme-challenge.<origin>` TXT record set | anything else                                                |

Sign-in for GitHub identities is OIDC only, from `main`, in the named environment, from the named workflow file.
Humans: Entra users with MFA; nobody holds a stored secret for Azure.
