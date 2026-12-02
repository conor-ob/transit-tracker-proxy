# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# Applies Direction filters to the schedule between the gateway and transit-tracker-api.
# Built from the repo root so turbo can prune the workspace down to this app

FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS base
RUN apk add --no-cache libc6-compat
# Use the pnpm version pinned in package.json#packageManager
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN npm install --global corepack@latest && corepack enable


# Prune the monorepo down to @transit-tracker/schedule-proxy and its workspace
# dependencies
FROM base AS pruner
WORKDIR /app
RUN npm install --global turbo@2
COPY . .
RUN turbo prune @transit-tracker/schedule-proxy --docker


# Build schedule-proxy
FROM base AS builder
WORKDIR /app

# Install dependencies first so they are cached between source changes
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile

COPY --from=pruner /app/out/full/ .
RUN pnpm turbo build --filter=@transit-tracker/schedule-proxy
RUN pnpm prune --prod --no-optional
RUN rm -rf ./**/*/src


# Run schedule-proxy as a non-root user
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS runner

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nodejs
USER nodejs

WORKDIR /app
COPY --from=builder --chown=nodejs:nodejs /app .
WORKDIR /app/apps/schedule-proxy

ENV NODE_ENV=production

# The loader hook lets OpenTelemetry patch modules loaded with `import`, and
# instrumentation.mjs starts the SDK before the app loads
CMD ["node", "--experimental-loader=@opentelemetry/instrumentation/hook.mjs", "--import", "./dist/instrumentation.mjs", "dist/index.mjs"]
