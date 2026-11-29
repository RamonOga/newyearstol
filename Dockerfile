# syntax=docker/dockerfile:1
#
# Образ «Стол»: многоступенчатая сборка из исходников. Тулинг (pnpm, tsc,
# vite, python3/make/g++ для better-sqlite3) остаётся в builder-стадии;
# runtime — slim с prod-node_modules, dist и package.json.
#
#   docker build -t stol:local .
#
# Контейнер слушает 0.0.0.0:9001 (STOL_BIND_ANY=1 + STOL_TRUST_PROXY=1),
# но наружу порт публикуется только на 127.0.0.1 — см. deploy/docker-compose.yml.

FROM node:22-bookworm-slim AS builder

WORKDIR /app

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@11.7.0 --activate

# better-sqlite3 при отсутствии подходящего prebuild собирается из исходников.
# Компилятор нужен только на этапе сборки — в runtime его нет.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

# Сначала только манифесты: слой install кэшируется, пока не менялся lockfile.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json vite.config.ts ./
COPY src ./src
COPY web ./web
RUN pnpm build && pnpm build:web

# Оставляем только production-зависимости: devDependencies в образ не едут.
RUN pnpm prune --prod

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package.json ./

# uid 1000 = node; на хосте /opt/stol/data принадлежит user33 (uid 1000),
# поэтому SQLite-файл создаётся без root.
USER node

EXPOSE 9001

CMD ["node", "dist/server.js"]
