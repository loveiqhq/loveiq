# Strict checks for deploy messages and queue replies. Sourced by deployer.sh; tested by
# validate.test.mjs. bash 3.2 compatible.

# validate_message TEXT: prints "<action> <commit> <digest>" and returns 0, or prints the reason
# to stderr and returns 1. TEXT is the queue message text: JSON, or JSON in base64.
# Rules: an object with EXACTLY the keys action, commit, imageDigest, all strings; commit is 40
# lower-case hex; imageDigest is sha256: + 64 lower-case hex; action is deploy or rollback.
# \A and \z, not ^ and $: jq's regex treats ^/$ as line anchors, so "x\n<valid>" would pass.
validate_message() {
  local text=$1 json out
  if jq -e . > /dev/null 2>&1 <<< "$text"; then json=$text
  else json=$(printf %s "$text" | base64 -d 2> /dev/null) || { echo "not JSON and not base64 JSON" >&2; return 1; }
  fi
  [[ ${#json} -le 4096 ]] || { echo "message too large" >&2; return 1; }
  out=$(jq -er '
    if type != "object" then error("not an object")
    elif (keys | sort) != ["action","commit","imageDigest"] then error("unexpected or missing keys")
    elif ([.[] | type] | all(. == "string")) | not then error("values must be strings")
    elif (.commit | test("\\A[0-9a-f]{40}\\z")) | not then error("commit must be 40 lower-case hex")
    elif (.imageDigest | test("\\Asha256:[0-9a-f]{64}\\z")) | not then error("imageDigest must be sha256: and 64 lower-case hex")
    elif (.action == "deploy" or .action == "rollback") | not then error("action must be deploy or rollback")
    else "\(.action) \(.commit) \(.imageDigest)" end' <<< "$json" 2>&1) || {
    echo "${out#jq: error (at <stdin>:*): }" | head -n1 | cut -c1-200 >&2; return 1; }
  # No newline can hide in a value (the regexes above forbid it); this guards the one-line contract.
  [[ $out != *$'\n'* ]] || { echo "newline in message" >&2; return 1; }
  printf '%s\n' "$out"
}

# queue_field XML TAG: first <TAG>value</TAG> of a Queue Storage reply, XML-unescaped.
queue_field() {
  local v
  v=$(printf %s "$1" | tr -d '\r\n' | sed -n "s|.*<$2>\([^<]*\)</$2>.*|\1|p" | head -n1 \
    | sed -e 's/&quot;/"/g' -e 's/&apos;/'"'"'/g' -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&amp;/\&/g')
  printf '%s\n' "$v"
}

# redact_tail: keeps only the deploy script's own "[deploy]" lines (container logs never leave the
# host) and drops any line that mentions a credential word. Last 40 lines, 4000 characters.
redact_tail() {
  grep -a '^\[deploy\]' | grep -a -v -i -E 'token|secret|password|authorization|bearer|apikey|api-key|cookie' | tail -n 40 | tail -c 4000
}
