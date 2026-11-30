# Caddy with the Azure DNS DNS-01 module. Built on the host (arm64) by deploy.sh; layers are
# cached, so it only recompiles when this file changes (a cold build needs ~1.5 GB of RAM).
# Digests are the multi-arch index digests resolved from Docker Hub on 29 Nov 2026.
# Bump all three together: builder tag, runtime tag, and xcaddy's Caddy version.
# caddy-dns/azure v0.7.0 (commit 0ac9a4e) requires Caddy v2.11.9 and libdns/azure v0.6.0.
FROM caddy:2.11.9-builder-alpine@sha256:86e132d1d6db8850352b2dbc15f82a4cb25363ac305ee41e11405873e5931f37 AS builder
RUN xcaddy build v2.11.9 --with github.com/caddy-dns/azure@v0.7.0

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
