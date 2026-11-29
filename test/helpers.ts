import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { openDb, type Db } from '../src/db';

export interface TestContext {
  tempDir: string;
  db: Db;
  app: FastifyInstance;
  close: () => Promise<void>;
}

/** Отдельная БД и приложение на тест; статика выключена, чтобы не зависеть от сборки SPA. */
export function createTestContext(options: { seed?: boolean } = {}): TestContext {
  const tempDir = mkdtempSync(join(tmpdir(), 'stol-api-'));
  const db = openDb({ path: join(tempDir, 'stol.db'), seed: options.seed ?? true });
  const app = buildApp({ db, webRoot: false });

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
