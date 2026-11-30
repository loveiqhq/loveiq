# Host runtime (Azure VM)

Everything the single Azure VM (Standard_B2pls_v2, Arm, Ubuntu 24.04 LTS, West Europe) needs to run the app.
Independent of the Bicep code. Viewer -> Front Door -> HTTPS `ORIGIN_HOSTNAME` -> Caddy :443 -> Next :3000.

| File                                  | What it does                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `install.sh`                          | Idempotent installer, run by the VM's cloud-init after it unzips this bundle to `/opt/loveiq/host`. Units, directories, metadata block, Docker + Compose.     |
| `docker-compose.yml`                  | `caddy`, `web_blue`/`web_green`, `jobs`, `cron`, `vector`, `google-token`. Caddy and google-token use the host network; web/jobs publish on `127.0.0.1` only. |
| `caddy/Dockerfile`, `caddy/Caddyfile` | Caddy + Azure DNS DNS-01 (`caddy-dns/azure` v0.7.0); Front Door ID gate, host allow-list, `X-Real-IP`, routing, logs.                                         |
| `google-token/`                       | Sidecar: host identity token from IMDS for the Google federation, written atomically for the app.                                                             |
| `cron/Dockerfile`                     | supercronic + curl. Crontab is generated, not committed.                                                                                                      |
| `gen-crontab.mjs` (+ test)            | `vercel.json` `crons` -> supercronic crontab.                                                                                                                 |
| `vector/vector.yaml`                  | Container logs -> Axiom. Drops nothing; redacts Caddy request logs a second time.                                                                             |
| `deploy.sh`                           | Blue/green deploy, rollback and redeploy, run on the host by the deployer (or by hand, as root).                                                              |
| `deployer/`                           | `deployer.sh` + `loveiq-deployer.service`: pulls deploy messages from the storage queue. `validate.sh` is the strict validator (tested).                      |
| `systemd/`                            | `loveiq-imds-block.service` (the metadata block, after every boot) and `loveiq-boot.service` (redeploys the current release after a reboot).                  |
| `common/common.sh`                    | Shared helpers: `host.env` loader and validator, IMDS tokens, atomic writes.                                                                                  |

Tests: `cd infra/host && node --test` (needs bash and jq). They run the real bash validators, so they also pin
the `host.env` rules and the deploy-message rules.

## `/etc/loveiq/host.env` (written by cloud-init, read by everything here)

Plain `KEY=value` lines, no secrets, no quotes, no spaces; values may only hold letters, digits and `. _ : / @ , -`.
The file is parsed, never sourced, and every value is checked (a bad file stops `install.sh` and `deploy.sh`).

| Key                     | Example                                 | Used for                                                                        |
| ----------------------- | --------------------------------------- | ------------------------------------------------------------------------------- |
| `STAGE`                 | `prod` or `staging`                     | Stage name. The queues must be named after it.                                  |
| `ACR_NAME`              | `acrloveiq`                             | Registry `<name>.azurecr.io`; the only image is `loveiq-web@sha256:...` there.  |
| `KEY_VAULT_NAME`        | `kv-loveiq-prod`                        | Vault holding the secret `app-env`.                                             |
| `OPS_STORAGE_ACCOUNT`   | `stloveiqops`                           | Storage account with the deploy queues (and the host bundle).                   |
| `DEPLOY_QUEUE`          | `deploy-prod`                           | Must be exactly `deploy-<STAGE>`.                                               |
| `RESULTS_QUEUE`         | `deploy-prod-results`                   | Must be exactly `deploy-<STAGE>-results`.                                       |
| `HOST_CLIENT_ID`        | `<guid>`                                | Client ID of the host identity `id-loveiq-<stage>-host` (IMDS token requests).  |
| `FRONT_DOOR_ID`         | `<guid>`                                | Front Door profile ID (`X-Azure-FDID`). Lower-cased on load.                    |
| `ORIGIN_HOSTNAME`       | `origin.azure.loveiq.org`               | Origin name Front Door connects to; Caddy gets its certificate for it (DNS-01). |
| `ALLOWED_HOSTS`         | `www.loveiq.org,loveiq.org`             | Comma-separated public hosts Caddy accepts from `X-Forwarded-Host`.             |
| `AZURE_SUBSCRIPTION_ID` | `<guid>`                                | Subscription of the DNS zone (the `caddy-dns/azure` module needs it).           |
| `DNS_RESOURCE_GROUP`    | `rg-loveiq-shared`                      | Resource group of the DNS zone holding `ORIGIN_HOSTNAME`.                       |
| `GOOGLE_WIF_RESOURCE`   | `api://loveiq-google-wif` (the default) | Optional. Entra app ID URI the sidecar asks IMDS for.                           |

## Deploy flow

```text
CI (deploy.yml)  --image-->  ACR
                 --static--> blob container `static`
                 --{commit, imageDigest, action}--> queue deploy-<stage>
host: loveiq-deployer  -- validate, delete the message --> deploy.sh -- result --> queue deploy-<stage>-results
CI polls the results queue (peek), then smokes the live site
```

The deployer (root, signed in as the VM identity through IMDS tokens for `https://storage.azure.com/`):

- Accepts only `{action, commit, imageDigest}` and nothing else: `commit` exactly 40 lower-case hex, `imageDigest`
  `sha256:` plus 64 lower-case hex, `action` `deploy` or `rollback`. Anything else is dropped with a logged reason
  (and is not answered). The image reference is built on the host from `ACR_NAME` and the digest, so a message can
  never name another registry or repository.
- Deletes the message BEFORE it runs `deploy.sh`: a message is never replayed. A crash mid-deploy leaves CI
  without a result, so CI fails by timeout (20 minutes) instead of silently redeploying later.
- Runs one deploy at a time (a lock for the service plus `deploy.sh`'s own lock), with a timeout of 25 minutes.
- Posts `{commit, imageDigest, action, ok, finishedAt, logTail}` to the results queue (TTL 1 hour). `logTail` holds
  only the `[deploy]` lines of the script, minus any line mentioning a credential word; container logs and the full
  output stay in the host journal (the `loveiq-deployer` unit's journal). The repository is public, and CI prints the tail.

Roles of the host identity (Bicep): AcrPull; Key Vault Secrets User on the vault; Storage Blob Data Reader on
`host-bundle`; Storage Queue Data Message Processor on `deploy-<stage>`; Message Sender on `deploy-<stage>-results`;
DNS TXT role on `_acme-challenge.<origin host>`.

`deploy.sh deploy|rollback|redeploy` (as root, by hand if needed):

```bash
bash /opt/loveiq/host/deploy.sh deploy sha256:<64 hex> <40-hex commit>
bash /opt/loveiq/host/deploy.sh rollback [<commit> <sha256:digest>]   # previous release; the optional pair must match it
bash /opt/loveiq/host/deploy.sh redeploy                              # current release again (boot)
```

Zip extraction drops exec bits, so everything is invoked through `bash` or `node`. Nothing durable lives in
`/opt/loveiq/host`: state is in `/opt/loveiq/state` (current/previous release, active color) and `/opt/loveiq/run`
(Caddy snippets and Caddyfile copy, Vector config, crontab). Containers mount those directories, never the replaced one.

What `deploy.sh` does: checks `/run/loveiq-env` is tmpfs; logs in to the registry; pulls; fetches the Key Vault secret
`app-env`; renders the env files to tmpfs; starts the idle color; waits until `/api/health` answers JSON (200 or 503)
and `/api/build-info` `sha` equals the commit; proves a bridge container cannot reach the metadata service; rewrites
`run/caddy/upstreams.caddy` (new color first) and `caddy reload`s; waits until Caddy reports 0 in-flight requests to
the old color; then `docker compose stop -t 120` on it. `state/previous` keeps the last release. A redeploy of the
same image does not overwrite `previous`. Staging (password gate) redirects `/api/build-info` to the login page, so
there the sha is not checkable and the script says so.

### Registry login: IMDS exchange, not `az acr login --identity`

`deploy.sh` gets an IMDS token for Azure Resource Manager, exchanges it at `https://<acr>.azurecr.io/oauth2/exchange`
for a registry refresh token, and runs `docker login` with the all-zero user name. That is what `az acr login` does
internally. Chosen because the host then needs no Azure CLI (Python, about 700 MB on a 4 GiB VM), and it is the same
pattern as the Key Vault and queue calls. The login lives in `DOCKER_CONFIG=/run/loveiq-env/docker`, on tmpfs.

### Secrets

Key Vault secret `app-env` is one JSON object. Every key becomes a line of `/run/loveiq-env/app.env` (tmpfs, 0600),
except keys starting `HOST_` and `ORIGIN_VERIFY_SECRET`: those never reach the app. Of the `HOST_` keys only
`HOST_AXIOM_TOKEN` and `HOST_AXIOM_DATASET` are used; with `ORIGIN_VERIFY_SECRET` they land in
`/run/loveiq-env/compose.env`. Logs go to Axiom EU: the endpoint `https://eu-central-1.aws.edge.axiom.co` is set in
`vector/vector.yaml`, only the token and dataset come from the vault. `CRON_SECRET` must be present: it is rendered into a 0400 curl header file
(`/run/loveiq-env/cron-secrets/cron-auth`, owned by the cron container's user), the only secret that container
sees. Add `GOOGLE_OIDC_TOKEN_FILE=/run/loveiq/google-oidc.jwt` and the Google federation variables to the app keys.
Values must be single-line; avoid `$` in `HOST_*` values (compose interpolates `compose.env`).

Tmpfs means a reboot removes the files; `loveiq-boot.service` (enabled by `install.sh`) redeploys the current release
after boot, which fetches the secret again. Docker also keeps the container environment in its own config, as it does
for any `env_file`, so "not at rest" covers the files, not Docker's container metadata.

### Why no request is dropped

Caddy has both colors as upstreams with `lb_policy first`: the first listed gets traffic. Traffic moves by file order,
**before** the old color is touched: after `caddy reload` (graceful config swap, in-flight requests finish on the old
config) new requests go to the new color. The old color only sees requests that were already on it. Stopping it then
cannot reset a keep-alive socket Caddy is about to reuse. If the new color fails after the shift, Caddy's
`lb_try_duration` retries the old one (dial errors are retried for every method). Caddy has passive health checks
only: `/api/health` returns 503 when Supabase blips, and an active check on it would 503 the whole site.

## Caddy: what it checks, in order

1. The `X-Azure-FDID` header must equal `FRONT_DOOR_ID` AND `X-Origin-Verify` must equal the vault key
   `ORIGIN_VERIFY_SECRET` (32+ characters of `A-Z a-z 0-9 . _ ~ -`), else **403**. Front Door's rule set overwrites
   `X-Origin-Verify` on every request, so a client-sent value never survives; the Front Door ID alone is not secret
   (any Front Door can send it), the secret header closes that. Caddy deletes `X-Origin-Verify` before proxying, so
   Next never sees it, and the log filter drops all headers. The compare is a plain string match (Caddy offers no
   constant-time one). To rotate: change the Front Door rule and the vault value, then redeploy (`deploy.sh redeploy`).
2. `X-Forwarded-Host` must be in `ALLOWED_HOSTS` (case-insensitive), else **403**. Front Door overwrites that header.
   It goes to Next as `Host` and `X-Forwarded-Host`.
3. `X-Azure-SocketIP` must be a plain address, else **400** (an empty `X-Real-IP` would put all such traffic in one
   shared rate-limit bucket). Any client-sent `X-Real-IP` is deleted, then set from it. `X-Forwarded-For` and
   `X-Azure-ClientIP` are never used: a client can influence them.
4. Streams may run up to 120 s (Mira chat takes ~75 s): Caddy's read and response-header timeouts are 120 s, as is
   Front Door's origin timeout. `/api/cron/*` goes to `jobs` with 330 s.
5. Logs: one `(redact)` filter removes **all** request and response headers, `client_ip` and the query string, on the
   access log **and** the default logger. Vector repeats it for Caddy lines.

The certificate for `ORIGIN_HOSTNAME` comes from DNS-01 through `caddy-dns/azure`, authenticating as the VM's
managed identity. The module cannot choose a user-assigned identity by client ID, and setting any of
`tenant_id`/`client_id`/`client_secret` switches it to a client-secret login. So the config leaves them out and the VM
must carry exactly one identity, the host identity (`install.sh` warns when IMDS refuses a token without a client ID).

## Metadata service (IMDS)

Azure has no IMDS hop limit, so containers on the Docker bridge are blocked by iptables instead:
`loveiq-imds-block.service` puts DROP rules for `169.254.169.254` (and the Azure WireServer `168.63.129.16`, TCP) into
`DOCKER-USER` after every Docker start. Only containers on the host network are not forwarded: **Caddy** (Azure DNS
challenge) and **google-token** reach IMDS as the host identity; both are fixed images with no app code. `deploy.sh`
proves the block on every deploy by calling IMDS from the new web container and failing the deploy if it answers.

## Not validated here (no Docker, Caddy or Azure on the authoring Mac)

Run: `bash -n` and shellcheck (clean apart from one old unused-variable note), the Compose YAML parses, the Node tests
above. Never run: the Caddyfile (`caddy validate`), the xcaddy build of `caddy-dns/azure` v0.7.0 on Caddy 2.11.9,
Vector's `url` option and config (`vector validate`), the ACR token exchange, the Key Vault and queue REST calls, the
systemd units, `install.sh`. First run on the staging VM: `caddy validate`, `vector validate`, then one deploy by
message, and check the points in the PR description.

## What Next does on SIGTERM (read from `next@16.4.6`, `dist/server/lib/start-server.js`, `next-server.js`)

The standalone `server.js` calls `startServer`, which installs SIGINT/SIGTERM handlers unless
`NEXT_MANUAL_SIG_HANDLE` is set. On SIGTERM: (1) `server.close()` stops accepting and waits for open connections
to end (Node >= 19 also closes idle keep-alive sockets), (2) then `nextServer.close()` runs the cleanup listeners,
one of which awaits the internal `waitUntil` set that every `after()` callback registers in, so pending
`after()` work finishes, (3) exit code 143. The Next self-hosting guide says the same. Guarantees and limits:

- In-flight requests and `after()` tasks are awaited, with **no timeout of Next's own**: only Docker's
  `stop_grace_period` (120 s web, 300 s jobs) then SIGKILLs. Tasks longer than that are lost.
- `after()` callbacks are registered when the request starts, before its response ends, so `server.close()` cannot resolve before they are tracked.
- `NEXT_MANUAL_SIG_HANDLE` must **not** be set: it removes Next's handler, and without a custom one SIGTERM would just kill the process.
- Requires node to be PID 1's child with signals delivered: `init: true` (tini) is set; the app image (PR #831: `WORKDIR /app`, `USER node`, `CMD ["node","server.js"]` in exec form) satisfies this; keep `init: true` for signal forwarding and zombie reaping.
- Not covered: SIGKILL/OOM/host loss drop pending `after()` work; there is no retry queue.
- `scheduleAfterResponse` (`shared/http/after-response.ts`) uses `after()` and only falls back to a detached promise outside a request, which would not be awaited.

## Other design notes

- **Cron list**: `deploy.sh` runs `gen-crontab.mjs` (mounted from the host dir) inside the image being deployed against
  `/app/vercel.json`; the Dockerfile's runner stage copies it there. Without it `deploy.sh` stops with a message saying so.
- **Exposed ports**: Caddy :443 on the host (NSG: Front Door only) and its admin API on `127.0.0.1:2019`. Nothing else
  binds a public port; there is no :80 or UDP listener. Check with `ss -tln` on the first deploy.
- Per-color image variables (`IMAGE_BLUE`/`IMAGE_GREEN`) instead of one `${IMAGE}`: a stray `docker compose up`
  can then never swap the serving color's image.
- Crons call `jobs` directly (`http://jobs:3000`), not through Caddy. curl `-m` is Vercel's `maxDuration` + 30 s.
- Memory: web 896M x 2 (both only while deploying), jobs 1024M, caddy 160M, vector 160M, google-token 96M, cron 48M.
- Compose builds Caddy, cron and google-token on the host (first deploy compiles Caddy, ~1.5 GB RAM, a few minutes).
  TODO: build them in CI, push to ACR, and only pull here.
