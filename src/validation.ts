/**
 * Ручная валидация вместо JSON Schema: сообщения по-русски и единый формат
 * ошибки. Все проверки бросают ApiError, его ловит setErrorHandler в app.ts.
 */
export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(field: string, expected: string): ApiError {
  return new ApiError(400, 'VALIDATION_ERROR', `${field}: ${expected}`);
}

/** title обязателен и не может быть пустым/пробельным. Возвращает trimmed. */
export function requireTitle(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw invalid('title', 'ожидается непустая строка');
  }
  return value.trim();
}

/** Строковое поле; value приводится к строке как есть (trim — по желанию). */
export function textField(value: unknown, field: string, trim = true): string {
  if (typeof value !== 'string') {
    throw invalid(field, 'ожидается строка');
  }
  return trim ? value.trim() : value;
}

export function parseStatus<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw invalid(field, `допустимые значения: ${allowed.join(' | ')}`);
  }
  return value as T;
}

/** portions — целое ≥ 1: полпорции в списке не нужны. */
export function parsePortions(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw invalid('portions', 'ожидается целое число ≥ 1');
  }
  return value;
}

/** qty — конечное число ≥ 0 (по требованию этапа 1). */
export function parseQty(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw invalid('qty', 'ожидается число ≥ 0');
  }
  return value;
}

/**
 * id из JSON: целое ≥ 1. null допустим отдельно (снять привязку), undefined —
 * «поле не передано». Для query/route принимаем и числовую строку.
 */
export function parsePositiveId(value: unknown, field: string): number {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed < 1) {
    throw invalid(field, 'ожидается целое число ≥ 1');
  }
  return parsed;
}

export function parseNullableId(value: unknown, field: string): number | null {
  if (value === null) {
    return null;
  }
  return parsePositiveId(value, field);
}

export function notFound(message: string): ApiError {
  return new ApiError(404, 'NOT_FOUND', message);
}
