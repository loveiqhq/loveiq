#!/usr/bin/env bash
# Installs the host runtime. Run as root by the VM's cloud-init after it has unzipped the host
# bundle to /opt/loveiq/host:   bash /opt/loveiq/host/install.sh
# Idempotent: safe on every boot and after every infra change. Reads /etc/loveiq/host.env (see
# README.md). Never prints a secret (it handles none: secrets are fetched by deploy.sh).
set -euo pipefail
umask 022

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT=/opt/loveiq
COMPOSE_VERSION=v2.39.4
PLUGIN_DIR=/usr/local/lib/docker/cli-plugins
LOG_TAG=install
# shellcheck source=common/common.sh
source "$DIR/common/common.sh"

[[ $EUID -eq 0 ]] || die "run as root"
[[ $DIR == "$ROOT/host" ]] || die "expected to run from $ROOT/host, not $DIR"
load_host_env   # stops here when host.env is missing or malformed
log "stage $STAGE, registry $ACR_NAME, vault $KEY_VAULT_NAME, queue $DEPLOY_QUEUE"

# --- packages -----------------------------------------------------------------------------------
need=()
for c in jq curl flock iptables findmnt; do command -v "$c" > /dev/null 2>&1 || need+=("$c"); done
if [[ ${#need[@]} -gt 0 ]]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq jq curl util-linux iptables ca-certificates
fi
if ! command -v docker > /dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq docker.io   # Ubuntu's own, signed package
fi
systemctl enable --now docker

if ! docker compose version > /dev/null 2>&1; then
  log "installing docker compose $COMPOSE_VERSION"
  base=https://github.com/docker/compose/releases/download/$COMPOSE_VERSION
  tmp=$(mktemp -d)
  curl -fsSL --retry 5 --retry-all-errors -o "$tmp/docker-compose" "$base/docker-compose-linux-aarch64"
  curl -fsSL --retry 5 --retry-all-errors -o "$tmp/sum" "$base/docker-compose-linux-aarch64.sha256"
  # The .sha256 file names the asset; compare the hash against the file saved under another name.
  [[ "$(awk '{print $1}' "$tmp/sum")" == "$(sha256sum "$tmp/docker-compose" | awk '{print $1}')" ]] \
    || die "docker compose checksum mismatch"
  install -d -m 0755 "$PLUGIN_DIR"
  install -m 0755 "$tmp/docker-compose" "$PLUGIN_DIR/docker-compose"
  rm -rf "$tmp"
  docker compose version > /dev/null
fi

# --- directories --------------------------------------------------------------------------------
# state/ and run/ survive bundle replacements; /run/loveiq-env (secrets, tmpfs) is made by deploy.sh.
install -d -m 0755 /etc/loveiq
install -d -m 0700 "$ROOT" "$ROOT/state" "$ROOT/run" "$ROOT/run/caddy" "$ROOT/run/vector" "$ROOT/run/crontab.d"
chmod 0644 /etc/loveiq/host.env   # configuration only, no secrets

# --- systemd units ------------------------------------------------------------------------------
changed=0
for u in "$DIR"/systemd/*.service "$DIR"/deployer/*.service; do
  dst=/etc/systemd/system/$(basename "$u")
  cmp -s "$u" "$dst" 2> /dev/null || { install -m 0644 "$u" "$dst"; changed=1; }
done
[[ $changed -eq 0 ]] || systemctl daemon-reload
systemctl enable loveiq-imds-block.service loveiq-boot.service loveiq-deployer.service > /dev/null
systemctl start loveiq-imds-block.service   # the DOCKER-USER rule, now and (via the unit) after every boot

# The deployer: start it, or restart it onto the new bundle, but never kill a deploy in progress
# (deploy.sh holds the lock). A deferred restart takes effect at the next restart of the service.
if systemctl is-active --quiet loveiq-deployer.service; then
  if flock -n "$ROOT/deploy.lock" true 2> /dev/null; then systemctl restart loveiq-deployer.service
  else log "a deploy is running: deployer restart deferred"; fi
else
  systemctl start loveiq-deployer.service
fi
# loveiq-boot.service is enabled, not started: with nothing deployed it would do nothing, and after a
# reboot it redeploys the current release.

# --- checks (warnings only; install must not block the first boot) --------------------------------
iptables -C DOCKER-USER -d 169.254.169.254 -j DROP 2> /dev/null || log "WARNING: the metadata DROP rule is not in DOCKER-USER"
# caddy-dns/azure always asks IMDS for the VM's one identity WITHOUT a client id: that only works
# when the VM has exactly one identity.
if curl -fsS -m 10 --retry 3 --retry-all-errors -H 'Metadata: true' -G --data-urlencode api-version=2018-02-01 \
  --data-urlencode resource=https://management.azure.com/ "$IMDS/identity/oauth2/token" > /dev/null 2>&1; then
  log "identity check: IMDS answers without a client id (Caddy's DNS module will work)"
else
  log "WARNING: IMDS gives no token without a client id; the VM must carry exactly ONE user-assigned identity (Caddy cannot pick one)"
fi
if imds_token https://vault.azure.net > /dev/null 2>&1; then
  log "identity check: HOST_CLIENT_ID answers"
else
  log "WARNING: no token for HOST_CLIENT_ID yet (identity not attached or roles still propagating)"
fi
log "installed"
