#!/usr/bin/env bash
# Idempotent: drop traffic from containers to the instance metadata service (and so to the instance
# role's credentials), except from the `meta` network (caddy, google-token). Run as: bash imds-block.sh
# Installed by deploy.sh as /usr/local/sbin/loveiq-imds-block and run at boot BEFORE docker.service
# (systemd/loveiq-imds-block.service), because iptables rules do not survive a reboot.
set -euo pipefail
META_SUBNET=172.31.0.0/24 # keep in sync with the `meta` network in docker-compose.yml
IMDS=169.254.169.254

# Container traffic to the metadata address is forwarded (NATed) by the host, so it traverses FORWARD,
# where Docker jumps to DOCKER-USER first. Creating the chain here is safe if Docker is not up yet:
# Docker reuses an existing DOCKER-USER chain and keeps its rules.
iptables -N DOCKER-USER 2>/dev/null || true
rule=(DOCKER-USER -d "$IMDS" ! -s "$META_SUBNET" -j DROP)
iptables -C "${rule[@]}" 2>/dev/null || iptables -I "${rule[@]:0:1}" 1 "${rule[@]:1}"
