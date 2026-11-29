import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../db.js';
import { isPlainObject, notFound, parsePositiveId } from '../validation.js';

export interface LinkRoutesOptions {
  db: Db;
}

interface LinkPair {
  dishId: number;
  productId: number;
}

/**
 * Пара id берётся из JSON-тела, а для DELETE — из тела или query
 * (`/api/links?dishId=1&productId=2`). Тело приоритетнее.
 */
function parsePair(body: unknown, query: unknown): LinkPair {
  const bodyObject = isPlainObject(body) ? body : {};
  const queryObject = isPlainObject(query) ? query : {};
  const dishRaw = 'dishId' in bodyObject ? bodyObject.dishId : queryObject.dishId;
  const productRaw = 'productId' in bodyObject ? bodyObject.productId : queryObject.productId;

  return {
    dishId: parsePositiveId(dishRaw, 'dishId'),
    productId: parsePositiveId(productRaw, 'productId'),
  };
}

function assertTargets(db: Db, pair: LinkPair): void {
  if (!db.prepare('SELECT 1 AS ok FROM dishes WHERE id = ?').get(pair.dishId)) {
    throw notFound(`Блюдо id=${pair.dishId} не найдено`);
  }
  if (!db.prepare('SELECT 1 AS ok FROM products WHERE id = ?').get(pair.productId)) {
    throw notFound(`Продукт id=${pair.productId} не найден`);
  }
}

export const linkRoutes: FastifyPluginAsync<LinkRoutesOptions> = async (app, opts) => {
  const { db } = opts;

  app.post('/api/links', async (request, reply) => {
    const pair = parsePair(request.body, {});
    assertTargets(db, pair);

    // Идемпотентно: повторная привязка не падает и не создаёт дубль.
    const info = db
      .prepare(
        `INSERT INTO dish_product (dish_id, product_id) VALUES (?, ?)
         ON CONFLICT (dish_id, product_id) DO NOTHING`,
      )
      .run(pair.dishId, pair.productId);

    return reply.code(info.changes === 1 ? 201 : 200).send(pair);
  });

  app.delete('/api/links', async (request, reply) => {
    const pair = parsePair(request.body, request.query);
    assertTargets(db, pair);

    const removed = db
      .prepare('DELETE FROM dish_product WHERE dish_id = ? AND product_id = ?')
      .run(pair.dishId, pair.productId).changes;

    if (removed === 0) {
      throw notFound(`Связь блюдо ${pair.dishId} ↔ продукт ${pair.productId} не найдена`);
    }
    return reply.code(204).send();
  });
};
