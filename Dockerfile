# Combined image (T06/F05): the Next.js static export served by the Express backend on one origin.
# Build from the repository root. backend/Dockerfile stays the API-only image for the backend-root Railway source.
FROM node:26.14.0-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS frontend
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM base AS build
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/prisma.config.ts backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/prisma ./prisma
COPY backend/src ./src
RUN unset DATABASE_URL && npm run db:generate && npm run build
RUN npm prune --omit=dev

FROM base AS runtime
ENV NODE_ENV=production
RUN mkdir -p /data/media && chown node:node /data/media
COPY --from=build /app/package*.json /app/prisma.config.ts ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/src ./src
COPY --from=frontend /frontend/out ./public
COPY backend/docker-entrypoint.sh /usr/local/bin/storykeeper-entrypoint
RUN chmod 0755 /usr/local/bin/storykeeper-entrypoint
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/storykeeper-entrypoint"]
CMD ["node", "dist/server.js"]
