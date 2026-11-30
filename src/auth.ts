import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Авторизация Telegram Mini App (этап 2b, PLAN.md).
 *
 * Проверка `initData` по алгоритму Telegram:
 *   secret_key     = HMAC_SHA256(key="WebAppData", message=bot_token)
 *   data_check_str = все поля, кроме hash, отсортированные по имени,
 *                    склеенные "\n" в виде key=value
 *   hash           = HMAC_SHA256(key=secret_key, message=data_check_str)
 *
 * Затем: `auth_date` не старше суток и `user.id` в allowlist. Любой отказ —
 * один и тот же ответ 401 с UNAUTHORIZED_MESSAGE; различия (плохая подпись,
 * чужой ID, отсутствие заголовка) уходят только в серверный лог.
 *
 * Fail-closed: пустой токен или пустой allowlist не пускают никого.
 */

/** Заголовок с initData. Именно заголовок, а не query: query оседает в логах. */
export const INIT_DATA_HEADER = 'x-telegram-init-data';

/** Dev-заголовок вместо подписи. Работает только при STOL_DEV_AUTH=1. */
export const DEV_ID_HEADER = 'x-stol-dev-id';

/** `auth_date` старше суток — отказ. */
export const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;

/** Единственный текст 401: снаружи причины не различаются. */
export const UNAUTHORIZED_MESSAGE = 'Нет доступа';

export type AuthSource = 'telegram' | 'dev';

export type AuthFailureReason =
  | 'no-credentials'
  | 'no-bot-token'
  | 'malformed-init-data'
  | 'bad-hash'
  | 'stale-auth-date'
  | 'not-allowed'
  | 'dev-disabled'
  | 'bad-dev-id';

export type AuthResult =
  | { ok: true; userId: number; name: string; source: AuthSource }
  | { ok: false; reason: AuthFailureReason };

export interface AuthConfig {
  /** Токен бота. `null` — не настроен, проверять подпись нечем: только 401. */
  botToken: string | null;
  /** Разрешённые Telegram ID. Пустое множество — никого не пускать. */
  allowedIds: ReadonlySet<number>;
  /** Dev-режим: разрешить X-Stol-Dev-Id. По умолчанию выключен. */
  devAuth: boolean;
  /** Unix-время в секундах. Одна точка, чтобы тест подставил часы. */
  now: () => number;
}

export interface ReadAuthConfigOptions {
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

const HEX_SHA256 = /^[0-9a-f]{64}$/i;

/**
 * `1, 2 ,3` → {1,2,3}. Пустая строка и мусор не расширяют доступ: пустой
 * список остаётся пустым, а нечисловые элементы просто игнорируются.
 */
export function parseAllowedIds(raw: string | undefined): Set<number> {
  const ids = new Set<number>();
  if (raw === undefined) {
    return ids;
  }
  for (const chunk of raw.split(',')) {
    const value = Number(chunk.trim());
    if (chunk.trim() !== '' && Number.isSafeInteger(value) && value > 0) {
      ids.add(value);
    }
  }
  return ids;
}

/**
 * Конфигурация из окружения. Ничего не бросает: если токена или allowlist
 * нет, приложение всё равно стартует, а `/api/*` отвечает 401.
 */
export function readAuthConfig(options: ReadAuthConfigOptions = {}): AuthConfig {
  const env = options.env ?? process.env;
  const token = (env.STOL_BOT_TOKEN ?? '').trim();

  return {
    botToken: token === '' ? null : token,
    allowedIds: parseAllowedIds(env.STOL_ALLOWED_IDS),
    devAuth: (env.STOL_DEV_AUTH ?? '').trim() === '1',
    now: options.now ?? (() => Math.floor(Date.now() / 1000)),
  };
}

/** HMAC_SHA256(key="WebAppData", message=bot_token). */
export function telegramSecretKey(botToken: string): Buffer {
  return createHmac('sha256', 'WebAppData').update(botToken).digest();
}

/**
 * Сравнение хэшей constant-time. Длину 64 hex проверяем регуляркой до
 * `timingSafeEqual`: длина — не секрет (присылает сам клиент), а
 * `timingSafeEqual` требует буферы одинакового размера.
 */
function hashEquals(provided: string, expected: string): boolean {
  if (!HEX_SHA256.test(provided)) {
    return false;
  }
  const left = Buffer.from(provided.toLowerCase(), 'hex');
  const right = Buffer.from(expected, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Разбор query-строки initData. `null` — мусор: пустые имена полей, пары без
 * `=`, дубли ключей (неоднозначность = возможность подмены поля).
 */
function parseInitData(raw: string): Map<string, string> | null {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return null;
  }

  const fields = new Map<string, string>();
  for (const pair of trimmed.split('&')) {
    if (pair === '') {
      continue;
    }
    const separator = pair.indexOf('=');
    if (separator <= 0) {
      return null;
    }
    const key = pair.slice(0, separator);
    let value: string;
    try {
      value = decodeURIComponent(pair.slice(separator + 1).replace(/\+/g, ' '));
    } catch {
      return null;
    }
    if (fields.has(key)) {
      return null;
    }
    fields.set(key, value);
  }
  return fields;
}

function dataCheckString(fields: Map<string, string>): string {
  return [...fields.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

interface TelegramUser {
  id: number;
  name: string;
}

/**
 * `user` из initData — JSON с числовым `id` и именем. Имя для `members` —
 * `first_name` + `last_name`, обрезанные и сжатые до одного пробела; если
 * Telegram имени не дал, остаётся непустой запасной вариант.
 */
function readUser(raw: string | undefined): TelegramUser | null {
  if (raw === undefined || raw === '') {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const id = record.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    return null;
  }

  const parts: string[] = [];
  for (const key of ['first_name', 'last_name']) {
    const value = record[key];
    if (typeof value === 'string') {
      parts.push(value);
    }
  }
  const name = parts.join(' ').replace(/\s+/g, ' ').trim();
  return { id, name: name === '' ? `Пользователь ${id}` : name };
}

/**
 * Проверяет подпись initData. Порядок: подпись → auth_date → allowlist.
 * Неподписанным полям не верим: даже `auth_date` читаем только после проверки.
 */
export function verifyInitData(initData: string, config: AuthConfig): AuthResult {
  if (config.botToken === null) {
    return { ok: false, reason: 'no-bot-token' };
  }

  const fields = parseInitData(initData);
  if (fields === null) {
    return { ok: false, reason: 'malformed-init-data' };
  }

  const providedHash = fields.get('hash');
  if (providedHash === undefined) {
    return { ok: false, reason: 'malformed-init-data' };
  }

  const expectedHash = createHmac('sha256', telegramSecretKey(config.botToken))
    .update(dataCheckString(fields))
    .digest('hex');

  if (!hashEquals(providedHash, expectedHash)) {
    return { ok: false, reason: 'bad-hash' };
  }

  const authDateRaw = fields.get('auth_date');
  const authDate = authDateRaw === undefined ? Number.NaN : Number(authDateRaw);
  if (!Number.isSafeInteger(authDate) || authDate <= 0) {
    return { ok: false, reason: 'malformed-init-data' };
  }

  if (config.now() - authDate > INIT_DATA_MAX_AGE_SECONDS) {
    return { ok: false, reason: 'stale-auth-date' };
  }

  const user = readUser(fields.get('user'));
  if (user === null) {
    return { ok: false, reason: 'malformed-init-data' };
  }

  if (!config.allowedIds.has(user.id)) {
    return { ok: false, reason: 'not-allowed' };
  }

  return { ok: true, userId: user.id, name: user.name, source: 'telegram' };
}

function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (typeof value === 'string') {
    return value.trim();
  }
  if (Array.isArray(value)) {
    return (value[0] ?? '').trim();
  }
  return '';
}

/**
 * Аутентификация запроса. `initData` приоритетнее dev-заголовка: если клиент
 * прислал настоящую подпись, dev-обход не подмешивается.
 *
 * Dev-заголовок заменяет только проверку подписи; allowlist действует и для
 * него — иначе STOL_DEV_AUTH превращался бы в «пускать всех».
 */
export function authenticate(
  headers: Record<string, string | string[] | undefined>,
  config: AuthConfig,
): AuthResult {
  const initData = headerValue(headers, INIT_DATA_HEADER);
  if (initData !== '') {
    return verifyInitData(initData, config);
  }

  const devRaw = headerValue(headers, DEV_ID_HEADER);
  if (!config.devAuth) {
    return { ok: false, reason: devRaw === '' ? 'no-credentials' : 'dev-disabled' };
  }
  if (devRaw === '') {
    return { ok: false, reason: 'no-credentials' };
  }

  const devId = Number(devRaw);
  if (!/^\d+$/.test(devRaw) || !Number.isSafeInteger(devId) || devId <= 0) {
    return { ok: false, reason: 'bad-dev-id' };
  }
  if (!config.allowedIds.has(devId)) {
    return { ok: false, reason: 'not-allowed' };
  }
  // Dev-режим подписи не имеет, имени из Telegram тоже: запасное имя, чтобы
  // участник и его комментарии были видимы в локальном браузере.
  return { ok: true, userId: devId, name: `Пользователь ${devId}`, source: 'dev' };
}
