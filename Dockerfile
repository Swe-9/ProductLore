# syntax=docker/dockerfile:1.7
# Multi-stage build: one image runs either the web app or the worker.
#   docker run ... productlore            -> web (next start, standalone)
#   docker run ... productlore worker     -> background job worker
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN useradd --system --uid 1001 productlore
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/db ./db
COPY --from=build /app/package.json /app/tsconfig.json ./
USER productlore
EXPOSE 3000
COPY --chmod=755 <<'EOF' /app/entrypoint.sh
#!/bin/sh
set -e
case "$1" in
  worker) exec node --import tsx src/worker/index.ts ;;
  migrate) exec node --import tsx scripts/migrate.ts ;;
  seed) exec node --import tsx scripts/seed.ts ;;
  *) exec node server.js ;;
esac
EOF
ENTRYPOINT ["/app/entrypoint.sh"]
