FROM node:24-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@10.13.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts=false
COPY . .
RUN pnpm build

FROM node:24-alpine
RUN apk add --no-cache openssl
WORKDIR /app
COPY --from=build /app/.output ./.output
COPY server/db/migrations ./migrations
# For restoring a portal backup, see CLOUDFLARE.md
COPY restore.ts ./
COPY server/lib/snapshot.ts ./server/lib/
ENV NODE_ENV=production DATA_DIR=/data BACKUP_DIR=/backups MIGRATIONS_DIR=/app/migrations
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", ".output/server/index.mjs"]
