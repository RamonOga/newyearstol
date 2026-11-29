import {
  DISH_STATUSES,
  PRODUCT_STATUSES,
  type DishStatus,
  type ProductStatus,
} from './types';

export const DISH_STATUS_LABELS: Record<DishStatus, string> = {
  idea: 'Идея',
  agreed: 'Согласовано',
  cooking: 'Готовится',
  done: 'Готово',
};

export const PRODUCT_STATUS_LABELS: Record<ProductStatus, string> = {
  need: 'Нужно купить',
  in_cart: 'В корзине',
  bought: 'Куплено',
};

export function dishStatusLabel(status: DishStatus): string {
  return DISH_STATUS_LABELS[status];
}

export function productStatusLabel(status: ProductStatus): string {
  return PRODUCT_STATUS_LABELS[status];
}

export function nextDishStatus(status: DishStatus): DishStatus {
  const index = DISH_STATUSES.indexOf(status);
  return DISH_STATUSES[(index + 1) % DISH_STATUSES.length] ?? 'idea';
}

export function nextProductStatus(status: ProductStatus): ProductStatus {
  const index = PRODUCT_STATUSES.indexOf(status);
  return PRODUCT_STATUSES[(index + 1) % PRODUCT_STATUSES.length] ?? 'need';
}

export function dishStatusHint(status: DishStatus): string {
  return `Следующий статус: ${DISH_STATUS_LABELS[nextDishStatus(status)]}`;
}

export function productStatusHint(status: ProductStatus): string {
  return `Следующий статус: ${PRODUCT_STATUS_LABELS[nextProductStatus(status)]}`;
}

export interface CategoryGroup<T> {
  category: string;
  items: T[];
}

/** Группировка по категории с сохранением порядка появления; пустая — «Без категории». */
export function groupByCategory<T extends { category: string }>(items: T[]): CategoryGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = item.category.trim() === '' ? 'Без категории' : item.category.trim();
    const list = groups.get(key);
    if (list) {
      list.push(item);
    } else {
      groups.set(key, [item]);
    }
  }
  return [...groups.entries()].map(([category, groupItems]) => ({
    category,
    items: groupItems,
  }));
}

export function plural(count: number, one: string, few: string, many: string): string {
  const mod10 = Math.abs(count) % 10;
  const mod100 = Math.abs(count) % 100;
  if (mod10 === 1 && mod100 !== 11) {
    return one;
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return few;
  }
  return many;
}
