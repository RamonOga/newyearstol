import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { openDb, type Db } from '../src/db';
import type { StatePayload } from '../src/model';
import { initDataHeaders, testAuthConfig } from './auth-helpers';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'stol-persist-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('перезапуск процесса', () => {
  it('созданные через API блюдо, продукт и связь переживают переоткрытие SQLite', async () => {
    const dbPath = join(makeTempDir(), 'stol.db');

    const headers = initDataHeaders();
    let db: Db = openDb({ path: dbPath, seed: true });
    let app: FastifyInstance = buildApp({ db, auth: testAuthConfig(), webRoot: false });

    try {
      const dish = await app.inject({
        method: 'POST',
        url: '/api/dishes',
        headers,
        payload: { title: 'Запечённая рыба', category: 'горячее', portions: 3, status: 'agreed' },
      });
      expect(dish.statusCode).toBe(201);
      const dishId = (dish.json() as { id: number }).id;

      const product = await app.inject({
        method: 'POST',
        url: '/api/products',
        headers,
        payload: { title: 'Лимон', qty: 2, unit: 'шт', category: 'фрукты' },
      });
      expect(product.statusCode).toBe(201);
      const productId = (product.json() as { id: number }).id;

      const link = await app.inject({
        method: 'POST',
        url: '/api/links',
        headers,
        payload: { dishId, productId },
      });
      expect(link.statusCode).toBe(201);

      const patched = await app.inject({
        method: 'PATCH',
        url: `/api/dishes/${dishId}`,
        headers,
        payload: { status: 'cooking' },
      });
      expect(patched.statusCode).toBe(200);
    } finally {
      await app.close();
      db.close();
    }

    // Новый процесс: другое соединение к тому же файлу.
    db = openDb({ path: dbPath, seed: true });
    app = buildApp({ db, auth: testAuthConfig(), webRoot: false });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/state', headers });
      expect(response.statusCode).toBe(200);
      const state = response.json() as StatePayload;

      const dish = state.dishes.find((item) => item.title === 'Запечённая рыба');
      expect(dish).toMatchObject({ status: 'cooking', portions: 3, category: 'горячее' });

      const product = state.products.find((item) => item.title === 'Лимон');
      expect(product).toMatchObject({ qty: 2, unit: 'шт' });

      expect(
        state.links.some(
          (link) => link.dishId === dish?.id && link.productId === product?.id,
        ),
      ).toBe(true);

      // Seed не добавил дублей; подписавшийся участник один, а не по копии
      // на каждый запрос/перезапуск.
      expect(state.members).toHaveLength(3);
      expect(
        state.members.filter((member) => member.tgUserId !== null),
      ).toHaveLength(1);
    } finally {
      await app.close();
      db.close();
    }
  });
});
