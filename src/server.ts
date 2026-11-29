import { buildApp } from './app.js';
import { readAuthConfig } from './auth.js';
import { openDb } from './db.js';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 9001;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * Только loopback: приложение стоит за edge-прокси и наружу само не смотрит.
 * 0.0.0.0 и внешний IP — ошибка конфигурации, а не «на всякий случай».
 */
function readHost(raw: string | undefined): string {
  const host = raw?.trim() || DEFAULT_HOST;
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `STOL_HOST="${host}": разрешён только loopback (${[...LOOPBACK_HOSTS].join(', ')})`,
    );
  }
  return host;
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

async function main(): Promise<void> {
  const host = readHost(process.env.STOL_HOST);
  const port = readPort(process.env.STOL_PORT);
  const auth = readAuthConfig();
  const db = openDb();
  const app = buildApp({ db, auth, logger: true });

  // Fail-closed, но заметно: стартуем всегда, однако без токена/allowlist
  // все /api/* отвечают 401. Значения не логируются — только факт наличия.
  if (auth.botToken === null) {
    app.log.warn('STOL_BOT_TOKEN не задан: /api/* будут отвечать 401');
  }
  if (auth.allowedIds.size === 0) {
    app.log.warn('STOL_ALLOWED_IDS пуст: ни один Telegram ID не допущен');
  }
  app.log.info({ devAuth: auth.devAuth }, 'авторизация сконфигурирована');

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) {
      return;
    }
    stopping = true;
    app.log.info({ signal }, 'останавливаюсь');
    try {
      await app.close();
    } finally {
      db.close();
    }
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ host, port });
    app.log.info({ host, port }, 'stol запущен');
  } catch (error) {
    db.close();
    throw error;
  }
}

await main().catch((error: unknown) => {
  console.error('Не удалось запустить stol:', error instanceof Error ? error.message : error);
  process.exit(1);
});
