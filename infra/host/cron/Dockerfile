# supercronic + curl. The binary is verified against the sha256 GitHub publishes for the release.
# alpine digest: multi-arch index for 3.23.8, resolved from Docker Hub on 29 Nov 2026.
FROM alpine:3.23.8@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2
ARG SUPERCRONIC_VERSION=v0.2.51
ARG SUPERCRONIC_SHA256=4ae22576a78223d8ccdf5f3b3660a5cbb5288416bf0ca96afc4a36d195932b94
RUN apk add --no-cache curl ca-certificates \
 && curl -fsSL --retry 5 --retry-all-errors -o /usr/local/bin/supercronic \
      "https://github.com/aptible/supercronic/releases/download/${SUPERCRONIC_VERSION}/supercronic-linux-arm64" \
 && echo "${SUPERCRONIC_SHA256}  /usr/local/bin/supercronic" | sha256sum -c - \
 && chmod 0755 /usr/local/bin/supercronic
USER nobody
# -inotify: the crontab is replaced by rename on every deploy; reload it without a restart
ENTRYPOINT ["supercronic", "-json", "-inotify", "/etc/supercronic/crontab"]
