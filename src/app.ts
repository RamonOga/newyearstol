import Fastify, { type FastifyInstance } from 'fastify';
import type { Db } from './db.js';
import { stateRoutes } from './routes/state.js';

export interface BuildAppOptions {
  db: Db;
  /** Логи Fastify (pino). В тестах выключены, на сервере включены. */
  logger?: boolean;
}

/**
 * Собирает приложение без listen: тесты работают через app.inject().
 * Соединение с БД передаётся снаружи и закрывается владельцем.
 */
export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });
  app.register(stateRoutes, { db: options.db });
  return app;
}
