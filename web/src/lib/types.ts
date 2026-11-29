export const DISH_STATUSES = ['idea', 'agreed', 'cooking', 'done'] as const;
export const PRODUCT_STATUSES = ['need', 'in_cart', 'bought'] as const;

export type DishStatus = (typeof DISH_STATUSES)[number];
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export interface Member {
  id: number;
  tgUserId: number | null;
  name: string;
}

export interface Dish {
  id: number;
  title: string;
  category: string;
  cookId: number | null;
  status: DishStatus;
  portions: number;
  note: string;
}

export interface Product {
  id: number;
  title: string;
  qty: number;
  unit: string;
  category: string;
  buyerId: number | null;
  status: ProductStatus;
  note: string;
}

export interface Link {
  dishId: number;
  productId: number;
}

export interface StatePayload {
  members: Member[];
  dishes: Dish[];
  products: Product[];
  links: Link[];
}

export interface DishInput {
  title: string;
  category: string;
  cookId: number | null;
  status: DishStatus;
  portions: number;
  note: string;
}

export interface ProductInput {
  title: string;
  qty: number;
  unit: string;
  category: string;
  buyerId: number | null;
  status: ProductStatus;
  note: string;
}
