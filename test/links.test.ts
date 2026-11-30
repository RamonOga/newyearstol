import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StatePayload } from '../src/model';
import { createTestContext, type TestContext } from './helpers';

let ctx: TestContext;
let app: FastifyInstance;

beforeEach(() => {
  ctx = createTestContext();
  app = ctx.app;
});

afterEach(async () => {
  await ctx.close();
});

async function state(): Promise<StatePayload> {
  return (await app.inject({ method: 'GET', url: '/api/state' })).json() as StatePayload;
}

describe('POST /api/links', () => {
  it('создаёт связь (201), повтор идемпотентен (200), дубля нет', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/api/links',
      payload: { dishId: 2, productId: 1 },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ dishId: 2, productId: 1 });

    const repeat = await app.inject({
      method: 'POST',
      url: '/api/links',
      payload: { dishId: 2, productId: 1 },
    });
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json()).toEqual({ dishId: 2, productId: 1 });

    const body = await state();
    const same = body.links.filter((link) => link.dishId === 2 && link.productId === 1);
    expect(same).toHaveLength(1);

    const rows = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM dish_product WHERE dish_id = 2 AND product_id = 1')
      .get() as { n: number };
    expect(rows.n).toBe(1);
  });

  it('404 на несуществующее блюдо или продукт, 400 на плохие id', async () => {
    const noDish = await app.inject({
      method: 'POST',
      url: '/api/links',
      payload: { dishId: 999, productId: 1 },
    });
    expect(noDish.statusCode).toBe(404);
    expect(noDish.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });

    const noProduct = await app.inject({
      method: 'POST',
      url: '/api/links',
      payload: { dishId: 1, productId: 999 },
    });
    expect(noProduct.statusCode).toBe(404);

    for (const payload of [{}, { dishId: 1 }, { dishId: 0, productId: 1 }, { dishId: 1.5, productId: 1 }]) {
      const response = await app.inject({ method: 'POST', url: '/api/links', payload });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
  });
});

describe('DELETE /api/links', () => {
  it('удаляет связь по телу, повтор — 404', async () => {
    const response = await app.inject({
      method: 'DELETE',
      url: '/api/links',
      payload: { dishId: 1, productId: 3 },
    });
    expect(response.statusCode).toBe(204);

    const body = await state();
    expect(body.links).toHaveLength(0);

    const again = await app.inject({
      method: 'DELETE',
      url: '/api/links',
      payload: { dishId: 1, productId: 3 },
    });
    expect(again.statusCode).toBe(404);
  });

  it('удаляет связь по query', async () => {
    const added = await app.inject({
      method: 'POST',
      url: '/api/links',
      payload: { dishId: 2, productId: 2 },
    });
    expect(added.statusCode).toBe(201);

    const response = await app.inject({
      method: 'DELETE',
      url: '/api/links?dishId=2&productId=2',
    });
    expect(response.statusCode).toBe(204);

    const body = await state();
    expect(body.links.some((link) => link.dishId === 2 && link.productId === 2)).toBe(false);
  });

  it('400 без полей и 404 на несуществующую пару', async () => {
    const missing = await app.inject({ method: 'DELETE', url: '/api/links' });
    expect(missing.statusCode).toBe(400);

    const badLink = await app.inject({
      method: 'DELETE',
      url: '/api/links',
      payload: { dishId: 2, productId: 2 },
    });
    expect(badLink.statusCode).toBe(404);
  });
});

describe('каскад при удалении', () => {
  it('удаление блюда не оставляет связей в dish_product', async () => {
    expect((await state()).links).toHaveLength(1);

    const response = await app.inject({ method: 'DELETE', url: '/api/dishes/1' });
    expect(response.statusCode).toBe(204);

    const body = await state();
    expect(body.links).toEqual([]);

    const dangling = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM dish_product WHERE dish_id = 1')
      .get() as { n: number };
    expect(dangling.n).toBe(0);
  });

  it('удаление продукта не оставляет связей в dish_product', async () => {
    const response = await app.inject({ method: 'DELETE', url: '/api/products/3' });
    expect(response.statusCode).toBe(204);

    const dangling = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM dish_product WHERE product_id = 3')
      .get() as { n: number };
    expect(dangling.n).toBe(0);
    expect((await state()).links).toEqual([]);
  });
});
