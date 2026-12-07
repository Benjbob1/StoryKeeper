FROM node:26.14.0-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma.config.ts tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY src ./src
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
COPY docker-entrypoint.sh /usr/local/bin/storykeeper-entrypoint
RUN chmod 0755 /usr/local/bin/storykeeper-entrypoint
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/storykeeper-entrypoint"]
CMD ["node", "dist/server.js"]
