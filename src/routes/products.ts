import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../db.js';
import { PRODUCT_STATUSES, readProduct, type ProductStatus } from '../model.js';
import {
  ApiError,
  isPlainObject,
  notFound,
  parseNullableId,
  parsePositiveId,
  parseQty,
  parseStatus,
  requireTitle,
  textField,
} from '../validation.js';

export interface ProductRoutesOptions {
  db: Db;
}

interface ProductValues {
  title: string;
  qty: number;
  unit: string;
  category: string;
  buyerId: number | null;
  status: ProductStatus;
  note: string;
}

function assertMember(db: Db, buyerId: number | null, field: string): void {
  if (buyerId === null) {
    return;
  }
  const found = db.prepare('SELECT 1 AS ok FROM members WHERE id = ?').get(buyerId);
  if (!found) {
    throw new ApiError(400, 'VALIDATION_ERROR', `${field}=${buyerId}: участник не найден`);
  }
}

function parseCreate(body: unknown): ProductValues {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Тело запроса: ожидается JSON-объект');
  }
  return {
    title: requireTitle(body.title),
    qty: body.qty === undefined ? 1 : parseQty(body.qty),
    unit: body.unit === undefined ? 'шт' : textField(body.unit, 'unit'),
    category: body.category === undefined ? '' : textField(body.category, 'category'),
    buyerId: body.buyerId === undefined ? null : parseNullableId(body.buyerId, 'buyerId'),
    status:
      body.status === undefined ? 'need' : parseStatus(body.status, PRODUCT_STATUSES, 'status'),
    note: body.note === undefined ? '' : textField(body.note, 'note', false),
  };
}

function parsePatch(body: unknown): Partial<ProductValues> {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Тело запроса: ожидается JSON-объект');
  }

  const patch: Partial<ProductValues> = {};
  if ('title' in body) {
    patch.title = requireTitle(body.title);
  }
  if ('qty' in body) {
    patch.qty = parseQty(body.qty);
  }
  if ('unit' in body) {
    patch.unit = textField(body.unit, 'unit');
  }
  if ('category' in body) {
    patch.category = textField(body.category, 'category');
  }
  if ('buyerId' in body) {
    patch.buyerId = parseNullableId(body.buyerId, 'buyerId');
  }
  if ('status' in body) {
    patch.status = parseStatus(body.status, PRODUCT_STATUSES, 'status');
  }
  if ('note' in body) {
    patch.note = textField(body.note, 'note', false);
  }

  if (Object.keys(patch).length === 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Нечего обновлять: известных полей нет');
  }
  return patch;
}

const COLUMNS: Record<keyof ProductValues, string> = {
  title: 'title',
  qty: 'qty',
  unit: 'unit',
  category: 'category',
  buyerId: 'buyer_id',
  status: 'status',
  note: 'note',
};

export const productRoutes: FastifyPluginAsync<ProductRoutesOptions> = async (app, opts) => {
  const { db } = opts;

  app.post('/api/products', async (request, reply) => {
    const values = parseCreate(request.body);
    assertMember(db, values.buyerId, 'buyerId');

    const info = db
      .prepare(
        `INSERT INTO products (title, qty, unit, category, buyer_id, status, note)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        values.title,
        values.qty,
        values.unit,
        values.category,
        values.buyerId,
        values.status,
        values.note,
      );

    const product = readProduct(db, Number(info.lastInsertRowid));
    return reply.code(201).send(product);
  });

  app.patch<{ Params: { id: string } }>('/api/products/:id', async (request, reply) => {
    const id = parsePositiveId(request.params.id, 'id');
    if (!readProduct(db, id)) {
      throw notFound(`Продукт id=${id} не найден`);
    }

    const patch = parsePatch(request.body);
    if (patch.buyerId !== undefined) {
      assertMember(db, patch.buyerId, 'buyerId');
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    for (const key of Object.keys(patch) as (keyof ProductValues)[]) {
      sets.push(`${COLUMNS[key]} = ?`);
      params.push(patch[key]);
    }

    db.prepare(`UPDATE products SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
    return reply.send(readProduct(db, id));
  });

  app.delete<{ Params: { id: string } }>('/api/products/:id', async (request, reply) => {
    const id = parsePositiveId(request.params.id, 'id');

    // Комментарии к продукту живут полиморфно (target_type = 'product'),
    // внешнего ключа нет — удаляем их в той же транзакции, что и строку.
    const removed = db.transaction(() => {
      db.prepare('DELETE FROM dish_product WHERE product_id = ?').run(id);
      db.prepare("DELETE FROM comments WHERE target_type = 'product' AND target_id = ?").run(id);
      return db.prepare('DELETE FROM products WHERE id = ?').run(id).changes;
    })();

    if (removed === 0) {
      throw notFound(`Продукт id=${id} не найден`);
    }
    return reply.code(204).send();
  });
};
