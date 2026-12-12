# V19 self-hosted image: the web app and API (the cockpit, the Agent service and the desktop app's server).
# Built from this repository; no secret is baked in. Configuration comes from the environment at run time.
FROM node:24.21.0-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
# Dependencies first so they are cached between source changes. postinstall generates the Prisma client.
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts tsconfig*.json ./
COPY scripts/run-native-typecheck.mjs ./scripts/run-native-typecheck.mjs
RUN npm ci --no-audit --no-fund
COPY . .
# Public browser settings are compiled into the site at build time. Optional: an unset or empty one is
# left out of the build environment, so the app's own defaults apply.
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_BASE_URL
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
RUN for v in NEXT_PUBLIC_APP_URL NEXT_PUBLIC_BASE_URL NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY; do \
      [ -n "$(printenv "$v")" ] || unset "$v"; done; \
    NODE_OPTIONS=--max-old-space-size=10240 npm run build

FROM node:24.21.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
# Prisma's schema tools (used by the database setup step) need OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
# Fixed user and group 10019, so Kubernetes can run it as non-root with a read-only root filesystem
# (runAsUser: 10019); /tmp and /app/.next/cache are the only places it writes.
RUN groupadd --system --gid 10019 v19 && useradd --system --uid 10019 --gid v19 --home /app v19
COPY --from=build --chown=v19:v19 /app /app
USER v19
EXPOSE 3000
ENV HOME=/tmp
CMD ["node", "node_modules/next/dist/bin/next", "start"]
