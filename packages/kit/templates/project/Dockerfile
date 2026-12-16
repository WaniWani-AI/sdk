# syntax=docker/dockerfile:1.7

# What gets installed. A kit build puts the app's own package.json and lockfile
# in lockfile/, when the app has one; its contents land here. An ejected repo
# has its lockfile at the root. With neither, the newest versions in range install.
FROM node:24-slim AS manifest
WORKDIR /app
COPY --from=oven/bun:1 /usr/local/bin/bun /usr/local/bin/bun
COPY package.json bun.lock* package-lock.json* lockfile* ./

FROM manifest AS deps-prod
RUN if [ -f package-lock.json ] && [ ! -f bun.lock ]; then npm ci --omit=dev; \
	else bun install --frozen-lockfile --production; fi

FROM manifest AS builder
RUN if [ -f package-lock.json ] && [ ! -f bun.lock ]; then npm ci; \
	else bun install --frozen-lockfile; fi
COPY . .
RUN npm run build

FROM node:24-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

RUN chown -R node:node /app
USER node

COPY --chown=node:node --from=deps-prod /app/node_modules ./node_modules
COPY --chown=node:node --from=builder   /app/dist         ./dist
COPY --chown=node:node package.json ./

EXPOSE 3000

# The server listens on PORT, reads the widget manifest from dist/, and answers
# a load balancer's health check at /health.
CMD ["node", "dist/server.js"]
