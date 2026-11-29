import type { FastifyPluginAsync } from 'fastify';

/**
 * Публичная проверка живости для edge/оркестратора. Без БД и без авторизации:
 * по ней видно, что процесс поднялся, даже если `.env` ещё не настроен.
 */
export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    return { status: 'ok' };
  });
};
