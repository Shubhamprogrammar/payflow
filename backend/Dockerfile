# Multi-stage build for the PayFlow API. Build context: this folder (backend/).

ARG NODE_VERSION=22-alpine

# ---- build: install all deps and compile TypeScript ------------------------------
FROM node:${NODE_VERSION} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src src
RUN npm run build

# ---- prod-deps: runtime dependencies only ----------------------------------------
FROM node:${NODE_VERSION} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# ---- runtime ---------------------------------------------------------------------
FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/dist dist

USER node
EXPOSE 4000
# Exec form: node runs as PID 1 and receives SIGTERM directly; server.ts handles it
# (graceful drain). Compose sets `init: true` to reap zombies.
CMD ["node", "--enable-source-maps", "--import", "./dist/instrument.js", "dist/server.js"]
