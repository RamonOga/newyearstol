import { createHmac } from 'node:crypto';
import type { AuthConfig } from '../src/auth';

/**
 * Тестовые данные авторизации.
 *
 * Подпись здесь собирается **независимо** от `src/auth.ts`: своя реализация
 * алгоритма Telegram. Если проверка в приложении и подпись в тесте разойдутся
 * одинаковой ошибкой, тест этого не заметит, поэтому helper не импортирует
 * ничего из проверяемого модуля, кроме типов.
 *
 * Токен — подставной. Реального токена бота в репозитории нет и быть не должно.
 */
export const TEST_BOT_TOKEN = '123456:TEST-TOKEN';
export const OTHER_TEST_BOT_TOKEN = '999999:OTHER-TEST-TOKEN';
export const TEST_USER_ID = 1001;
export const TEST_DEV_ID = 1002;
export const TEST_UNKNOWN_ID = 777777;

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** Все поля, которые пойдут в подпись; hash добавляется отдельно. */
export interface InitDataOptions {
  authDate?: number;
  userId?: number;
  /** Дополнительные/переопределяющие поля. */
  fields?: Record<string, string>;
  token?: string;
  /** Готовая подпись вместо вычисленной — для проверки подделки. */
  hash?: string;
}

function defaultFields(options: InitDataOptions): Record<string, string> {
  return {
    query_id: 'AAH-test-query-id',
    user: JSON.stringify({
      id: options.userId ?? TEST_USER_ID,
      first_name: 'Тест',
      username: 'test_user',
      language_code: 'ru',
    }),
    auth_date: String(options.authDate ?? nowSeconds()),
    ...options.fields,
  };
}

/** data_check_string: все поля, кроме hash, по имени, через \n. */
export function dataCheckString(fields: Record<string, string>): string {
  return Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join('\n');
}

/** HMAC-SHA256 по алгоритму Telegram — вторая, независимая реализация. */
export function signFields(fields: Record<string, string>, token = TEST_BOT_TOKEN): string {
  const secretKey = createHmac('sha256', 'WebAppData').update(token).digest();
  return createHmac('sha256', secretKey).update(dataCheckString(fields)).digest('hex');
}

/** Полная query-строка initData, как её присылает Telegram. */
export function buildInitData(options: InitDataOptions = {}): string {
  const fields = defaultFields(options);
  const hash = options.hash ?? signFields(fields, options.token ?? TEST_BOT_TOKEN);
  const query = Object.entries(fields)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return `${query}&hash=${hash}`;
}

interface QueryPair {
  key: string;
  value: string;
}

function pairs(initData: string): QueryPair[] {
  return initData.split('&').map((pair) => {
    const separator = pair.indexOf('=');
    return { key: pair.slice(0, separator), value: pair.slice(separator + 1) };
  });
}

function joinPairs(items: QueryPair[]): string {
  return items.map(({ key, value }) => `${key}=${value}`).join('&');
}

/**
 * Меняет одно поле, **не пересчитывая** hash. Так выглядит подделка: поле
 * изменили, подпись осталась от исходных данных.
 */
export function tamperField(initData: string, key: string, value: string): string {
  const items = pairs(initData);
  const target = items.find((item) => item.key === key);
  if (!target) {
    throw new Error(`в initData нет поля ${key}`);
  }
  target.value = encodeURIComponent(value);
  return joinPairs(items);
}

/** Порча ровно одного символа hash. */
export function tamperHash(initData: string): string {
  const items = pairs(initData);
  const target = items.find((item) => item.key === 'hash');
  if (!target || target.value.length === 0) {
    throw new Error('в initData нет hash');
  }
  const first = target.value[0] === '0' ? '1' : '0';
  target.value = first + target.value.slice(1);
  return joinPairs(items);
}

export function testAuthConfig(overrides: Partial<AuthConfig> = {}): AuthConfig {
  return {
    botToken: TEST_BOT_TOKEN,
    allowedIds: new Set([TEST_USER_ID]),
    devAuth: false,
    now: nowSeconds,
    ...overrides,
  };
}

/** Заголовки валидного запроса. Каждый вызов — свежий auth_date. */
export function initDataHeaders(initData = buildInitData()): Record<string, string> {
  return { 'x-telegram-init-data': initData };
}

export function devHeaders(id: number | string = TEST_DEV_ID): Record<string, string> {
  return { 'x-stol-dev-id': String(id) };
}
