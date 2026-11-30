import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticate, UNAUTHORIZED_MESSAGE, type AuthConfig } from './auth.js';
import type { Db } from './db.js';
import { upsertMember } from './members.js';
import type { MemberDto } from './model.js';
import { ApiError } from './validation.js';
import { commentRoutes } from './routes/comments.js';
import { dishRoutes } from './routes/dishes.js';
import { healthRoutes } from './routes/health.js';
import { linkRoutes } from './routes/links.js';
import { productRoutes } from './routes/products.js';
import { stateRoutes } from './routes/state.js';

declare module 'fastify' {
  interface FastifyRequest {
    /**
     * Участник, которому соответствует подпись текущего запроса. Ставится в
     * onRequest после успешной авторизации (upsert по tg_user_id). В
     * публичных маршрутах и при 401 отсутствует.
     */
    stolMember?: MemberDto;
  }
}

export interface BuildAppOptions {
  db: Db;
  /** Параметры авторизации: токен, allowlist, dev-режим, часы. */
  auth: AuthConfig;
  /** Логи Fastify (pino). В тестах выключены, на сервере включены. */
  logger?: boolean;
  /**
   * Доверять `X-Forwarded-For` (Fastify `trustProxy`). Включается вместе с
   * `STOL_TRUST_PROXY=1` — только когда перед приложением стоит edge.
   */
  trustProxy?: boolean;
  /**
   * Каталог собранной SPA. По умолчанию — `dist/web` рядом с `dist/app.js`.
   * `false` отключает статику (тесты API).
   */
  webRoot?: string | false;
}

/** Защищается весь `/api`, включая `/api` и несуществующие `/api/*`. */
function isApiUrl(url: string): boolean {
  const path = url.split('?')[0] ?? url;
  return path === '/api' || path.startsWith('/api/');
}

/** Каталог `dist/web` рядом с текущим модулем: в dev он пуст, в prod — собран. */
function defaultWebRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), 'web');
}

/**
 * Собирает приложение без listen: тесты работают через app.inject().
 * Соединение с БД передаётся снаружи и закрывается владельцем.
 *
 * Формат API (описан в README): успех — прямой JSON-объект, ошибка —
 * `{ "error": { "code": "...", "message": "..." } }`.
 */
export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: options.trustProxy ?? false,
  });

  // Хук ставится до маршрутов: Fastify применяет onRequest в момент
  // регистрации маршрута. Публичны только /health и статика SPA — иначе
  // Mini App не загрузит даже индекс.
  app.addHook('onRequest', async (request) => {
    if (!isApiUrl(request.raw.url ?? '')) {
      return;
    }

    const result = authenticate(request.headers, options.auth);
    if (result.ok) {
      // Участники появляются сами из Телеграма (этап 3). Upsert идемпотентен:
      // повторный запрос не создаёт дубль, а запись — только при смене имени.
      request.stolMember = upsertMember(options.db, result.userId, result.name);
      return;
    }

    // Причина — только в лог: снаружи все отказы неразличимы.
    request.log.warn(
      {
        reason: result.reason,
        method: request.method,
        url: request.url,
        ip: request.ip,
      },
      'отказано в доступе',
    );
    throw new ApiError(401, 'UNAUTHORIZED', UNAUTHORIZED_MESSAGE);
  });

  app.register(healthRoutes);
  app.register(stateRoutes, { db: options.db });
  app.register(dishRoutes, { db: options.db });
  app.register(productRoutes, { db: options.db });
  app.register(linkRoutes, { db: options.db });
  app.register(commentRoutes, { db: options.db });

  const webRoot = options.webRoot === undefined ? defaultWebRoot() : options.webRoot;
  const serveStatic =
    webRoot !== false && existsSync(join(webRoot, 'index.html'));

  if (serveStatic) {
    app.register(fastifyStatic, {
      root: webRoot,
      prefix: '/',
      index: ['index.html'],
      // index.html не кэшируем: после пересборки ссылка должна открывать новую.
      cacheControl: false,
    });
  }

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof ApiError) {
      return reply
        .code(error.statusCode)
        .send({ error: { code: error.code, message: error.message } });
    }

    const statusCode = typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'необработанная ошибка');
      return reply
        .code(500)
        .send({ error: { code: 'INTERNAL_ERROR', message: 'Внутренняя ошибка сервера' } });
    }

    if (statusCode === 415) {
      return reply.code(415).send({
        error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Ожидается application/json' },
      });
    }

    if (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY') {
      return reply
        .code(400)
        .send({ error: { code: 'INVALID_JSON', message: 'Некорректный JSON в теле запроса' } });
    }

    return reply
      .code(statusCode)
      .send({ error: { code: 'BAD_REQUEST', message: 'Некорректный запрос' } });
  });

  app.setNotFoundHandler((request, reply) => {
    const url = request.raw.url ?? '';
    const isApi = url === '/api' || url.startsWith('/api/');
    const wantsHtml = request.headers.accept?.includes('text/html') ?? false;

    if (
      isApi ||
      !serveStatic ||
      !wantsHtml ||
      (request.method !== 'GET' && request.method !== 'HEAD')
    ) {
      return reply
        .code(404)
        .send({ error: { code: 'NOT_FOUND', message: 'Маршрут не найден' } });
    }

    // SPA: навигационный GET отдаёт index.html, маршрутизацией занимается клиент.
    reply.header('cache-control', 'no-store');
    return reply.sendFile('index.html');
  });

  return app;
}
