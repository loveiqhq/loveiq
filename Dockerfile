# syntax=docker/dockerfile:1.7
#
# The LoveIQ web app as a container: `next start` in standalone mode (AWS move, Nov 2026).
# The same runtime CI's E2E already tests, so after(), proxy.ts, instrumentation, image
# optimisation and long cron routes behave exactly as they do there.
#
# Build (arm64, on GitHub's free Arm runners):
#   docker build --build-arg NEXT_PUBLIC_SITE_URL=https://www.loveiq.org \
#     --build-arg NEXT_PUBLIC_DEPLOY_ENV=production --build-arg NEXT_PUBLIC_COMMIT_SHA=$SHA ... -t web .
#
# NEXT_PUBLIC_* values are inlined into the bundle at build time, so each stage (production,
# staging, mainline) gets its own image. Server secrets are NOT build args: the host injects
# them at container start from SSM Parameter Store (infra/host/deploy.sh). No .env file is ever copied in (.dockerignore).

ARG NODE_IMAGE=node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
ENV HUSKY=0 NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
# npm ci's postinstall copies Mira's on-device voice into public/phonon (scripts/copy-phonon.mjs).
COPY scripts/copy-phonon.mjs scripts/
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
# Every NEXT_PUBLIC_* the app reads. Unset ones stay unset, exactly like on Vercel.
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_DEPLOY_ENV
ARG NEXT_PUBLIC_COMMIT_SHA
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_RECAPTCHA_SITE_KEY
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_STRIPE_CHECKOUT_PREVIEW_MODE
ARG NEXT_PUBLIC_GTM_ID
ARG NEXT_PUBLIC_POSTHOG_HOST
ARG NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
ARG NEXT_PUBLIC_TRUSTPILOT_ENABLED
ARG NEXT_PUBLIC_TRUSTPILOT_BUSINESS_UNIT_ID
ARG NEXT_PUBLIC_TRUSTPILOT_DOMAIN
ARG NEXT_PUBLIC_MIRA_GUIDE_URL
ARG NEXT_PUBLIC_TRUSTPILOT_SCORE
ARG NEXT_PUBLIC_TRUSTPILOT_REVIEW_COUNT
ARG NEXT_PUBLIC_TRUSTPILOT_TEMPLATE_ID_CAROUSEL
ARG NEXT_PUBLIC_TRUSTPILOT_TEMPLATE_ID_MICRO
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_DEPLOY_ENV=$NEXT_PUBLIC_DEPLOY_ENV \
    NEXT_PUBLIC_COMMIT_SHA=$NEXT_PUBLIC_COMMIT_SHA \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_RECAPTCHA_SITE_KEY=$NEXT_PUBLIC_RECAPTCHA_SITE_KEY \
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=$NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY \
    NEXT_PUBLIC_STRIPE_CHECKOUT_PREVIEW_MODE=$NEXT_PUBLIC_STRIPE_CHECKOUT_PREVIEW_MODE \
    NEXT_PUBLIC_GTM_ID=$NEXT_PUBLIC_GTM_ID \
    NEXT_PUBLIC_POSTHOG_HOST=$NEXT_PUBLIC_POSTHOG_HOST \
    NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN=$NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN \
    NEXT_PUBLIC_TRUSTPILOT_ENABLED=$NEXT_PUBLIC_TRUSTPILOT_ENABLED \
    NEXT_PUBLIC_TRUSTPILOT_BUSINESS_UNIT_ID=$NEXT_PUBLIC_TRUSTPILOT_BUSINESS_UNIT_ID \
    NEXT_PUBLIC_TRUSTPILOT_DOMAIN=$NEXT_PUBLIC_TRUSTPILOT_DOMAIN \
    NEXT_PUBLIC_MIRA_GUIDE_URL=$NEXT_PUBLIC_MIRA_GUIDE_URL \
    NEXT_PUBLIC_TRUSTPILOT_SCORE=$NEXT_PUBLIC_TRUSTPILOT_SCORE \
    NEXT_PUBLIC_TRUSTPILOT_REVIEW_COUNT=$NEXT_PUBLIC_TRUSTPILOT_REVIEW_COUNT \
    NEXT_PUBLIC_TRUSTPILOT_TEMPLATE_ID_CAROUSEL=$NEXT_PUBLIC_TRUSTPILOT_TEMPLATE_ID_CAROUSEL \
    NEXT_PUBLIC_TRUSTPILOT_TEMPLATE_ID_MICRO=$NEXT_PUBLIC_TRUSTPILOT_TEMPLATE_ID_MICRO \
    NEXT_OUTPUT=standalone
RUN npm run build

FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
# Two malloc arenas, not glibc's default of up to 8 per core. With more, image resizing (sharp)
# strands freed memory in every thread's arena: the server's native memory climbed ~50 MiB a
# day until the container's memory cap (Dec 2026). With two it stays flat.
ENV MALLOC_ARENA_MAX=2
# Standalone output: only the files the server traced, plus the static assets and public/
# (public/page-shots is read from disk by the MCP show_page tool).
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Read by infra/host/deploy.sh to generate the cron schedule for this exact build.
COPY --from=build --chown=node:node /app/vercel.json ./vercel.json
USER node
EXPOSE 3000
CMD ["node", "server.js"]
