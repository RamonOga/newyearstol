import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AuthConfig } from '../src/auth';
import { buildApp } from '../src/app';
import { openDb, type Db } from '../src/db';
import { buildInitData, testAuthConfig } from './auth-helpers';

export interface TestContext {
  tempDir: string;
  db: Db;
  app: FastifyInstance;
  close: () => Promise<void>;
}

export interface TestContextOptions {
  seed?: boolean;
  auth?: AuthConfig;
}

/**
 * Приложение с настоящей авторизацией, но без автоматических заголовков.
 * Нужно тестам самой авторизации: они сами решают, что прислать.
 */
export function createAuthTestContext(
  auth: AuthConfig,
  options: { seed?: boolean; webRoot?: string | false } = {},
): TestContext {
  const tempDir = mkdtempSync(join(tmpdir(), 'stol-api-'));
  const db = openDb({ path: join(tempDir, 'stol.db'), seed: options.seed ?? true });
  const app = buildApp({ db, auth, webRoot: options.webRoot ?? false });

  return {
    tempDir,
    db,
    app,
    close: async () => {
      await app.close();
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

type AnyInject = (options: any, callback?: any) => any;

/**
 * Подставляет валидную подпись тестового пользователя во все `inject`:
 * CRUD-тестам авторизация не мешает, но и не отключается — приложение
 * проверяется таким, каким пойдёт на хост. Сама авторизация проверяется в
 * `auth.test.ts` через `createAuthTestContext` без этого обёртывания.
 */
function withDefaultInitData(app: FastifyInstance, initData: string): void {
  const inject = app.inject.bind(app) as AnyInject;
  const patched: AnyInject = (options, callback) => {
    const normalized = typeof options === 'string' ? { url: options } : options;
    const merged = {
      ...normalized,
      headers: { 'x-telegram-init-data': initData, ...(normalized.headers ?? {}) },
    };
    return callback ? inject(merged, callback) : inject(merged);
  };
  (app as unknown as { inject: AnyInject }).inject = patched;
}

/** Отдельная БД и приложение на тест; статика выключена, чтобы не зависеть от сборки SPA. */
export function createTestContext(options: TestContextOptions = {}): TestContext {
  const context = createAuthTestContext(options.auth ?? testAuthConfig(), options);
  withDefaultInitData(context.app, buildInitData());
  return context;
}
