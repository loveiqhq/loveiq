#!/usr/bin/env bash
# Runs ON the host, via SSM, from CI.
#   bash deploy.sh <IMAGE> <STAGE> <COMMIT_SHA>   deploy IMAGE (ECR ref pinned by digest)
#   bash deploy.sh rollback                       redeploy the previous image
#   bash deploy.sh restart                        redeploy the running image (fresh containers, no downtime; previous kept)
# Invoked as `bash` (zip extraction drops exec bits) from /opt/loveiq/host, a directory that is
# REPLACED on every infra change: nothing durable lives there. State is in /opt/loveiq/{state,run}
# and /opt/loveiq/*.env. Never prints secrets: no `set -x`, values only pass through pipes and
# root/0400-0600 files.
set -euo pipefail
umask 077

ROOT=/opt/loveiq
RUN=$ROOT/run
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATE=$ROOT/state
ACTIVE_DIR=$RUN/caddy
COMPOSE_VERSION=v2.39.4
PLUGIN_DIR=/usr/local/lib/docker/cli-plugins

log() { echo "[deploy] $*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# --- inputs ------------------------------------------------------------------------------------
if [[ "${1:-}" == rollback ]]; then
  [[ -s $STATE/previous ]] || die "no previous release recorded"
  read -r IMAGE STAGE EXPECTED_SHA < "$STATE/previous"
  [[ $EXPECTED_SHA == - ]] && EXPECTED_SHA="" || true
  log "rolling back to $IMAGE"
elif [[ "${1:-}" == restart ]]; then # Jarvis's auto-fix and Eman's restart: same flow, same release
  [[ -s $STATE/current ]] || die "no current release recorded"
  read -r IMAGE STAGE EXPECTED_SHA < "$STATE/current"
  [[ $EXPECTED_SHA == - ]] && EXPECTED_SHA="" || true
  RESTART=1
  log "restarting $IMAGE"
else
  IMAGE=${1:?usage: deploy.sh <IMAGE@sha256:...> <STAGE> [SHA] | rollback | restart}
  STAGE=${2:?stage required}
  EXPECTED_SHA=${3:-}
fi
case $STAGE in prod|staging) ;; *) die "unknown stage" ;; esac # CDK stage names; the prod-only checks below compare against "prod"
# The stage's own registry (repositoryName in infra/lib/config.ts): prod and staging share one account.
if [[ $STAGE == staging ]]; then REPO=loveiq-web; else REPO=loveiq-$STAGE-web; fi
# Account and region come from this instance's identity document (IMDSv2, from the host itself), never
# from the argument: the only image we run is this stage's registry in this account and region, by digest.
imds_token=$(curl -fsS --retry 5 --retry-all-errors -X PUT http://169.254.169.254/latest/api/token \
  -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')
identity=$(curl -fsS --retry 5 --retry-all-errors -H "X-aws-ec2-metadata-token: $imds_token" \
  http://169.254.169.254/latest/dynamic/instance-identity/document)
ACCOUNT=$(jq -r .accountId <<<"$identity"); REGION=$(jq -r .region <<<"$identity")
unset imds_token identity
[[ $ACCOUNT =~ ^[0-9]{12}$ && $REGION =~ ^[a-z0-9-]+$ ]] || die "could not read account/region from IMDS"
[[ $IMAGE =~ ^${ACCOUNT}\.dkr\.ecr\.${REGION}\.amazonaws\.com/${REPO}@sha256:[0-9a-f]{64}$ ]] \
  || die "IMAGE must be ${ACCOUNT}.dkr.ecr.${REGION}.amazonaws.com/${REPO}@sha256:<64 hex>"
[[ -z $EXPECTED_SHA || $EXPECTED_SHA =~ ^[0-9a-f]{7,40}$ ]] || die "bad SHA"
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION

mkdir -p "$STATE" "$RUN/caddy" "$RUN/vector" "$RUN/crontab.d" "$RUN/cron-secrets"
# The cron container runs as nobody (65534) and must reach its two directories; under umask 077 a fresh host
# made them root-only and supercronic died with "permission denied" (prod, 3 Dec 2026). Nobody else needs them.
chown 65534:65534 "$RUN/crontab.d" "$RUN/cron-secrets"; chmod 0500 "$RUN/crontab.d" "$RUN/cron-secrets"
exec 9>"$ROOT/deploy.lock"
flock -n 9 || die "another deploy is running"

# Defense in depth beside IMDS hop limit 1: drop all forwarded (container) traffic to the metadata
# service. Caddy and google-token use the host network, so they are never forwarded. Docker
# creates DOCKER-USER at start and keeps our rule; a reboot clears it until the next deploy, and
# hop limit 1 alone still holds then.
if command -v iptables >/dev/null 2>&1 && iptables -L DOCKER-USER -n >/dev/null 2>&1; then
  iptables -C DOCKER-USER -d 169.254.169.254 -j DROP 2>/dev/null \
    || iptables -I DOCKER-USER 1 -d 169.254.169.254 -j DROP
else
  log "warning: no DOCKER-USER chain; relying on IMDS hop limit 1 alone"
fi

# --- docker compose v2 plugin (user data installs docker only) -----------------------------------
ensure_compose() {
  docker compose version >/dev/null 2>&1 && return 0
  log "installing docker compose $COMPOSE_VERSION"
  local base=https://github.com/docker/compose/releases/download/$COMPOSE_VERSION tmp
  tmp=$(mktemp -d)
  curl -fsSL --retry 5 --retry-all-errors -o "$tmp/docker-compose" "$base/docker-compose-linux-aarch64"
  curl -fsSL --retry 5 --retry-all-errors -o "$tmp/sum" "$base/docker-compose-linux-aarch64.sha256"
  # The .sha256 file names the asset; check the hash against the file we saved under another name.
  [[ "$(awk '{print $1}' "$tmp/sum")" == "$(sha256sum "$tmp/docker-compose" | awk '{print $1}')" ]] \
    || die "docker compose checksum mismatch"
  install -d -m 0755 "$PLUGIN_DIR"
  install -m 0755 "$tmp/docker-compose" "$PLUGIN_DIR/docker-compose"
  rm -rf "$tmp"
  docker compose version >/dev/null
}
ensure_compose

# --- image -----------------------------------------------------------------------------------------
REGISTRY=${IMAGE%%/*}
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null
docker pull -q "$IMAGE" >/dev/null
if [[ -z $EXPECTED_SHA ]]; then
  EXPECTED_SHA=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE" 2>/dev/null || true)
  [[ $EXPECTED_SHA == "<no value>" ]] && EXPECTED_SHA="" || true
fi
[[ -n $EXPECTED_SHA || $STAGE != prod ]] || die "prod deploys need the expected commit sha"

# --- secrets -> files (never echoed) -------------------------------------------------------------
# write_atomic DST [OWNER MODE]: the owner and mode go on the temp file BEFORE it replaces DST, so a reader
# never sees DST root-only (supercronic watches its crontab and logged "fatal: permission denied" at every
# deploy while the chown came after the move, 5 Dec 2026).
write_atomic() {
  local dst=$1 tmp; tmp=$(mktemp "$dst.XXXXXX"); cat > "$tmp"
  if [[ -n ${2:-} ]]; then chown "$2" "$tmp"; chmod "$3" "$tmp"; fi
  mv "$tmp" "$dst"
}

# The app's environment: one SecureString per key under /loveiq/<stage>/app in Parameter Store,
# put back together as the JSON object the rest of this script reads. Parameter Store can't hold
# an empty value, so a key that should be empty is simply absent (it reads as unset).
APP_JSON=$(aws ssm get-parameters-by-path --path "/loveiq/$STAGE/app" --with-decryption \
  --query 'Parameters[].[Name, Value]' --output json \
  | jq -c --arg p "/loveiq/$STAGE/app/" 'map({key: (.[0] | ltrimstr($p)), value: .[1]}) | from_entries')
[[ $(jq length <<<"$APP_JSON") -gt 0 ]] || die "no parameters under /loveiq/$STAGE/app"
# A String parameter beside CloudFront (us-east-1), which resolves the same one for its header.
ORIGIN_VERIFY=$(aws ssm get-parameter --region us-east-1 --name "/loveiq/$STAGE/origin-verify" \
  --query Parameter.Value --output text)
[[ -n $ORIGIN_VERIFY && $ORIGIN_VERIFY != None ]] || die "origin-verify parameter is empty"

# Keys starting HOST_ configure this host (not the app): they go to host.env without the prefix.
# env_file `raw` format: KEY=value, value taken literally; a newline in a value would corrupt it.
jq -e '[to_entries[] | select(.value | tostring | test("\n"))] | length == 0' <<<"$APP_JSON" >/dev/null \
  || die "a secret value contains a newline"
jq -r 'to_entries[] | select(.key | startswith("HOST_") | not)
       | select(.key | test("^[A-Za-z_][A-Za-z0-9_]*$")) | "\(.key)=\(.value | tostring)"' <<<"$APP_JSON" \
  | write_atomic "$ROOT/app.env"
# curl reads the bearer from this header file (`-H @file`): never on a command line / in `ps`.
# Owned by the cron container's user (nobody), unreadable to everyone else.
jq -r '"Authorization: Bearer \(.CRON_SECRET // error("CRON_SECRET missing"))"' <<<"$APP_JSON" \
  | write_atomic "$RUN/cron-secrets/cron-auth" 65534:65534 0400
HOST_KV=$(jq -r 'to_entries[] | select(.key | startswith("HOST_")) | select(.key != "HOST_SITE_HOSTS") | "\(.key[5:])=\(.value | tostring)"' <<<"$APP_JSON")
SITE_HOSTS=$(jq -r '.HOST_SITE_HOSTS // empty' <<<"$APP_JSON")
[[ -n $SITE_HOSTS ]] || die "HOST_SITE_HOSTS missing from the app secret"
# docker-compose.yml needs SRH_TOKEN (srh, the app's Redis bridge) for every command, rollback too.
grep -q '^SRH_TOKEN=.' <<<"$HOST_KV" || die "HOST_SRH_TOKEN missing from the app parameters"
unset APP_JSON

# --- state: which color serves now ---------------------------------------------------------------
ACTIVE=""; [[ -s $STATE/active ]] && ACTIVE=$(<"$STATE/active")
[[ $ACTIVE == blue || $ACTIVE == green ]] || ACTIVE=""
case $ACTIVE in blue) IDLE=green ;; *) IDLE=blue ;; esac
OLD_IMAGE=""; [[ -s $STATE/current ]] && read -r OLD_IMAGE _ < "$STATE/current" || true
OLD=${OLD_IMAGE:-$IMAGE}
# Each color has its own image variable, so nothing but this script can swap the serving color's image.
if [[ -z $ACTIVE ]]; then IMAGE_BLUE=$IMAGE IMAGE_GREEN=$IMAGE
elif [[ $ACTIVE == blue ]]; then IMAGE_BLUE=$OLD IMAGE_GREEN=$IMAGE
else IMAGE_BLUE=$IMAGE IMAGE_GREEN=$OLD; fi
OTHER=${ACTIVE:-green}   # the color that is not being started

{
  printf 'IMAGE=%s\nIMAGE_BLUE=%s\nIMAGE_GREEN=%s\nSTAGE=%s\nAWS_REGION=%s\nORIGIN_VERIFY=%s\n' \
    "$IMAGE" "$IMAGE_BLUE" "$IMAGE_GREEN" "$STAGE" "$REGION" "$ORIGIN_VERIFY"
  printf '%s\n' "$HOST_KV"
} | write_atomic "$ROOT/host.env"
unset ORIGIN_VERIFY HOST_KV

# --- host watch: disk, memory and containers to CloudWatch every 5 min (watch.sh; alarms in
# infra/lib/host-stack.ts). A failure here never stops a deploy: the "watch stopped" alarm says so.
install_watch() {
  printf '%s\n' '[Unit]' 'Description=LoveIQ host watch: disk, memory and containers to CloudWatch' \
    '[Service]' 'Type=oneshot' 'ExecStart=/usr/bin/bash /opt/loveiq/host/watch.sh' \
    | write_atomic /etc/systemd/system/loveiq-watch.service root:root 0644
  printf '%s\n' '[Unit]' 'Description=Run loveiq-watch every 5 minutes' '[Timer]' 'OnBootSec=2min' \
    'OnUnitActiveSec=5min' 'AccuracySec=30s' '[Install]' 'WantedBy=timers.target' \
    | write_atomic /etc/systemd/system/loveiq-watch.timer root:root 0644
  systemctl daemon-reload && systemctl enable --now loveiq-watch.timer >/dev/null 2>&1
}
install_watch || log "host watch did not install: its alarm will say the watch stopped"

dc() { docker compose --env-file "$ROOT/host.env" -f "$DIR/docker-compose.yml" "$@"; }

# --- caddy snippets ------------------------------------------------------------------------------
# Host allow-list as case-insensitive, dot-escaped, anchored regex keys for Caddy's `map`.
for h in $SITE_HOSTS; do
  [[ $h =~ ^[A-Za-z0-9.-]+$ ]] || die "bad host in HOST_SITE_HOSTS: $h"
done
for h in $SITE_HOSTS; do printf '~(?i)^%s$ 1\n' "${h//./\\.}"; done | write_atomic "$ACTIVE_DIR/hosts.map"
# Colors are published on loopback only; Caddy runs on the host network and dials these.
port_of() { case $1 in blue) echo 3001 ;; green) echo 3002 ;; *) die "bad color $1" ;; esac; }
write_upstreams() { printf 'to 127.0.0.1:%s 127.0.0.1:%s\n' "$(port_of "$1")" "$(port_of "$2")" | write_atomic "$ACTIVE_DIR/upstreams.caddy"; }
[[ -f $ACTIVE_DIR/upstreams.caddy ]] || write_upstreams blue green

# Config files the containers mount live in $RUN (this directory is replaced on every infra change).
install -m 0644 "$DIR/caddy/Caddyfile" "$ACTIVE_DIR/Caddyfile"
# A running Vector never re-reads its config, and `dc up -d` leaves it running: note a change, restart below.
vector_changed=0; cmp -s "$DIR/vector/vector.yaml" "$RUN/vector/vector.yaml" || vector_changed=1
install -m 0644 "$DIR/vector/vector.yaml" "$RUN/vector/vector.yaml"

# Supabase exit (Dec 2026): the Supabase-compatible gateway, its functions and the public API host route.
# HOST_DB_UPSTREAM=local in the app secret serves them from our PostgREST/GoTrue/edge runtime on RDS. The
# "supabase" pass-through mode went with the Supabase projects (deleted 6 Dec 2026). Unset: none of it runs.
DB_UPSTREAM=$(sed -n 's/^DB_UPSTREAM=//p' "$ROOT/host.env" | tail -1)
API_HOST=$(sed -n 's/^API_HOST=//p' "$ROOT/host.env" | tail -1)
gateway_changed=0; functions_changed=0; relay_changed=0
if [[ -n $DB_UPSTREAM ]]; then
  [[ $DB_UPSTREAM == local ]] || die "HOST_DB_UPSTREAM must be local"
  # Fail closed: the gateway matches these exact values to grant the service role, so an empty or malformed one
  # must stop the deploy, never start a gateway that compares against it. Values are checked, not printed.
  hv() { sed -n "s/^$1=//p" "$ROOT/host.env" | tail -1; }
  [[ $(hv SB_SECRET_KEY) =~ ^sb_secret_[A-Za-z0-9_-]{20,}$ ]] || die "HOST_SB_SECRET_KEY missing or malformed"
  [[ $(hv SB_PUBLISHABLE_KEY) =~ ^sb_publishable_[A-Za-z0-9_-]{20,}$ ]] || die "HOST_SB_PUBLISHABLE_KEY missing or malformed"
  for k in SERVICE_ROLE_JWT ANON_JWT; do
    [[ $(hv $k) =~ ^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$ ]] || die "HOST_$k missing or not a JWT"
  done
  (( $(hv SUPABASE_JWT_SECRET | wc -c) > 32 )) || die "HOST_SUPABASE_JWT_SECRET missing or short"
  for k in PGRST_DB_URI GOTRUE_DB_DATABASE_URL GOTRUE_JWT_ISSUER GOTRUE_API_EXTERNAL_URL GOTRUE_SITE_URL; do
    [[ -n $(hv $k) ]] || die "HOST_$k missing"
  done
  mkdir -p "$RUN/gateway" "$RUN/functions" "$RUN/posthog-relay"
  cmp -s "$DIR/posthog-relay/haproxy.cfg" "$RUN/posthog-relay/haproxy.cfg" || relay_changed=1
  install -m 0644 "$DIR/posthog-relay/haproxy.cfg" "$RUN/posthog-relay/haproxy.cfg"
  cmp -s "$DIR/gateway/Caddyfile.$DB_UPSTREAM" "$RUN/gateway/Caddyfile" || gateway_changed=1
  install -m 0644 "$DIR/gateway/Caddyfile.$DB_UPSTREAM" "$RUN/gateway/Caddyfile"
  # Copied INTO the mounted directory, never replaced: a running container would keep the old one. The edge
  # runtime reads its main service (functions/main) once at start, so a change there restarts embed below.
  diff -rq "$DIR/functions" "$RUN/functions" >/dev/null 2>&1 || functions_changed=1
  cp -R "$DIR/functions/." "$RUN/functions/"
  chmod -R a+rX "$RUN/gateway" "$RUN/functions" "$RUN/posthog-relay"
fi
# Edge Caddy imports this inside its verified, allow-listed route: the public API host goes to the gateway.
if [[ -n $DB_UPSTREAM && -n $API_HOST ]]; then
  [[ $API_HOST =~ ^[A-Za-z0-9.-]+$ ]] || die "bad HOST_API_HOST"
  # Only what outside callers need: the data API and the embedder (keys required by the gateway), Auth's OAuth
  # server and metadata (Claude signs people in to Jarvis), health, and the admin API (service key only). The
  # app makes every other Auth call (codes, passwords, refreshes) itself, internally, so /verify, /otp, /token,
  # /signup and the rest are not on the internet at all: no code guessing against Auth from outside.
  cat <<CADDY | write_atomic "$ACTIVE_DIR/api-host.caddy"
@api_host header X-Forwarded-Host $API_HOST
handle @api_host {
	@api_public path /rest/v1/* /functions/v1/brain-embed /auth/v1/oauth/* /auth/v1/.well-known/* /auth/v1/health /auth/v1/admin/* /.well-known/oauth-authorization-server/auth/v1 /.well-known/openid-configuration/auth/v1
	handle @api_public {
		reverse_proxy 127.0.0.1:8000 {
			transport http {
				dial_timeout 3s
				read_timeout 120s
			}
		}
	}
	respond "Not Found" 404
}
CADDY
else
  echo "# no public API host on this stage" | write_atomic "$ACTIVE_DIR/api-host.caddy"
fi
chmod 0644 "$ACTIVE_DIR/api-host.caddy"

# crontab: generated with the image's own node, from the vercel.json the image carries at /app/vercel.json
# (a `COPY --from=build --chown=node:node /app/vercel.json ./vercel.json` line in the runner stage).
docker run --rm --network none --entrypoint node "$IMAGE" -e 'require("fs").accessSync("/app/vercel.json")' 2>/dev/null \
  || die "image has no /app/vercel.json (add the COPY line to the Dockerfile runner stage)"
docker run --rm --network none --entrypoint node -v "$DIR:/host:ro" "$IMAGE" \
  /host/gen-crontab.mjs /app/vercel.json | write_atomic "$RUN/crontab.d/crontab" 65534:65534 0400

# --- helpers -------------------------------------------------------------------------------------
probe() { # $1 = service (web_blue|web_green), $2 = path; through the published loopback port, as Caddy sees it
  curl -sS -m 5 "http://127.0.0.1:$(port_of "${1#web_}")$2" 2>/dev/null
}

wait_ready() { # $1 = service; health must answer JSON (200 or 503) and build-info must be our commit
  local svc=$1 i body sha
  for i in $(seq 1 60); do
    if body=$(probe "$svc" /api/health) && jq -e . >/dev/null 2>&1 <<<"$body"; then
      body=$(probe "$svc" /api/build-info || true)
      sha=$(jq -r '.sha // empty' 2>/dev/null <<<"$body" || true)
      if [[ -z $EXPECTED_SHA ]]; then return 0; fi
      if [[ -n $sha && ( $sha == "$EXPECTED_SHA"* || $EXPECTED_SHA == "$sha"* ) ]]; then return 0; fi
      # A staging password gate redirects /api/build-info to the login page: no JSON, no sha.
      if [[ -z $sha && $STAGE != prod ]]; then log "build-info unreadable (staging gate?), sha not checked"; return 0; fi
    fi
    sleep 2
  done
  return 1
}

caddy_reload() { dc exec -T caddy caddy reload --config /etc/caddy/active/Caddyfile --adapter caddyfile >/dev/null; }

in_flight() { # requests Caddy is currently proxying to $1 (blue|green); 0 if unknown to the pool
  dc exec -T caddy wget -q -O - http://127.0.0.1:2019/reverse_proxy/upstreams \
    | jq -r --arg a "127.0.0.1:$(port_of "$1")" '[.[] | select(.address == $a) | .num_requests] | add // 0'
}

# --- 1. supporting services (web_* and jobs are managed below) ----------------------------------
dc build -q caddy cron
dc up -d --no-build cron vector google-token caddy redis srh
if [[ -n $DB_UPSTREAM ]]; then
  # The local services only once their database settings exist (they are needed before the flip too, to test).
  if grep -q '^PGRST_DB_URI=.' "$ROOT/host.env"; then
    dc up -d --no-build postgrest gotrue embed
    if [[ $functions_changed == 1 ]]; then log "functions changed: restarting embed"; dc restart embed >/dev/null; fi
  fi
  # PostHog's warehouse relay, on the stage whose app secret names the database it reaches (prod).
  # Never stops a deploy: without it only PostHog's warehouse sync waits.
  if grep -q '^POSTHOG_RELAY_DB_HOST=[A-Za-z0-9.-]\+$' "$ROOT/host.env"; then
    dc up -d --no-build posthog-relay || log "posthog relay did not start: PostHog's warehouse sync waits"
    if [[ $relay_changed == 1 ]]; then
      log "posthog relay config changed: restarting it"
      dc restart posthog-relay >/dev/null || log "posthog relay did not restart"
    fi
  else
    grep -q '^POSTHOG_RELAY_DB_HOST=' "$ROOT/host.env" && log "HOST_POSTHOG_RELAY_DB_HOST is not a host name: relay off"
    dc rm -sf posthog-relay >/dev/null 2>&1 || true
  fi
  dc up -d --no-build gateway
  if [[ $gateway_changed == 1 ]]; then
    log "gateway mode: $DB_UPSTREAM"
    # Graceful (in-flight requests finish on the old config). A container started a moment ago may not
    # answer on its admin API yet, so retry, then fall back to a restart (which also loads the new file).
    reloaded=0
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      if dc exec -T gateway caddy reload --config /etc/caddy/active/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
        reloaded=1; break
      fi
      sleep 1
    done
    [[ $reloaded == 1 ]] || dc restart gateway >/dev/null
  fi
fi
if [[ $vector_changed == 1 ]]; then log "vector config changed: restarting vector"; dc restart vector >/dev/null; fi

# --- 2. start the idle color on the new image ----------------------------------------------------
log "starting web_$IDLE"
dc up -d --no-deps --force-recreate "web_$IDLE"
if ! wait_ready "web_$IDLE"; then
  dc logs --no-color --tail 40 "web_$IDLE" >&2 || true
  dc stop -t 20 "web_$IDLE" >/dev/null || true
  die "web_$IDLE never became ready; $ACTIVE (if any) keeps serving"
fi

# Prove IMDS hop limit 1 holds: a bridge container must NOT get a metadata token.
if dc exec -T "web_$IDLE" node -e "fetch('http://169.254.169.254/latest/api/token',{method:'PUT',headers:{'X-aws-ec2-metadata-token-ttl-seconds':'5'},signal:AbortSignal.timeout(3000)}).then(()=>process.exit(0),()=>process.exit(1))" >/dev/null 2>&1; then
  dc stop -t 20 "web_$IDLE" >/dev/null || true
  die "app container can reach the instance metadata service"
fi

# --- 3. shift traffic: new color first, old color only as fallback --------------------------------
write_upstreams "$IDLE" "$OTHER"
caddy_reload || { write_upstreams "$OTHER" "$IDLE"; dc stop -t 20 "web_$IDLE" >/dev/null || true; die "caddy reload failed; reverted"; }
log "traffic now prefers web_$IDLE"

# jobs moves to the new image only now that the new web color proved itself. Its 300 s grace lets a
# running cron finish; a cron that fires during the restart gets a connection error and runs next hour.
dc up -d --no-build --force-recreate jobs

# --- 4. drain and retire the old color ------------------------------------------------------------
if [[ -n $ACTIVE ]]; then
  quiet=0
  for _ in $(seq 1 150); do # > Caddy's 120 s read timeout: no request can outlive this
    if [[ $(in_flight "$ACTIVE" || echo 1) == 0 ]]; then quiet=$((quiet + 1)); else quiet=0; fi
    [[ $quiet -ge 3 ]] && break
    sleep 1
  done
  [[ $quiet -ge 3 ]] || log "WARNING: web_$ACTIVE still had requests after 150 s; stopping anyway"
  # SIGTERM: Next stops accepting, finishes in-flight requests and pending after() tasks, then exits
  # (see README). -t is compose's stop_grace_period (120 s) before SIGKILL.
  dc stop -t 120 "web_$ACTIVE"
  dc rm -f "web_$ACTIVE" >/dev/null
fi

# --- 5. record -----------------------------------------------------------------------------------
[[ -n ${RESTART:-} || ! -s $STATE/current ]] || write_atomic "$STATE/previous" < "$STATE/current" # a restart keeps the rollback target
echo "$IMAGE $STAGE ${EXPECTED_SHA:--}" | write_atomic "$STATE/current"
echo "$IDLE" | write_atomic "$STATE/active"
docker image prune -f >/dev/null   # dangling layers only: the previous release stays for rollback
log "done: web_$IDLE serves $IMAGE"
