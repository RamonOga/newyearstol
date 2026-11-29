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

describe('POST /api/products', () => {
  it('создаёт продукт с умолчаниями и возвращает 201', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/products',
      payload: { title: 'Свёкла' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({
      id: 4,
      title: 'Свёкла',
      qty: 1,
      unit: 'шт',
      category: '',
      buyerId: null,
      status: 'need',
      note: '',
    });

    const body = await state();
    expect(body.products.map((product) => product.title)).toContain('Свёкла');
  });

  it('принимает qty = 0 (требование этапа 1: qty ≥ 0)', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/products',
      payload: { title: 'Соль', qty: 0, unit: 'г', category: 'специи' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ qty: 0, unit: 'г' });
  });

  it('принимает все поля', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/products',
      payload: {
        title: 'Мандарины',
        qty: 2.5,
        unit: 'кг',
        category: 'фрукты',
        buyerId: 1,
        status: 'in_cart',
        note: 'Без косточек',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      title: 'Мандарины',
      qty: 2.5,
      buyerId: 1,
      status: 'in_cart',
      note: 'Без косточек',
    });
  });

  it('400 на пустой title, qty < 0, строковый qty, плохой статус и чужого buyerId', async () => {
    const cases: Record<string, unknown>[] = [
      { title: '   ' },
      { title: 'Тест', qty: -1 },
      { title: 'Тест', qty: '2' },
      { title: 'Тест', status: 'later' },
      { title: 'Тест', buyerId: 999 },
      { title: 'Тест', unit: null },
    ];

    for (const payload of cases) {
      const response = await app.inject({ method: 'POST', url: '/api/products', payload });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    }
  });

  it('400 на тело не-объект', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/products',
      headers: { 'content-type': 'application/json' },
      payload: '[]',
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('PATCH /api/products/:id', () => {
  it('меняет status, qty и buyerId, возвращает обновлённый продукт', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/products/1',
      payload: { status: 'bought', qty: 3, buyerId: null },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: 1, status: 'bought', qty: 3, buyerId: null });

    const body = await state();
    expect(body.products.find((product) => product.id === 1)).toMatchObject({
      status: 'bought',
      qty: 3,
    });
  });

  it('404 на несуществующий id, 400 на плохие поля', async () => {
    const missing = await app.inject({
      method: 'PATCH',
      url: '/api/products/999',
      payload: { status: 'bought' },
    });
    expect(missing.statusCode).toBe(404);

    for (const payload of [{ qty: -1 }, { status: 'none' }, { title: ' ' }, {}]) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/products/1',
        payload,
      });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
  });
});

describe('DELETE /api/products/:id', () => {
  it('удаляет продукт и его связи, повторный DELETE — 404', async () => {
    const response = await app.inject({ method: 'DELETE', url: '/api/products/3' });
    expect(response.statusCode).toBe(204);

    const body = await state();
    expect(body.products.some((product) => product.id === 3)).toBe(false);
    expect(body.links.some((link) => link.productId === 3)).toBe(false);

    const dangling = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM dish_product WHERE product_id = ?')
      .get(3) as { n: number };
    expect(dangling.n).toBe(0);

    const again = await app.inject({ method: 'DELETE', url: '/api/products/3' });
    expect(again.statusCode).toBe(404);
  });
});
