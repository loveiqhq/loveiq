# Host runtime (EC2)

Everything the single EC2 host (t4g.medium, Amazon Linux 2023 arm64, SSM only) needs to run the app.
Independent of the CDK code. Viewer -> CloudFront -> HTTPS `ORIGIN_DOMAIN` -> Caddy :443 -> Next :3000.

| File                                  | What it does                                                                                                                                                                                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker-compose.yml`                  | `caddy`, `web_blue`/`web_green`, `jobs`, `cron`, `vector`, `google-token`, `redis` + `srh` (the app's KV, Upstash's REST API on `http://srh:8079`; Redis sits on the internal network `kv` alone). Caddy and google-token use the host network; web/jobs publish on `127.0.0.1` only. |
| `caddy/Dockerfile`, `caddy/Caddyfile` | Caddy + Route 53 DNS-01; origin-verify gate, host allow-list, `X-Real-IP`, routing, logs.                                                                                                                                                                                             |
| `cron/Dockerfile`                     | supercronic + curl. Crontab is generated, not committed.                                                                                                                                                                                                                              |
| `gen-crontab.mjs` (+ test)            | `vercel.json` `crons` -> supercronic crontab. Test: `cd infra/host && node --test` (a directory argument no longer works on Node 24).                                                                                                                                                 |
| `vector/vector.yaml`                  | Container logs -> CloudWatch Logs, `/loveiq/<stage>/app`. Drops no line, only Docker metadata and the raw copy of a parsed line; redacts Caddy request logs a second time.                                                                                                            |
| `deploy.sh`                           | Blue/green deploy and rollback, run on the host by the SSM deploy document.                                                                                                                                                                                                           |

## Deploy / rollback

CDK packages `infra/host/` as an S3 asset (a zip only the infra pipeline can write). The SSM document
`LoveIQ-Deploy-<stage>` extracts it into a fresh `/opt/loveiq/host` (replaced on every infra change) and runs, as root:

```bash
bash /opt/loveiq/host/deploy.sh "<account>.dkr.ecr.<region>.amazonaws.com/<registry>@sha256:<digest>" <stage> <commit-sha>
bash /opt/loveiq/host/deploy.sh rollback      # previous image, same blue/green flow
```

Zip extraction drops exec bits, so everything is invoked through `bash` or `node`. Nothing durable lives in
`/opt/loveiq/host`: state is in `/opt/loveiq/state` (current/previous release, active color) and
`/opt/loveiq/run` (Caddy snippets and Caddyfile copy, Vector config, crontab, the cron header file), plus
`/opt/loveiq/{app,host}.env` (0600). Containers mount those directories, never the replaced one.

The image must come from this stage's registry (`loveiq-prod-web` or, on staging, `loveiq-web`: `repositoryName`
in `infra/lib/config.ts`) in this account and region, by digest. Account and region are read from the
instance identity document over IMDSv2 on the host, never from the argument.

**Cron list**: `deploy.sh` runs `gen-crontab.mjs` (mounted from the host dir) inside the image being deployed against
`/app/vercel.json`. The Dockerfile's runner stage copies it there (`COPY --from=build --chown=node:node /app/vercel.json ./vercel.json`).

Without it `deploy.sh` stops with a message saying so.

`deploy.sh`: installs the Compose plugin if missing (pinned v2.39.4, checksum-verified, retried), ECR login,
pull, renders `/opt/loveiq/app.env` (0600) from the parameters under `/loveiq/<stage>/app/`, starts the idle color,
waits until `/api/health` answers JSON (200 or 503) and `/api/build-info` `sha` equals the commit, rewrites
`run/caddy/upstreams.caddy` (new color first) and `caddy reload`s, waits until Caddy reports 0 in-flight
requests to the old color, then `docker compose stop -t 120` on it. `state/previous` keeps the last release.
Production requires the commit sha (arg 3, or the image label `org.opencontainers.image.revision`). Staging
(password gate) redirects `/api/build-info` to the login page, so there the sha is not checkable and the
script says so.

### Why no request is dropped

Caddy has both colors as upstreams with `lb_policy first`: the first listed gets traffic. Traffic moves
by file order, **before** the old color is touched: after `caddy reload` (graceful config swap, in-flight
requests finish on the old config) new requests go to the new color. The old color only sees requests that
were already on it. Stopping it then cannot reset a keep-alive socket Caddy is about to reuse. If the new
color fails after the shift, Caddy's `lb_try_duration` retries the old one (dial errors are retried for every method).
Caddy has passive health checks only: `/api/health` returns 503 when Supabase blips, and an active check on it
would 503 the whole site; `/api/build-info` is behind the staging gate.

## App environment (`/loveiq/<stage>/app/<KEY>`, Parameter Store)

One SecureString per key, in eu-central-1. `deploy.sh` reads every parameter under the path, so a new or
changed key reaches the app at the next "Deploy (AWS)". Set one without the value touching a command line:

```bash
printf %s "$VALUE" | aws ssm put-parameter --name /loveiq/<stage>/app/KEY \
  --type SecureString --overwrite --value file:///dev/stdin
```

Parameter Store can't hold an empty value: a key that should be empty is deleted (`aws ssm delete-parameter`).
Each host reads its own app path and origin value and no other parameter: an explicit deny in its role covers
everything else (`AmazonSSMManagedInstanceCore` alone would allow any).

Every key becomes a line of `app.env`, except keys starting `HOST_`: those configure the host, land in
`host.env` without the prefix, and are not passed to the app:

`HOST_ORIGIN_DOMAIN` (e.g. `origin.aws.loveiq.org`), `HOST_SITE_HOSTS` (space-separated viewer hosts, becomes
the Caddy allow-list; prod's must name `appliedpsychometrics.org`, staging's `staging.appliedpsychometrics.org`, for the Libido Blueprint to answer there), `HOST_GOOGLE_WIF_AUDIENCE`, `HOST_SRH_TOKEN` (required: srh's token, hex, the same value
as the app's `KV_REST_API_TOKEN`; `KV_REST_API_URL` is `http://srh:8079`; without it `deploy.sh` stops). `CRON_SECRET` must also be present: it is rendered into a 0400 curl
header file (`run/cron-secrets/cron-auth`, owned by the cron container's user), the only secret that container sees, so it is never on a command line or in `ps`. `/loveiq/<stage>/origin-verify` is a String parameter in us-east-1: CloudFront resolves it for the header at an Edge deploy, `deploy.sh` reads it for Caddy. Changing it: until both have run, Caddy answers CloudFront 403, so do it in a quiet hour.
Put the new value, deploy the Edge stack (prod: and the Sites stack, which sends the same header) with the reference changed (CloudFormation re-resolves only a changed
property, e.g. `{{resolve:ssm:/loveiq/<stage>/origin-verify:2}}`), then run "Deploy (AWS)" at once.
Values must be single-line; avoid `$` in `HOST_*` values (compose interpolates `host.env`).

## TODO

- CI should build the Caddy image (and the cron image) and push them to ECR; the host would then only pull. Today the
  first deploy compiles Caddy on the host (~1.5 GB RAM, a few minutes).

## Facts for the CDK

- **IMDSv2 required, hop limit 1** (host-network containers, i.e. Caddy and the aws-cli sidecar, still work; bridge
  containers cannot). The google-token signing algorithm is fixed to `RS256`.
- Instance role: ECR pull; `ssm:GetParametersByPath`/`GetParameter(s)` on its own `/loveiq/<stage>/app` and
  origin value, and an explicit deny on every other parameter, the other stage's and its own `/loveiq/<stage>/db` included
  (`AmazonSSMManagedInstanceCore` alone would allow any); `sts:GetWebIdentityToken`; Route 53
  `ListHostedZonesByName`, `ListResourceRecordSets`, `ChangeResourceRecordSets`, `GetChange` on the origin sub-zone.
  AWS describes outbound identity federation as an account-level setting: check it is enabled for the account.
- Security group: 443 from the CloudFront origin-facing prefix list only. Nothing else (no :80, no UDP).
- The CloudFront viewer-request function must **overwrite** `X-Forwarded-Host` with the viewer's Host
  (confirmed it will; the allow-list match is case-insensitive). The origin request policy must forward
  `CloudFront-Viewer-Address` (AllViewerExceptHostHeader does). Origin timeout: Mira chat takes ~75 s.
- Volumes (Docker named): `caddy_data` (certs, keep across rebuilds), `caddy_config`, `vector_data`, `run_loveiq`
  (tmpfs, token file). Host dirs: `/opt/loveiq/{host,state,run}`, root-owned (`host` is replaced on each infra change). Disk: image layers + logs
  (json-file 3 x 10 MB per container).
- Env the app sees beyond the secret: `HOSTNAME=0.0.0.0`, `PORT=3000`, `KEEP_ALIVE_TIMEOUT=65000`.
- Compose pulls nothing for Caddy/cron: it **builds** them on the host (first deploy compiles Caddy, ~1.5 GB RAM, a few minutes).

## Design decisions worth knowing

- **Instance role access**: IMDS hop limit is **1**, so no bridge-network container can get a metadata token. Only
  `caddy` (Route 53) and `google-token` (STS) need the role; they run with `network_mode: host`, where traffic adds no
  hop. `web_blue`/`web_green`/`jobs` publish on `127.0.0.1:3001/3002/3003` only; Caddy dials those loopback ports
  (`upstreams.caddy`, `deploy.sh` probes use them too). `cron` and `vector` are on the default bridge; `cron` reaches
  `jobs` by service name. After starting the new color, `deploy.sh` does a `PUT /latest/api/token` from inside it and fails
  the deploy if that answers (it proves hop limit 1 holds).
- **Exposed ports**: Caddy :443 on the host (security group: CloudFront only) and its admin API on `127.0.0.1:2019`
  (Caddy's default, loopback only; bridge containers reach the host by its bridge address, not its loopback). Nothing else
  binds a public port: the app ports are loopback-only, Vector's API listens on `127.0.0.1` inside its own container, and
  there is no :80 or UDP listener. Check with `ss -tln` on the first deploy.
- **Logs**: one `(redact)` filter removes **all** request and response headers (Referer carries URLs with tokens;
  `X-Forwarded-For` and `CloudFront-Viewer-*` carry viewer IPs), `client_ip`, and the query string. It applies to the
  site access log **and** the global default logger, which carries `http.log.error` entries that embed the request.
  Method, host, path, status, duration and size remain. Vector repeats the redaction on the `caddy` service's parsed
  JSON. For every service it drops the raw `.message` of a line that parsed into `.log`, and the Docker labels, container id and start time: about 70% of an event's bytes (15 Dec 2026). Logs go to CloudWatch Logs, group `/loveiq/<stage>/app` (30 days, a stream per service), with the host's instance role: Vector runs on the host network to reach it (IMDS hop limit 1) and its API is off. Vector 0.62 only substitutes `${VAR}` in its config with `VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION=true`, which the compose file sets for it; deploy.sh restarts Vector when `vector.yaml` changes. Vector deliberately drops no events: matching a path
  string inside a message would let anyone hide a request by putting `/api/health` in a URL or user-agent,
  and nothing here emits real health-check noise (Docker/deploy probes run inside the containers and Next does not log requests).

- **Client IP (`X-Real-IP`)**: set from `CloudFront-Viewer-Address` with only the last `:port` removed
  (`203.0.113.5:4431` -> `203.0.113.5`, `2001:db8::7:4431` -> `2001:db8::7`), via `header_regexp` that also only
  accepts address characters. `request_header X-Real-IP` _sets_, so any client-sent value is overwritten. If the
  header is missing or malformed Caddy answers **400** instead of sending an empty value: an empty `X-Real-IP`
  makes `getClientIp` return `"unknown"`, one shared rate-limit bucket for all such traffic. Trade-off: if CloudFront
  ever stops sending the header the site fails loudly instead of silently losing per-client limits.
- `trusted_proxies 0.0.0.0/0` is set so Caddy does not replace `X-Forwarded-Host`; the secret gate and allow-list run first.
- The `X-Origin-Verify` compare is a plain string match (not constant time); the origin is also SG-locked.
- `X-Forwarded-Proto: https` is always sent; `Host` and `X-Forwarded-Host` upstream are the viewer host.
- `Upgrade` is dropped: nothing behind Caddy speaks WebSocket.
- Per-color image variables (`IMAGE_BLUE`/`IMAGE_GREEN`) instead of one `${IMAGE}`: a stray `docker compose up`
  can then never swap the serving color's image.
- Crons call `jobs` directly (`http://jobs:3000`), not through Caddy; `/api/cron/*` via Caddy also goes to `jobs`.
  curl `-m` is Vercel's `maxDuration` + 30 s (330 s when unlisted); it only bounds the wait, the work is not killed.
- Memory: web 896M x 2 (both only while deploying), jobs 1024M, caddy 160M, vector 160M, google-token 96M, cron 48M,
  redis 96M (`maxmemory 48mb`, noeviction, AOF every second), srh 256M.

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

## Not validated here (no Docker, no shellcheck on the authoring Mac)

Compose YAML parses and `deploy.sh` passes `bash -n`; `gen-crontab` is unit-tested. The Caddyfile was checked
by hand against the Caddy docs, never run through `caddy validate`; same for the Vector config, the xcaddy build,
the real STS call, and the deploy flow. First run on a throwaway stage should do `caddy validate`, `vector validate`.
