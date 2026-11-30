#!/usr/bin/env bash
# Runs ON the host, started by the deployer (never by CI directly). Needs root.
#   bash deploy.sh deploy <sha256:DIGEST> <COMMIT>   deploy this registry's loveiq-web@DIGEST
#   bash deploy.sh rollback [<COMMIT> <sha256:DIGEST>]  redeploy the previous release; when given,
#                                                     COMMIT and DIGEST must match it (CI's intent)
#   bash deploy.sh redeploy                           the current release again (boot: re-renders secrets)
# Invoked as `bash` (zip extraction drops exec bits) from /opt/loveiq/host, a directory that is
# REPLACED on every infra change: nothing durable lives there. Durable state: /opt/loveiq/{state,run}.
# Secrets live only on tmpfs (/run/loveiq-env) and in the containers' environment. Never prints
# secrets: no `set -x`, values only pass through pipes and root-only files.
set -euo pipefail
umask 077

ROOT=/opt/loveiq
RUN=$ROOT/run
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATE=$ROOT/state
ACTIVE_DIR=$RUN/caddy
SECRETS=/run/loveiq-env        # tmpfs: app.env, compose.env, cron-secrets/, docker/ (registry login)
LOG_TAG=deploy
# shellcheck source=common/common.sh
source "$DIR/common/common.sh"
load_host_env
export DOCKER_CONFIG=$SECRETS/docker

# --- inputs ------------------------------------------------------------------------------------
REGISTRY=$ACR_NAME.azurecr.io
MODE=${1:-}
case $MODE in
  deploy)
    DIGEST=${2:?usage: deploy.sh deploy <sha256:digest> <commit>}
    EXPECTED_SHA=${3:?commit required}
    [[ $DIGEST =~ ^sha256:[0-9a-f]{64}$ ]] || die "bad digest"
    [[ $EXPECTED_SHA =~ ^[0-9a-f]{40}$ ]] || die "bad commit"
    IMAGE=$REGISTRY/loveiq-web@$DIGEST ;;
  rollback | redeploy)
    f=$STATE/previous; [[ $MODE == redeploy ]] && f=$STATE/current
    if [[ ! -s $f ]]; then
      [[ $MODE == redeploy ]] && { log "nothing deployed yet; nothing to redeploy"; exit 0; }
      die "no previous release recorded"
    fi
    read -r IMAGE _ EXPECTED_SHA < "$f"
    [[ $EXPECTED_SHA == - ]] && EXPECTED_SHA="" || true
    if [[ $MODE == rollback && -n ${2:-} ]]; then
      [[ $IMAGE == *"@${3:-}" && ( -z $EXPECTED_SHA || $EXPECTED_SHA == "$2" ) ]] \
        || die "the previous release is not the one the rollback asked for"
    fi
    log "$MODE: $IMAGE" ;;
  *) die "usage: deploy.sh deploy|rollback|redeploy ..." ;;
esac
# The only image we run is this registry's loveiq-web, by digest.
[[ $IMAGE =~ ^${ACR_NAME}\.azurecr\.io/loveiq-web@sha256:[0-9a-f]{64}$ ]] || die "IMAGE must be $REGISTRY/loveiq-web@sha256:<64 hex>"

mkdir -p "$STATE" "$RUN/caddy" "$RUN/vector" "$RUN/crontab.d"
exec 9>"$ROOT/deploy.lock"
flock -n 9 || die "another deploy is running"

# The secrets directory must be tmpfs, or "never at rest" would be a lie.
install -d -m 0700 "$SECRETS" "$SECRETS/docker" "$SECRETS/cron-secrets"
[[ $(findmnt -no FSTYPE -T "$SECRETS") == tmpfs ]] || die "$SECRETS is not on tmpfs"
ensure_imds_block || log "warning: could not install the metadata block rule; the container probe below decides"
docker compose version > /dev/null 2>&1 || die "docker compose plugin missing (install.sh installs it)"

# --- image -----------------------------------------------------------------------------------------
# Registry login with the VM identity, WITHOUT the az CLI: the same exchange `az acr login` does
# (IMDS token for Azure Resource Manager -> ACR /oauth2/exchange -> refresh token -> docker login
# with the all-zero user). Chosen over `az acr login --identity` because it adds no Python/az
# install (~700 MB) to a 4 GiB host, and it is one more call in the pattern the deployer and Key
# Vault fetch already use. The token is valid 3 h and lives only in $DOCKER_CONFIG on tmpfs.
acr_login() {
  local arm refresh
  arm=$(imds_token https://management.azure.com/)
  refresh=$(printf 'grant_type=access_token&service=%s&access_token=%s' "$REGISTRY" "$arm" \
    | curl -fsS -m 30 --retry 3 --retry-all-errors -X POST -H 'Content-Type: application/x-www-form-urlencoded' \
        --data-binary @- "https://$REGISTRY/oauth2/exchange" | jq -er .refresh_token)
  printf %s "$refresh" | docker login "$REGISTRY" --username 00000000-0000-0000-0000-000000000000 --password-stdin > /dev/null
}
acr_login
docker pull -q "$IMAGE" > /dev/null
if [[ -z $EXPECTED_SHA ]]; then
  EXPECTED_SHA=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE" 2>/dev/null || true)
  [[ $EXPECTED_SHA == "<no value>" ]] && EXPECTED_SHA="" || true
fi
[[ -n $EXPECTED_SHA || $STAGE != prod ]] || die "production deploys need the expected commit sha"

# --- secrets -> tmpfs files (never echoed) -------------------------------------------------------
# Key Vault secret app-env (one JSON object), read with the VM identity over REST.
KV_TOKEN=$(imds_token https://vault.azure.net)
APP_JSON=$(azcurl "$KV_TOKEN" "https://$KEY_VAULT_NAME.vault.azure.net/secrets/app-env?api-version=7.4" | jq -er .value)
unset KV_TOKEN
jq -e 'type == "object"' <<<"$APP_JSON" >/dev/null || die "app-env is not a JSON object"

# env_file `raw` format: KEY=value, value taken literally; a newline in a value would corrupt it.
jq -e '[to_entries[] | select(.value | tostring | test("\n"))] | length == 0' <<<"$APP_JSON" >/dev/null \
  || die "a secret value contains a newline"
# Keys starting HOST_ belong to the host, not the app. Only the two Axiom keys are used.
jq -r 'to_entries[] | select(.key | startswith("HOST_") | not)
       | select(.key != "ORIGIN_VERIFY_SECRET")   # Caddy only, never the app
       | select(.key | test("^[A-Za-z_][A-Za-z0-9_]*$")) | "\(.key)=\(.value | tostring)"' <<<"$APP_JSON" \
  | write_atomic "$SECRETS/app.env"
# curl reads the bearer from this header file (`-H @file`): never on a command line / in `ps`.
# Owned by the cron container's user (nobody), unreadable to everyone else.
jq -r '"Authorization: Bearer \(.CRON_SECRET // error("CRON_SECRET missing"))"' <<<"$APP_JSON" \
  | write_atomic "$SECRETS/cron-secrets/cron-auth"
chown 65534:65534 "$SECRETS/cron-secrets/cron-auth"; chmod 0400 "$SECRETS/cron-secrets/cron-auth"
AXIOM_TOKEN=$(jq -r '.HOST_AXIOM_TOKEN // empty' <<<"$APP_JSON")
AXIOM_DATASET=$(jq -r '.HOST_AXIOM_DATASET // empty' <<<"$APP_JSON")
ORIGIN_VERIFY=$(jq -r '.ORIGIN_VERIFY_SECRET // empty' <<<"$APP_JSON")
unset APP_JSON
[[ -n $AXIOM_TOKEN && -n $AXIOM_DATASET ]] || die "HOST_AXIOM_TOKEN / HOST_AXIOM_DATASET missing from app-env"
# compose interpolates `$` in --env-file values.
[[ $AXIOM_TOKEN != *'$'* && $AXIOM_DATASET != *'$'* ]] || die "HOST_AXIOM_* must not contain a dollar sign"
# The origin secret Front Door adds as X-Origin-Verify; Caddy only. Plain characters, so it is safe in
# the Caddyfile and in compose.env, and long enough to be a secret.
validate_origin_secret "$ORIGIN_VERIFY" || die "ORIGIN_VERIFY_SECRET in app-env is missing, too short or has odd characters"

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
  printf 'IMAGE=%s\nIMAGE_BLUE=%s\nIMAGE_GREEN=%s\nSTAGE=%s\n' "$IMAGE" "$IMAGE_BLUE" "$IMAGE_GREEN" "$STAGE"
  printf 'ORIGIN_DOMAIN=%s\nAFD_FDID=%s\nAZURE_SUBSCRIPTION_ID=%s\nAZURE_DNS_RESOURCE_GROUP=%s\n' \
    "$ORIGIN_HOSTNAME" "$FRONT_DOOR_ID" "$AZURE_SUBSCRIPTION_ID" "$DNS_RESOURCE_GROUP"
  printf 'HOST_CLIENT_ID=%s\nGOOGLE_WIF_RESOURCE=%s\nAXIOM_TOKEN=%s\nAXIOM_DATASET=%s\nORIGIN_VERIFY=%s\n' \
    "$HOST_CLIENT_ID" "$GOOGLE_WIF_RESOURCE" "$AXIOM_TOKEN" "$AXIOM_DATASET" "$ORIGIN_VERIFY"
} | write_atomic "$SECRETS/compose.env"
unset AXIOM_TOKEN AXIOM_DATASET ORIGIN_VERIFY

dc() { docker compose --env-file "$SECRETS/compose.env" -f "$DIR/docker-compose.yml" "$@"; }

# --- caddy snippets ------------------------------------------------------------------------------
# Host allow-list (host.env ALLOWED_HOSTS, comma separated; already validated) as case-insensitive,
# dot-escaped, anchored regex keys for Caddy's `map`.
IFS=, read -r -a SITE_HOSTS <<<"$ALLOWED_HOSTS"
for h in "${SITE_HOSTS[@]}"; do printf '~(?i)^%s$ 1\n' "${h//./\\.}"; done | write_atomic "$ACTIVE_DIR/hosts.map"
# Colors are published on loopback only; Caddy runs on the host network and dials these.
port_of() { case $1 in blue) echo 3001 ;; green) echo 3002 ;; *) die "bad color $1" ;; esac; }
write_upstreams() { printf 'to 127.0.0.1:%s 127.0.0.1:%s\n' "$(port_of "$1")" "$(port_of "$2")" | write_atomic "$ACTIVE_DIR/upstreams.caddy"; }
[[ -f $ACTIVE_DIR/upstreams.caddy ]] || write_upstreams blue green

# Config files the containers mount live in $RUN (this directory is replaced on every infra change).
install -m 0644 "$DIR/caddy/Caddyfile" "$ACTIVE_DIR/Caddyfile"
install -m 0644 "$DIR/vector/vector.yaml" "$RUN/vector/vector.yaml"

# crontab: generated with the image's own node, from the vercel.json the image carries at /app/vercel.json
# (a `COPY --from=build --chown=node:node /app/vercel.json ./vercel.json` line in the runner stage).
docker run --rm --network none --entrypoint node "$IMAGE" -e 'require("fs").accessSync("/app/vercel.json")' 2>/dev/null \
  || die "image has no /app/vercel.json (add the COPY line to the Dockerfile runner stage)"
docker run --rm --network none --entrypoint node -v "$DIR:/host:ro" "$IMAGE" \
  /host/gen-crontab.mjs /app/vercel.json | write_atomic "$RUN/crontab.d/crontab"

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
dc build -q caddy cron google-token
dc up -d --no-build cron vector google-token caddy

# --- 2. start the idle color on the new image ----------------------------------------------------
log "starting web_$IDLE"
dc up -d --no-deps --force-recreate "web_$IDLE"
if ! wait_ready "web_$IDLE"; then
  dc logs --no-color --tail 40 "web_$IDLE" >&2 || true
  dc stop -t 20 "web_$IDLE" >/dev/null || true
  die "web_$IDLE never became ready; $ACTIVE (if any) keeps serving"
fi

# Prove the metadata block holds: a bridge container must NOT reach the metadata service (its token
# would be the host's). Any HTTP answer, even an error, means reachable; the DROP rule gives a timeout.
if dc exec -T "web_$IDLE" node -e "fetch('http://169.254.169.254/metadata/instance?api-version=2021-02-01',{headers:{Metadata:'true'},signal:AbortSignal.timeout(3000)}).then(()=>process.exit(0),()=>process.exit(1))" >/dev/null 2>&1; then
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
# A redeploy of the same image must not overwrite the rollback target.
if [[ -s $STATE/current && $OLD != "$IMAGE" ]]; then write_atomic "$STATE/previous" < "$STATE/current"; fi
echo "$IMAGE $STAGE ${EXPECTED_SHA:--}" | write_atomic "$STATE/current"
echo "$IDLE" | write_atomic "$STATE/active"
docker image prune -f >/dev/null   # dangling layers only: the previous release stays for rollback
log "done: web_$IDLE serves $IMAGE"
