import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../db.js';

export type DishStatus = 'idea' | 'agreed' | 'cooking' | 'done';
export type ProductStatus = 'need' | 'in_cart' | 'bought';

export interface MemberDto {
  id: number;
  tgUserId: number | null;
  name: string;
}

export interface DishDto {
  id: number;
  title: string;
  category: string;
  cookId: number | null;
  status: DishStatus;
  portions: number;
  note: string;
}

export interface ProductDto {
  id: number;
  title: string;
  qty: number;
  unit: string;
  category: string;
  buyerId: number | null;
  status: ProductStatus;
  note: string;
}

export interface DishProductLinkDto {
  dishId: number;
  productId: number;
}

export interface StatePayload {
  members: MemberDto[];
  dishes: DishDto[];
  products: ProductDto[];
  links: DishProductLinkDto[];
}

/** Читает состояние списков. Комментарии в этап 0 не входят. */
export function readState(db: Db): StatePayload {
  const members = db
    .prepare('SELECT id, tg_user_id AS tgUserId, name FROM members ORDER BY id')
    .all() as MemberDto[];

  const dishes = db
    .prepare(
      `SELECT id, title, category, cook_id AS cookId, status, portions, note
       FROM dishes ORDER BY id`,
    )
    .all() as DishDto[];

  const products = db
    .prepare(
      `SELECT id, title, qty, unit, category, buyer_id AS buyerId, status, note
       FROM products ORDER BY id`,
    )
    .all() as ProductDto[];

  const links = db
    .prepare(
      `SELECT dish_id AS dishId, product_id AS productId
       FROM dish_product ORDER BY dish_id, product_id`,
    )
    .all() as DishProductLinkDto[];

  return { members, dishes, products, links };
}

export interface StateRoutesOptions {
  db: Db;
}

export const stateRoutes: FastifyPluginAsync<StateRoutesOptions> = async (app, opts) => {
  app.get('/api/state', async (_request, reply) => {
    // Реалтайма нет: клиент опрашивает endpoint, кэш только мешает.
    reply.header('cache-control', 'no-store');
    return readState(opts.db);
  });
};
