#!/usr/bin/env bash
# Deploy one stack: compile params/<stack>.bicepparam, show what-if, and (with `apply`) create.
#   infra/deploy.sh shared            # what-if only
#   infra/deploy.sh shared apply      # what-if, then deploy
# Needs: az logged in, bicep (or BICEP=/path), jq. Used by infra-deploy.yml and by hand
# (README, "first deploy"). Secrets come from LOVEIQ_* environment variables, never from files.
set -euo pipefail

stack="${1:?usage: deploy.sh shared|staging|prod [apply]}"
apply="${2:-}"
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

"${BICEP:-bicep}" build-params "$dir/params/$stack.bicepparam" --stdout > "$tmp/compiled.json"
jq -r .templateJson "$tmp/compiled.json" > "$tmp/template.json"
jq -r .parametersJson "$tmp/compiled.json" > "$tmp/parameters.json"
name="loveiq-$stack-$(date -u +%Y%m%d%H%M%S)"

az deployment sub what-if --name "$name" --location westeurope \
  --template-file "$tmp/template.json" --parameters "@$tmp/parameters.json"

if [ "$apply" = "apply" ]; then
  az deployment sub create --name "$name" --location westeurope \
    --template-file "$tmp/template.json" --parameters "@$tmp/parameters.json" --output none
fi
