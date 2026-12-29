# Stage 1: Build the Vite client
# Same Node major as .node-version
FROM node:24-slim AS builder

RUN npm install -g pnpm@12.30.1

WORKDIR /app

# Workspace manifests first for layer caching
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY client/package.json ./client/
RUN pnpm install --filter client --frozen-lockfile

# Copy client source (+ cross-workspace shared modules it imports) and build
COPY client/ ./client/
COPY shared/ ./shared/
# Add this so it doesn't fail if we have memory limits during build
ENV NODE_OPTIONS=--max_old_space_size=4096
# Stamp build metadata for the UI badge. BUILD_TIME arrives as a build arg
# (see package.json "build") so it is evaluated per build, not per cache layer —
# a server-only rebuild previously reused this layer and shipped a stale "Built:"
# date. The ARG sits after the COPYs so only the stamp + vite compile re-run on a
# cache-warm build; deps stay cached. Single overwrite (>) keeps the file
# deterministic — no duplicate entries can accumulate.
ARG BUILD_TIME
RUN printf 'VITE_BUILD_TIME=%s\nVITE_APP_VERSION=%s\n' "$BUILD_TIME" "$(node -p "require('./package.json').version")" > /app/client/.env
RUN pnpm -C client build

# Stage 2: Setup the production Node server with Puppeteer
# Pin to the project's puppeteer version (server/package.json) so the Chrome the
# base image ships matches what the app launches. `:latest` floats and drifted a
# newer Chrome across devboxes, breaking `puppeteer browsers install chrome`.
FROM ghcr.io/puppeteer/puppeteer:26.3.0

# Root only to build the image and to set the firewall at start. docker/entrypoint.sh then runs the app as pptruser.
USER root

RUN apt-get update && apt-get install -y --no-install-recommends nftables && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm@12.30.1

# Set environment to production
ENV NODE_ENV=production
ENV PORT=80
ENV DATA_DIR=/app/data

# Use the Chrome the base image already ships. Because the base image tag is
# pinned to the project's puppeteer version, its bundled browser is exactly the
# build puppeteer looks for — so we point at that cache instead of re-downloading.
ENV PUPPETEER_CACHE_DIR=/home/pptruser/.cache/puppeteer

# Create data directory for SQLite persistence
RUN mkdir -p /app/data

WORKDIR /app

# Workspace manifests + server production dependencies
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY server/package.json ./server/
RUN pnpm install --filter server --prod --frozen-lockfile

# Copy server source (+ cross-workspace shared modules it imports)
COPY server/ ./server/
COPY shared/ ./shared/

# Copy built client from the builder stage
COPY --from=builder /app/client/dist ./client/dist

# Expose port 80
EXPOSE 80

# Set the firewall, then start the server
COPY docker/entrypoint.sh /usr/local/bin/
ENTRYPOINT ["entrypoint.sh"]
CMD ["node", "server/index.js"]
