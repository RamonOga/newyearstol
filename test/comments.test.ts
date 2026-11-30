import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CommentDto, StatePayload } from '../src/model';
import {
  buildInitData,
  initDataHeaders,
  TEST_USER_ID,
  testAuthConfig,
} from './auth-helpers';
import { createTestContext, type TestContext } from './helpers';

const OTHER_USER_ID = 2002;

let ctx: TestContext;
let app: FastifyInstance;

beforeEach(() => {
  // Два разрешённых пользователя: нужен второй, чтобы проверить «чужой
  // комментарий» — удалять чужое нельзя.
  ctx = createTestContext({
    auth: testAuthConfig({ allowedIds: new Set([TEST_USER_ID, OTHER_USER_ID]) }),
  });
  app = ctx.app;
});

afterEach(async () => {
  await ctx.close();
});

function otherHeaders(): Record<string, string> {
  return initDataHeaders(
    buildInitData({
      userId: OTHER_USER_ID,
      fields: {
        user: JSON.stringify({ id: OTHER_USER_ID, first_name: 'Борис' }),
      },
    }),
  );
}

async function state(): Promise<StatePayload> {
  return (await app.inject({ method: 'GET', url: '/api/state' })).json() as StatePayload;
}

async function createComment(
  payload: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<ReturnType<FastifyInstance['inject']>> {
  return app.inject({ method: 'POST', url: '/api/comments', payload, headers });
}

describe('POST /api/comments', () => {
  it('создаёт комментарий к блюду: 201, автор и время в ответе', async () => {
    const response = await createComment({
      targetType: 'dish',
      targetId: 1,
      text: '  Добавить горошек  ',
    });

    expect(response.statusCode).toBe(201);
    const comment = response.json() as CommentDto;
    expect(comment).toMatchObject({
      id: 1,
      targetType: 'dish',
      targetId: 1,
      memberId: 3,
      text: 'Добавить горошек',
    });
    // created_at — ISO-время с миллисекундами и Z, как в схеме.
    expect(comment.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('создаёт комментарий к продукту и оба видны в /api/state', async () => {
    const dishComment = await createComment({
      targetType: 'dish',
      targetId: 1,
      text: 'Блюдо',
    });
    const productComment = await createComment({
      targetType: 'product',
      targetId: 3,
      text: 'Продукт',
    });

    expect(dishComment.statusCode).toBe(201);
    expect(productComment.statusCode).toBe(201);

    const body = await state();
    expect(body.comments).toHaveLength(2);
    expect(body.comments.map((comment) => comment.targetType)).toEqual(['dish', 'product']);
    expect(body.comments.map((comment) => comment.targetId)).toEqual([1, 3]);
    expect(body.comments.every((comment) => comment.memberId === 3)).toBe(true);
    expect(body.comments.every((comment) => typeof comment.createdAt === 'string')).toBe(true);
  });

  it('автор берётся из подписи, а memberId в теле игнорируется', async () => {
    const response = await createComment({
      targetType: 'dish',
      targetId: 1,
      text: 'Подписаться чужим именем нельзя',
      memberId: 1,
    });

    expect(response.statusCode).toBe(201);
    expect((response.json() as CommentDto).memberId).toBe(3);

    const body = await state();
    expect(body.comments[0]?.memberId).toBe(3);
  });

  it('ровно 500 символов принимается, 501 — нет', async () => {
    const ok = await createComment({
      targetType: 'dish',
      targetId: 1,
      text: 'я'.repeat(500),
    });
    expect(ok.statusCode).toBe(201);

    const tooLong = await createComment({
      targetType: 'dish',
      targetId: 1,
      text: 'я'.repeat(501),
    });
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('400: пустой/пробельный text, неизвестный targetType, плохой targetId', async () => {
    const cases: Record<string, unknown>[] = [
      { targetType: 'dish', targetId: 1, text: '' },
      { targetType: 'dish', targetId: 1, text: '   ' },
      { targetType: 'dish', targetId: 1, text: 42 },
      { targetType: 'dish', targetId: 1 },
      { targetType: 'event', targetId: 1, text: 'куда?' },
      { targetType: 'dish', targetId: 0, text: 'ok' },
      { targetType: 'dish', targetId: 1.5, text: 'ok' },
      { targetType: 'dish', targetId: 'abc', text: 'ok' },
      { targetType: 'dish', text: 'ok' },
      {},
    ];

    for (const payload of cases) {
      const response = await createComment(payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    }
  });

  it('404: несуществующее блюдо или продукт', async () => {
    for (const payload of [
      { targetType: 'dish', targetId: 999, text: 'нет такого' },
      { targetType: 'product', targetId: 999, text: 'нет такого' },
    ]) {
      const response = await createComment(payload);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
    }
  });

  it('без подписи → 401 (маршрут закрыт как остальные)', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/comments',
      payload: { targetType: 'dish', targetId: 1, text: 'нельзя' },
      headers: { 'x-telegram-init-data': '' },
    });
    // Пустой заголовок не считается подписью; dev-режим выключен.
    expect(response.statusCode).toBe(401);
  });
});

describe('DELETE /api/comments/:id', () => {
  it('автор удаляет свой комментарий, повторное удаление → 404', async () => {
    const created = await createComment({
      targetType: 'product',
      targetId: 1,
      text: 'Удалю сам',
    });
    const id = (created.json() as CommentDto).id;

    const removed = await app.inject({ method: 'DELETE', url: `/api/comments/${id}` });
    expect(removed.statusCode).toBe(204);
    expect(removed.body).toBe('');

    expect((await state()).comments).toEqual([]);

    const again = await app.inject({ method: 'DELETE', url: `/api/comments/${id}` });
    expect(again.statusCode).toBe(404);
  });

  it('чужой и несуществующий снаружи неразличимы: оба 404 и одинаковое тело', async () => {
    const created = await createComment({
      targetType: 'dish',
      targetId: 1,
      text: 'Мой комментарий',
    });
    const id = (created.json() as CommentDto).id;

    const foreign = await app.inject({
      method: 'DELETE',
      url: `/api/comments/${id}`,
      headers: otherHeaders(),
    });
    const missing = await app.inject({
      method: 'DELETE',
      url: '/api/comments/999',
      headers: otherHeaders(),
    });

    expect(foreign.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect(foreign.body).toBe(missing.body);
    expect(foreign.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });

    // Чужой комментарий не удалён.
    expect((await state()).comments.map((comment) => comment.id)).toEqual([id]);
  });

  it('400 на нечисловой id в пути', async () => {
    const response = await app.inject({ method: 'DELETE', url: '/api/comments/abc' });
    expect(response.statusCode).toBe(400);
  });
});

describe('порядок комментариев в /api/state', () => {
  it('сортирует по created_at, а не по порядку вставки', async () => {
    const first = (await createComment({
      targetType: 'dish',
      targetId: 1,
      text: 'Первый по id',
    }).then((response) => response.json())) as CommentDto;
    const second = (await createComment({
      targetType: 'dish',
      targetId: 1,
      text: 'Второй по id',
    }).then((response) => response.json())) as CommentDto;

    // Меняем время местами: второй по id стал раньше по времени.
    ctx.db
      .prepare('UPDATE comments SET created_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', first.id);
    ctx.db
      .prepare('UPDATE comments SET created_at = ? WHERE id = ?')
      .run('2026-01-01T00:00:00.000Z', second.id);

    const body = await state();
    expect(body.comments.map((comment) => comment.id)).toEqual([second.id, first.id]);
    expect(body.comments.map((comment) => comment.text)).toEqual([
      'Второй по id',
      'Первый по id',
    ]);
  });
});

describe('каскад при удалении блюда/продукта', () => {
  it('удаление блюда убирает его комментарии в той же транзакции', async () => {
    await createComment({ targetType: 'dish', targetId: 1, text: 'к блюду' });
    await createComment({ targetType: 'dish', targetId: 2, text: 'к другому блюду' });
    await createComment({ targetType: 'product', targetId: 1, text: 'к продукту' });

    const response = await app.inject({ method: 'DELETE', url: '/api/dishes/1' });
    expect(response.statusCode).toBe(204);

    const body = await state();
    expect(body.comments.some((comment) => comment.targetType === 'dish' && comment.targetId === 1)).toBe(
      false,
    );
    expect(body.comments.some((comment) => comment.targetType === 'dish' && comment.targetId === 2)).toBe(
      true,
    );
    expect(body.comments.some((comment) => comment.targetType === 'product' && comment.targetId === 1)).toBe(
      true,
    );

    const dangling = ctx.db
      .prepare("SELECT COUNT(*) AS n FROM comments WHERE target_type = 'dish' AND target_id = 1")
      .get() as { n: number };
    expect(dangling.n).toBe(0);
  });

  it('удаление продукта убирает его комментарии', async () => {
    await createComment({ targetType: 'product', targetId: 3, text: 'к продукту' });

    const response = await app.inject({ method: 'DELETE', url: '/api/products/3' });
    expect(response.statusCode).toBe(204);

    const dangling = ctx.db
      .prepare("SELECT COUNT(*) AS n FROM comments WHERE target_type = 'product' AND target_id = 3")
      .get() as { n: number };
    expect(dangling.n).toBe(0);
    expect((await state()).comments).toEqual([]);
  });
});
