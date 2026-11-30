import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../db.js';
import { DISH_STATUSES, readDish, type DishStatus } from '../model.js';
import {
  ApiError,
  isPlainObject,
  parseNullableId,
  parsePortions,
  parsePositiveId,
  parseStatus,
  requireTitle,
  textField,
  notFound,
} from '../validation.js';

export interface DishRoutesOptions {
  db: Db;
}

interface DishValues {
  title: string;
  category: string;
  cookId: number | null;
  status: DishStatus;
  portions: number;
  note: string;
}

function assertMember(db: Db, cookId: number | null, field: string): void {
  if (cookId === null) {
    return;
  }
  const found = db.prepare('SELECT 1 AS ok FROM members WHERE id = ?').get(cookId);
  if (!found) {
    throw new ApiError(400, 'VALIDATION_ERROR', `${field}=${cookId}: участник не найден`);
  }
}

function parseCreate(body: unknown): DishValues {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Тело запроса: ожидается JSON-объект');
  }
  return {
    title: requireTitle(body.title),
    category: body.category === undefined ? '' : textField(body.category, 'category'),
    cookId: body.cookId === undefined ? null : parseNullableId(body.cookId, 'cookId'),
    status:
      body.status === undefined ? 'idea' : parseStatus(body.status, DISH_STATUSES, 'status'),
    portions: body.portions === undefined ? 1 : parsePortions(body.portions),
    note: body.note === undefined ? '' : textField(body.note, 'note', false),
  };
}

function parsePatch(body: unknown): Partial<DishValues> {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Тело запроса: ожидается JSON-объект');
  }

  const patch: Partial<DishValues> = {};
  if ('title' in body) {
    patch.title = requireTitle(body.title);
  }
  if ('category' in body) {
    patch.category = textField(body.category, 'category');
  }
  if ('cookId' in body) {
    patch.cookId = parseNullableId(body.cookId, 'cookId');
  }
  if ('status' in body) {
    patch.status = parseStatus(body.status, DISH_STATUSES, 'status');
  }
  if ('portions' in body) {
    patch.portions = parsePortions(body.portions);
  }
  if ('note' in body) {
    patch.note = textField(body.note, 'note', false);
  }

  if (Object.keys(patch).length === 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Нечего обновлять: известных полей нет');
  }
  return patch;
}

const COLUMNS: Record<keyof DishValues, string> = {
  title: 'title',
  category: 'category',
  cookId: 'cook_id',
  status: 'status',
  portions: 'portions',
  note: 'note',
};

export const dishRoutes: FastifyPluginAsync<DishRoutesOptions> = async (app, opts) => {
  const { db } = opts;

  app.post('/api/dishes', async (request, reply) => {
    const values = parseCreate(request.body);
    assertMember(db, values.cookId, 'cookId');

    const info = db
      .prepare(
        `INSERT INTO dishes (title, category, cook_id, status, portions, note)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        values.title,
        values.category,
        values.cookId,
        values.status,
        values.portions,
        values.note,
      );

    const dish = readDish(db, Number(info.lastInsertRowid));
    return reply.code(201).send(dish);
  });

  app.patch<{ Params: { id: string } }>('/api/dishes/:id', async (request, reply) => {
    const id = parsePositiveId(request.params.id, 'id');
    if (!readDish(db, id)) {
      throw notFound(`Блюдо id=${id} не найдено`);
    }

    const patch = parsePatch(request.body);
    if (patch.cookId !== undefined) {
      assertMember(db, patch.cookId, 'cookId');
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    for (const key of Object.keys(patch) as (keyof DishValues)[]) {
      sets.push(`${COLUMNS[key]} = ?`);
      params.push(patch[key]);
    }

    db.prepare(`UPDATE dishes SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
    return reply.send(readDish(db, id));
  });

  app.delete<{ Params: { id: string } }>('/api/dishes/:id', async (request, reply) => {
    const id = parsePositiveId(request.params.id, 'id');

    // Каскад на уровне запроса: явно чистим связи и комментарии, не надеясь
    // только на ON DELETE CASCADE. Для comments внешнего ключа нет (цель
    // полиморфная — блюдо или продукт), поэтому висячие строки убрал бы никто.
    const removed = db.transaction(() => {
      db.prepare('DELETE FROM dish_product WHERE dish_id = ?').run(id);
      db.prepare("DELETE FROM comments WHERE target_type = 'dish' AND target_id = ?").run(id);
      return db.prepare('DELETE FROM dishes WHERE id = ?').run(id).changes;
    })();

    if (removed === 0) {
      throw notFound(`Блюдо id=${id} не найдено`);
    }
    return reply.code(204).send();
  });
};
