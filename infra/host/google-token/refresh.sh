#!/bin/sh
# Gets a token for the host identity from Azure IMDS (audience = the Entra app ID URI in
# GOOGLE_WIF_RESOURCE) and writes it atomically to the file the app reads (GOOGLE_OIDC_TOKEN_FILE).
# Only this container and Caddy use the host network, so only they can reach IMDS.
# Env: GOOGLE_WIF_RESOURCE (e.g. api://loveiq-google-wif), HOST_CLIENT_ID. Never prints the token.
set -u
umask 022 # the app container reads the file as another user
OUT=${OUT:-/run/loveiq/google-oidc.jwt}
IMDS=${IMDS:-http://169.254.169.254/metadata/identity/oauth2/token}
MIN=30     # shortest wait (also the retry delay)
MAX=600    # longest wait

while :; do
  wait=$MIN
  if resp=$(curl -fsS -m 10 -H 'Metadata: true' -G \
        --data-urlencode "api-version=2018-02-01" --data-urlencode "resource=$GOOGLE_WIF_RESOURCE" \
        --data-urlencode "client_id=$HOST_CLIENT_ID" "$IMDS") \
     && tok=$(printf %s "$resp" | jq -er .access_token) \
     && exp=$(printf %s "$resp" | jq -er '.expires_on | tonumber') \
     && case $tok in *.*.*) true ;; *) false ;; esac; then
    tmp=$(mktemp "$OUT.XXXXXX") && printf %s "$tok" > "$tmp" && chmod 0644 "$tmp" && mv "$tmp" "$OUT"
    left=$((exp - $(date +%s)))
    # Refresh at half the remaining life, never later than MAX: IMDS hands out a new token well
    # before the old one expires, and a missed round still leaves time.
    wait=$((left / 2))
    [ "$wait" -lt "$MIN" ] && wait=$MIN
    [ "$wait" -gt "$MAX" ] && wait=$MAX
  else
    echo "token refresh failed" >&2
  fi
  sleep "$wait"
done
