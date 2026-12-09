# syntax=docker/dockerfile:1.7

FROM oven/bun:1 AS deps-prod
WORKDIR /app
# A kit build ships this tree without a lockfile; an ejected repo carries one.
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1 AS builder
WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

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

# The server listens on PORT and reads the widget manifest from dist/.
CMD ["node", "dist/server.js"]
