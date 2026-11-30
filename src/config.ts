/**
 * Конфигурация listen: где и как слушать (этап 2c, деплой).
 *
 * Два режима:
 *
 * * **Локальный** (по умолчанию) — только loopback. Приложение стоит за edge
 *   на том же хосте; `0.0.0.0` и внешний IP — ошибка конфигурации.
 * * **Контейнерный** — `STOL_BIND_ANY=1` **и** `STOL_TRUST_PROXY=1`: внутри
 *   контейнера сервер слушает `0.0.0.0`, иначе проброшенный порт до него не
 *   доходит. Наружу порт публикуется только как `127.0.0.1:9001` (docker
 *   compose), поэтому edge всё равно остаётся единственным внешним входом.
 *
 * Пара обязательна: режим `0.0.0.0` включается двумя независимыми
 * переменными, чтобы его нельзя было получить одной опечаткой в окружении.
 * `STOL_TRUST_PROXY` заодно включает доверие `X-Forwarded-For` от edge —
 * без него в логах отказов был бы IP docker-proxy, а не клиента.
 *
 * Проверить, что публикация порта осталась loopback, приложение не может:
 * это ответственность compose-файла (`ports: ["127.0.0.1:9001:9001"]`).
 * Поэтому контейнерный режим — явный и документированный, а не «на всякий
 * случай».
 */

/** По умолчанию — только loopback. */
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 9001;

/** Слушать `0.0.0.0` можно только вместе с `STOL_TRUST_PROXY=1` и только в контейнере. */
export const ANY_HOST = '0.0.0.0';

/** Адреса, которые считаются loopback в локальном режиме. */
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '::1']);

export interface ListenConfig {
  /** Адрес, который передаётся в `app.listen()`. */
  host: string;
  port: number;
  /** Доверять ли `X-Forwarded-For` (Fastify `trustProxy`). */
  trustProxy: boolean;
}

/** Ровно `1` включает флаг; `true`, `yes`, пустая строка — выключено. */
function isEnabled(raw: string | undefined): boolean {
  return (raw ?? '').trim() === '1';
}

function readPort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') {
    return DEFAULT_PORT;
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`STOL_PORT="${raw}": ожидается целое число от 1 до 65535`);
  }
  return port;
}

/**
 * Собирает конфигурацию listen из окружения. Бросает при опасной или
 * противоречивой комбинации — процесс не должен стартовать «наполовину».
 */
export function resolveListenConfig(env: NodeJS.ProcessEnv = process.env): ListenConfig {
  const bindAny = isEnabled(env.STOL_BIND_ANY);
  const trustProxy = isEnabled(env.STOL_TRUST_PROXY);
  const rawHost = (env.STOL_HOST ?? '').trim();
  const port = readPort(env.STOL_PORT);

  if (!bindAny) {
    const host = rawHost === '' ? DEFAULT_HOST : rawHost;
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new Error(
        `STOL_HOST="${host}": разрешён только loopback (${[...LOOPBACK_HOSTS].join(', ')}). ` +
          'В контейнере, где порт публикуется только на 127.0.0.1, задайте STOL_BIND_ANY=1 и STOL_TRUST_PROXY=1',
      );
    }
    return { host, port, trustProxy };
  }

  if (!trustProxy) {
    throw new Error(
      'STOL_BIND_ANY=1 разрешён только вместе со STOL_TRUST_PROXY=1: ' +
        'приложение, слушающее 0.0.0.0, обязано стоять за доверенным прокси',
    );
  }

  if (rawHost !== '' && rawHost !== ANY_HOST) {
    throw new Error(
      `STOL_HOST="${rawHost}" противоречит STOL_BIND_ANY=1: в контейнерном режиме адрес всегда ${ANY_HOST}`,
    );
  }

  return { host: ANY_HOST, port, trustProxy: true };
}
