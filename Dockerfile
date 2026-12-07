# syntax=docker/dockerfile:1
# Step 23: the production image. Three stages: install, build, and a slim runtime that runs
# `next start`. No env file or secret is ever copied in (.dockerignore); every value comes from
# the environment Coolify gives the running container.
ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Public values the build bakes in: the browser's Sentry DSN, and the origins the Content-Security-
# Policy allows (S3 bucket, Sentry, Umami). None of them is a secret.
ARG NEXT_PUBLIC_SENTRY_DSN=""
ARG S3_BUCKET=""
ARG S3_REGION=""
ARG UMAMI_SCRIPT_URL=""
# Optional: with a token, source maps go to Sentry and are then deleted from the build. This
# stage is thrown away; the token never reaches the runtime image.
ARG SENTRY_AUTH_TOKEN=""
ARG SENTRY_ORG=""
ARG SENTRY_PROJECT=""
# The demo seed (Step 22) as one plain file, so staging can be seeded from inside the container.
RUN npm run build && npm run build:seed && rm -rf .next/cache

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
# curl: Coolify's health check and the sweep cron run it inside this container.
RUN apk add --no-cache curl
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.ts ./next.config.ts
COPY --from=build /app/src/lib/security/headers.ts ./src/lib/security/headers.ts
# `npm run db:migrate` (Coolify's pre-deployment command) needs only these.
COPY --from=build /app/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --from=build /app/src/db/target.ts ./src/db/target.ts
COPY --from=build /app/src/db/migrations ./src/db/migrations
# Staging only: `SEED_DEMO=true node dist/seed.cjs` (refuses without the flag).
COPY --from=build /app/dist/seed.cjs ./dist/seed.cjs
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://localhost:3000/api/health || exit 1
CMD ["node_modules/.bin/next", "start"]
