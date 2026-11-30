#!/usr/bin/env bash
# Pull-based deployer. Long-running (systemd: loveiq-deployer.service), root, host identity.
# CI cannot run anything here: it can only put {commit, imageDigest, action} on the storage queue
# deploy-<stage>. This loop validates the message STRICTLY (validate.sh), deletes it, runs deploy.sh
# and posts the outcome to deploy-<stage>-results. The image can only be this registry's loveiq-web:
# the reference is built here from host.env and the digest, never taken from the message.
# At-most-once on purpose: the message is deleted BEFORE the deploy, so a crash can never replay a
# deploy; CI sees no result and fails by timeout. Auth: IMDS token for https://storage.azure.com/.
set -uo pipefail
umask 077

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST_DIR="$(dirname "$DIR")"
export LOG_TAG=deployer
# shellcheck source=../common/common.sh
source "$HOST_DIR/common/common.sh"
# shellcheck source=validate.sh
source "$DIR/validate.sh"

QUEUE_API_VERSION=2023-11-03
POLL_SECONDS=${POLL_SECONDS:-5}
DEPLOY_TIMEOUT=${DEPLOY_TIMEOUT:-1500}   # > deploy.sh's worst case (build, 150 s drain, 120 s stop)
WORK=${RUNTIME_DIRECTORY:-/run/loveiq-deployer}

queue_url() { echo "https://$OPS_STORAGE_ACCOUNT.queue.core.windows.net/$1"; }

# One deployer per host, even if started by hand next to the service.
single_instance() {
  mkdir -p "$WORK"
  exec 8> "$WORK/deployer.lock"
  flock -n 8 || die "another deployer is running"
}

# next_message: prints "<id>\t<popreceipt>\t<text>" for one visible message, or nothing.
next_message() {
  local tok xml id pop text
  tok=$(imds_token https://storage.azure.com/) || { log "no storage token"; return 1; }
  xml=$(azcurl "$tok" -H "x-ms-version: $QUEUE_API_VERSION" \
    "$(queue_url "$DEPLOY_QUEUE")/messages?numofmessages=1&visibilitytimeout=120") || { log "queue read failed"; return 1; }
  id=$(queue_field "$xml" MessageId)
  [[ -n $id ]] || return 0
  pop=$(queue_field "$xml" PopReceipt); text=$(queue_field "$xml" MessageText)
  printf '%s\t%s\t%s\n' "$id" "$pop" "$text"
}

delete_message() { # $1 id, $2 pop receipt (opaque, URL-encoded here)
  local tok
  tok=$(imds_token https://storage.azure.com/) || return 1
  azcurl "$tok" -X DELETE -H "x-ms-version: $QUEUE_API_VERSION" \
    "$(queue_url "$DEPLOY_QUEUE")/messages/$1?popreceipt=$(printf %s "$2" | jq -sRr @uri)" > /dev/null
}

# post_result ACTION COMMIT DIGEST OK LOGTAIL
post_result() {
  local json tok body
  json=$(jq -nc --arg c "$2" --arg d "$3" --arg a "$1" --argjson ok "$4" --arg t "$5" \
    '{commit:$c, imageDigest:$d, action:$a, ok:$ok, finishedAt:(now | todate), logTail:$t}')
  # Escape for XML (&, <, >) before wrapping.
  body=$(printf %s "$json" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g')
  tok=$(imds_token https://storage.azure.com/) || { log "no storage token, result not posted"; return 1; }
  printf '<QueueMessage><MessageText>%s</MessageText></QueueMessage>' "$body" \
    | azcurl "$tok" -X POST -H "x-ms-version: $QUEUE_API_VERSION" -H 'Content-Type: application/xml' --data-binary @- \
        "$(queue_url "$RESULTS_QUEUE")/messages?messagettl=3600" > /dev/null || { log "posting the result failed"; return 1; }
}

handle() { # $1 = message text
  local parsed action commit digest rc out
  if ! parsed=$(validate_message "$1" 2> "$WORK/reason"); then
    log "dropped a message: $(head -c 200 "$WORK/reason")"
    return 0
  fi
  read -r action commit digest <<< "$parsed"
  log "running $action for ${commit:0:12} ${digest:0:19}"
  out="$WORK/deploy.log"
  if [[ $action == deploy ]]; then
    timeout -k 30 "$DEPLOY_TIMEOUT" bash "$HOST_DIR/deploy.sh" deploy "$digest" "$commit" > "$out" 2>&1; rc=$?
  else
    timeout -k 30 "$DEPLOY_TIMEOUT" bash "$HOST_DIR/deploy.sh" rollback "$commit" "$digest" > "$out" 2>&1; rc=$?
  fi
  # The journal gets the whole output (deploy.sh prints no secrets); the queue only the redacted tail.
  cat "$out"
  post_result "$action" "$commit" "$digest" "$([[ $rc -eq 0 ]] && echo true || echo false)" \
    "$(redact_tail < "$out"; true)"
  log "$action finished, exit $rc"
  rm -f "$out"
}

main() {
  load_host_env
  single_instance
  log "watching $DEPLOY_QUEUE on $OPS_STORAGE_ACCOUNT"
  local line id pop text
  while :; do
    line=$(next_message) || { sleep 30; continue; }
    if [[ -z $line ]]; then sleep "$POLL_SECONDS"; continue; fi
    IFS=$'\t' read -r id pop text <<< "$line"
    # Delete first: a message is never replayed, whatever happens next.
    delete_message "$id" "$pop" || { log "could not delete message $id; skipping it"; sleep 30; continue; }
    handle "$text"
  done
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
