# Shared helpers for install.sh, deploy.sh and the deployer. Sourced, never run.
# Everything here avoids bash 4 features so the tests can also run it on a Mac (bash 3.2).
# Nothing here prints a secret: tokens only travel through pipes and curl config files.

HOST_ENV_FILE=${HOST_ENV_FILE:-/etc/loveiq/host.env}
IMDS=http://169.254.169.254/metadata

log() { echo "[${LOG_TAG:-host}] $*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# Reads host.env WITHOUT sourcing it: only `KEY=value` lines with a plain value are accepted, so
# a bad file can never run code. Unknown keys are ignored.
load_host_env() {
  local file=${1:-$HOST_ENV_FILE} line key val
  [[ -r $file ]] || die "cannot read $file"
  while IFS= read -r line || [[ -n $line ]]; do
    [[ -z $line || $line == \#* ]] && continue
    [[ $line =~ ^([A-Z][A-Z0-9_]*)=([A-Za-z0-9._:/@,-]*)$ ]] || die "$file: malformed line (values may only hold letters, digits and . _ : / @ , -)"
    key=${BASH_REMATCH[1]}; val=${BASH_REMATCH[2]}
    case $key in
      STAGE | ACR_NAME | KEY_VAULT_NAME | OPS_STORAGE_ACCOUNT | DEPLOY_QUEUE | RESULTS_QUEUE | HOST_CLIENT_ID | \
        FRONT_DOOR_ID | ORIGIN_HOSTNAME | ALLOWED_HOSTS | AZURE_SUBSCRIPTION_ID | DNS_RESOURCE_GROUP | GOOGLE_WIF_RESOURCE)
        printf -v "$key" %s "$val" ;;
    esac
  done < "$file"
  GOOGLE_WIF_RESOURCE=${GOOGLE_WIF_RESOURCE:-api://loveiq-google-wif}
  FRONT_DOOR_ID=$(printf %s "${FRONT_DOOR_ID:-}" | tr 'A-F' 'a-f') # the header carries it in lower case
  validate_host_env
}

validate_host_env() {
  local uuid='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  local host='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' h
  _chk() { [[ ${!1:-} =~ $2 ]] || die "host.env: $1 is missing or malformed"; }
  _chk STAGE '^(prod|staging)$'
  _chk ACR_NAME '^[a-z0-9]{5,50}$'
  _chk KEY_VAULT_NAME '^[a-zA-Z][a-zA-Z0-9-]{1,22}[a-zA-Z0-9]$'
  _chk OPS_STORAGE_ACCOUNT '^[a-z0-9]{3,24}$'
  _chk DEPLOY_QUEUE '^[a-z0-9][a-z0-9-]{2,62}$'
  _chk RESULTS_QUEUE '^[a-z0-9][a-z0-9-]{2,62}$'
  _chk HOST_CLIENT_ID "$uuid"
  _chk FRONT_DOOR_ID "$uuid"
  _chk AZURE_SUBSCRIPTION_ID "$uuid"
  _chk ORIGIN_HOSTNAME "$host"
  _chk DNS_RESOURCE_GROUP '^[A-Za-z0-9._-]{1,90}$'
  _chk GOOGLE_WIF_RESOURCE '^api://[A-Za-z0-9._-]+$'
  # The queues are fixed by stage: a typo must not point the deployer at another stage's queue.
  [[ $DEPLOY_QUEUE == "deploy-$STAGE" ]] || die "host.env: DEPLOY_QUEUE must be deploy-$STAGE"
  [[ $RESULTS_QUEUE == "deploy-$STAGE-results" ]] || die "host.env: RESULTS_QUEUE must be deploy-$STAGE-results"
  [[ -n ${ALLOWED_HOSTS:-} ]] || die "host.env: ALLOWED_HOSTS is empty"
  local IFS=,
  for h in $ALLOWED_HOSTS; do [[ $h =~ $host ]] || die "host.env: ALLOWED_HOSTS has a bad host"; done
}

# validate_origin_secret VALUE: at least 32 characters, only A-Z a-z 0-9 . _ ~ - (no quote, space or $).
validate_origin_secret() { [[ ${1:-} =~ ^[A-Za-z0-9._~-]{32,}$ ]]; }

# imds_token RESOURCE -> access token of the host identity on stdout. HOST_CLIENT_ID is passed when
# known (needed as soon as the VM has more than one identity).
imds_token() {
  local args=(-G --data-urlencode "api-version=2018-02-01" --data-urlencode "resource=$1")
  [[ -z ${HOST_CLIENT_ID:-} ]] || args+=(--data-urlencode "client_id=$HOST_CLIENT_ID")
  curl -fsS -m 10 --retry 5 --retry-all-errors -H 'Metadata: true' "${args[@]}" "$IMDS/identity/oauth2/token" | jq -er .access_token
}

# azcurl TOKEN curl-args...: the bearer goes through a config file on a pipe, never onto a command line.
azcurl() {
  local tok=$1; shift
  curl -fsS -m 30 --config <(printf 'header = "Authorization: Bearer %s"\n' "$tok") "$@"
}

write_atomic() { local dst=$1 tmp; tmp=$(mktemp "$dst.XXXXXX"); cat > "$tmp"; mv "$tmp" "$dst"; }

# Containers on the Docker bridge must never reach the metadata service (their token would be the
# host's) or the Azure WireServer. FORWARDed traffic passes DOCKER-USER; Caddy and google-token use
# the host network and are not forwarded. Azure has no IMDS hop limit, so this rule is THE control.
ensure_imds_block() {
  command -v iptables > /dev/null 2>&1 || { log "iptables missing"; return 1; }
  iptables -L DOCKER-USER -n > /dev/null 2>&1 || { log "no DOCKER-USER chain (is docker running?)"; return 1; }
  iptables -C DOCKER-USER -d 169.254.169.254 -j DROP 2> /dev/null || iptables -I DOCKER-USER 1 -d 169.254.169.254 -j DROP
  iptables -C DOCKER-USER -d 168.63.129.16 -p tcp -j DROP 2> /dev/null || iptables -I DOCKER-USER 1 -d 168.63.129.16 -p tcp -j DROP
}
