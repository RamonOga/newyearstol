import type { Db } from './db.js';

export const DISH_STATUSES = ['idea', 'agreed', 'cooking', 'done'] as const;
export const PRODUCT_STATUSES = ['need', 'in_cart', 'bought'] as const;

export type DishStatus = (typeof DISH_STATUSES)[number];
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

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

const DISH_COLUMNS = `id, title, category, cook_id AS cookId, status, portions, note`;
const PRODUCT_COLUMNS = `id, title, qty, unit, category, buyer_id AS buyerId, status, note`;

/** Читает состояние списков. Комментарии в этап 1 не входят. */
export function readState(db: Db): StatePayload {
  const members = db
    .prepare('SELECT id, tg_user_id AS tgUserId, name FROM members ORDER BY id')
    .all() as MemberDto[];

  const dishes = db
    .prepare(`SELECT ${DISH_COLUMNS} FROM dishes ORDER BY id`)
    .all() as DishDto[];

  const products = db
    .prepare(`SELECT ${PRODUCT_COLUMNS} FROM products ORDER BY id`)
    .all() as ProductDto[];

  const links = db
    .prepare(
      `SELECT dish_id AS dishId, product_id AS productId
       FROM dish_product ORDER BY dish_id, product_id`,
    )
    .all() as DishProductLinkDto[];

  return { members, dishes, products, links };
}

export function readDish(db: Db, id: number): DishDto | undefined {
  return db.prepare(`SELECT ${DISH_COLUMNS} FROM dishes WHERE id = ?`).get(id) as
    | DishDto
    | undefined;
}

export function readProduct(db: Db, id: number): ProductDto | undefined {
  return db.prepare(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ?`).get(id) as
    | ProductDto
    | undefined;
}
