# Sidecar that writes the OIDC token Google workload identity federation exchanges for Google API
# access. alpine digest: multi-arch index for 3.23.8, resolved from Docker Hub on 29 Nov 2026
# (same as cron/Dockerfile). curl + jq only.
FROM alpine:3.23.8@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2
RUN apk add --no-cache curl jq ca-certificates
COPY refresh.sh /usr/local/bin/refresh.sh
# Non-root (nobody), every capability dropped (compose). /run/loveiq is a tmpfs volume owned by
# 65534 (docker-compose.yml), so the token is writable here, readable by the app, and never on disk.
USER 65534:65534
ENTRYPOINT ["/bin/sh", "/usr/local/bin/refresh.sh"]
