import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DishDto, StatePayload } from '../src/model';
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

describe('POST /api/dishes', () => {
  it('создаёт блюдо с умолчаниями и возвращает 201', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/dishes',
      payload: { title: '  Салат  ' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.json()).toEqual({
      id: 3,
      title: 'Салат',
      category: '',
      cookId: null,
      status: 'idea',
      portions: 1,
      note: '',
    });

    const body = await state();
    expect(body.dishes.map((dish) => dish.title)).toContain('Салат');
  });

  it('принимает все поля', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/dishes',
      payload: {
        title: 'Холодец',
        category: 'закуски',
        cookId: 2,
        status: 'cooking',
        portions: 4,
        note: 'С вечера',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      title: 'Холодец',
      category: 'закуски',
      cookId: 2,
      status: 'cooking',
      portions: 4,
      note: 'С вечера',
    });
  });

  it('400 на пустой/пробельный title', async () => {
    for (const title of ['', '   ', undefined]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/dishes',
        payload: title === undefined ? {} : { title },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    }
  });

  it('400 на неизвестный статус, portions < 1 и несуществующего cookId', async () => {
    const cases: Record<string, unknown>[] = [
      { title: 'Тест', status: 'готово' },
      { title: 'Тест', portions: 0 },
      { title: 'Тест', portions: 1.5 },
      { title: 'Тест', cookId: 999 },
      { title: 'Тест', note: 42 },
    ];

    for (const payload of cases) {
      const response = await app.inject({ method: 'POST', url: '/api/dishes', payload });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    }
  });

  it('400 на битый JSON', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/dishes',
      headers: { 'content-type': 'application/json' },
      payload: '{"title": ',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'INVALID_JSON' } });
  });
});

describe('PATCH /api/dishes/:id', () => {
  it('меняет статус, порции и повара, возвращает обновлённое блюдо', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/dishes/2',
      payload: { status: 'done', portions: 8, cookId: null, title: 'Утка' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: 2,
      title: 'Утка',
      status: 'done',
      portions: 8,
      cookId: null,
    });

    const body = await state();
    expect(body.dishes.find((dish) => dish.id === 2)).toMatchObject({
      status: 'done',
      portions: 8,
    });
  });

  it('404 на несуществующий id и 400 на неизвестный статус', async () => {
    const missing = await app.inject({
      method: 'PATCH',
      url: '/api/dishes/999',
      payload: { status: 'done' },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });

    const badStatus = await app.inject({
      method: 'PATCH',
      url: '/api/dishes/1',
      payload: { status: 'later' },
    });
    expect(badStatus.statusCode).toBe(400);

    const empty = await app.inject({
      method: 'PATCH',
      url: '/api/dishes/1',
      payload: {},
    });
    expect(empty.statusCode).toBe(400);
  });

  it('400 на нечисловой id в пути', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/dishes/abc',
      payload: { status: 'done' },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('DELETE /api/dishes/:id', () => {
  it('удаляет блюдо и его связи, повторный DELETE — 404', async () => {
    const before = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM dish_product WHERE dish_id = ?')
      .get(1) as { n: number };
    expect(before.n).toBe(1);

    const response = await app.inject({ method: 'DELETE', url: '/api/dishes/1' });
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');

    const body = await state();
    expect(body.dishes.some((dish: DishDto) => dish.id === 1)).toBe(false);
    expect(body.links.some((link) => link.dishId === 1)).toBe(false);

    const dangling = ctx.db
      .prepare('SELECT COUNT(*) AS n FROM dish_product WHERE dish_id = ?')
      .get(1) as { n: number };
    expect(dangling.n).toBe(0);

    const again = await app.inject({ method: 'DELETE', url: '/api/dishes/1' });
    expect(again.statusCode).toBe(404);
  });
});
