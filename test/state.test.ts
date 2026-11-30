import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StatePayload } from '../src/routes/state';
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

describe('GET /api/state', () => {
  it('отдаёт 200, JSON и ровно те данные, что лежат в seed', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/state' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);

    const body = response.json() as StatePayload;

    expect(Object.keys(body).sort()).toEqual([
      'comments',
      'dishes',
      'links',
      'members',
      'products',
    ]);
    expect(body).toEqual({
      // Третий участник появляется сам: подпись тестового пользователя
      // (id 1001, first_name «Тест») прошла upsert при первом же запросе.
      members: [
        { id: 1, tgUserId: null, name: 'Аня' },
        { id: 2, tgUserId: null, name: 'Борис' },
        { id: 3, tgUserId: 1001, name: 'Тест' },
      ],
      dishes: [
        {
          id: 1,
          title: 'Оливье',
          category: 'салаты',
          cookId: 1,
          status: 'agreed',
          portions: 6,
          note: 'Без горошка — как в прошлом году',
        },
        {
          id: 2,
          title: 'Утка с яблоками',
          category: 'горячее',
          cookId: 2,
          status: 'idea',
          portions: 4,
          note: 'Рецепт у бабушки',
        },
      ],
      products: [
        {
          id: 1,
          title: 'Картофель',
          qty: 2,
          unit: 'кг',
          category: 'овощи',
          buyerId: 1,
          status: 'need',
          note: '',
        },
        {
          id: 2,
          title: 'Яблоки',
          qty: 1.5,
          unit: 'кг',
          category: 'фрукты',
          buyerId: 2,
          status: 'in_cart',
          note: 'Антоновка',
        },
        {
          id: 3,
          title: 'Майонез',
          qty: 1,
          unit: 'шт',
          category: 'соусы',
          buyerId: null,
          status: 'bought',
          note: '',
        },
      ],
      links: [{ dishId: 1, productId: 3 }],
      comments: [],
    });
  });

  it('количество строк: seed 2 + подписавшийся участник, 2 / 3 / 1 / 0', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/state' });
    const body = response.json() as StatePayload;

    expect(body.members).toHaveLength(3);
    expect(body.members.filter((member) => member.tgUserId === 1001)).toHaveLength(1);
    expect(body.dishes).toHaveLength(2);
    expect(body.products).toHaveLength(3);
    expect(body.links).toHaveLength(1);
    expect(body.comments).toEqual([]);
  });
});
