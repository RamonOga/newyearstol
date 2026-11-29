import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { openDb, type Db } from '../src/db';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'stol-static-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('статика SPA', () => {
  it('отдаёт index.html на / и на навигационный маршрут, /api остаётся JSON 404', async () => {
    const webRoot = makeTempDir();
    const marker = '<h1>stol-spa-marker</h1>';
    writeFileSync(join(webRoot, 'index.html'), `<!doctype html>${marker}`);

    const dbDir = makeTempDir();
    const db: Db = openDb({ path: join(dbDir, 'stol.db'), seed: false });
    const app: FastifyInstance = buildApp({ db, webRoot });

    try {
      const root = await app.inject({ method: 'GET', url: '/' });
      expect(root.statusCode).toBe(200);
      expect(root.headers['content-type']).toMatch(/^text\/html/);
      expect(root.body).toContain(marker);

      const deep = await app.inject({
        method: 'GET',
        url: '/dishes/42',
        headers: { accept: 'text/html' },
      });
      expect(deep.statusCode).toBe(200);
      expect(deep.body).toContain(marker);

      const api404 = await app.inject({
        method: 'GET',
        url: '/api/unknown',
        headers: { accept: 'text/html' },
      });
      expect(api404.statusCode).toBe(404);
      expect(api404.headers['content-type']).toMatch(/^application\/json/);
      expect(api404.body).not.toContain(marker);

      const asset404 = await app.inject({ method: 'GET', url: '/assets/missing.js' });
      expect(asset404.statusCode).toBe(404);
    } finally {
      await app.close();
      db.close();
    }
  });

  it('без собранной SPA API работает, а / — 404', async () => {
    const dbDir = makeTempDir();
    const db: Db = openDb({ path: join(dbDir, 'stol.db'), seed: false });
    const app: FastifyInstance = buildApp({ db, webRoot: false });

    try {
      expect((await app.inject({ method: 'GET', url: '/api/state' })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(404);
    } finally {
      await app.close();
      db.close();
    }
  });
});
