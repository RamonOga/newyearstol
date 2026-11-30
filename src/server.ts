import { buildApp } from './app.js';
import { readAuthConfig } from './auth.js';
import { resolveListenConfig } from './config.js';
import { openDb } from './db.js';

async function main(): Promise<void> {
  const { host, port, trustProxy } = resolveListenConfig();
  const auth = readAuthConfig();
  const db = openDb();
  const app = buildApp({ db, auth, logger: true, trustProxy });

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
    app.log.info({ host, port, trustProxy }, 'stol запущен');
  } catch (error) {
    db.close();
    throw error;
  }
}

await main().catch((error: unknown) => {
  console.error('Не удалось запустить stol:', error instanceof Error ? error.message : error);
  process.exit(1);
});
