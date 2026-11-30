import { authHeaders } from './auth';
import type {
  Comment,
  CommentTargetType,
  Dish,
  DishInput,
  Link,
  Product,
  ProductInput,
  StatePayload,
} from './types';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  // Авторизация уходит заголовком: initData из Telegram (или dev-ID локально).
  // Query не используем — она оседает в логах прокси и в истории.
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...authHeaders(),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };

  // Content-Type только при наличии тела: Fastify отвергает пустое тело
  // с application/json (важно для DELETE без body).
  if (init.body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  const response = await fetch(url, { ...init, headers });

  const text = await response.text();
  let body: unknown = null;
  if (text !== '') {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const message =
      isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string'
        ? body.error.message
        : `Ошибка ${response.status}`;
    throw new ApiError(message, response.status);
  }

  return body as T;
}

const json = (method: string, payload?: unknown): RequestInit => ({
  method,
  body: payload === undefined ? undefined : JSON.stringify(payload),
});

export const api = {
  state: (): Promise<StatePayload> => request<StatePayload>('/api/state'),

  createDish: (input: DishInput): Promise<Dish> =>
    request<Dish>('/api/dishes', json('POST', input)),
  updateDish: (id: number, input: Partial<DishInput>): Promise<Dish> =>
    request<Dish>(`/api/dishes/${id}`, json('PATCH', input)),
  deleteDish: (id: number): Promise<void> =>
    request<void>(`/api/dishes/${id}`, json('DELETE')),

  createProduct: (input: ProductInput): Promise<Product> =>
    request<Product>('/api/products', json('POST', input)),
  updateProduct: (id: number, input: Partial<ProductInput>): Promise<Product> =>
    request<Product>(`/api/products/${id}`, json('PATCH', input)),
  deleteProduct: (id: number): Promise<void> =>
    request<void>(`/api/products/${id}`, json('DELETE')),

  createLink: (dishId: number, productId: number): Promise<Link> =>
    request<Link>('/api/links', json('POST', { dishId, productId })),
  deleteLink: (dishId: number, productId: number): Promise<void> =>
    request<void>('/api/links', json('DELETE', { dishId, productId })),

  // Автор комментария на сервере берётся из подписи, поэтому memberId в теле
  // не отправляем.
  createComment: (
    targetType: CommentTargetType,
    targetId: number,
    text: string,
  ): Promise<Comment> =>
    request<Comment>('/api/comments', json('POST', { targetType, targetId, text })),
  deleteComment: (id: number): Promise<void> =>
    request<void>(`/api/comments/${id}`, json('DELETE')),
};
