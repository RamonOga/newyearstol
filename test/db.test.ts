import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb, resolveDbPath, seedDb, type Db } from '../src/db';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function tableNames(db: Db): string[] {
  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name`,
    )
    .all() as { name: string }[];
  return rows.map((row) => row.name);
}

function columnNames(db: Db, table: string): string[] {
  const rows = db
    .prepare('SELECT name FROM pragma_table_info(?)')
    .all(table) as { name: string }[];
  return rows.map((row) => row.name).sort();
}

function counts(db: Db): { members: number; dishes: number; products: number; links: number } {
  const one = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
  return {
    members: one('SELECT COUNT(*) AS n FROM members'),
    dishes: one('SELECT COUNT(*) AS n FROM dishes'),
    products: one('SELECT COUNT(*) AS n FROM products'),
    links: one('SELECT COUNT(*) AS n FROM dish_product'),
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('создание и миграция БД', () => {
  it('берёт путь из STOL_DB, создаёт файл во временном каталоге и не мусорит в app/data', () => {
    const dir = makeTempDir('stol-db-');
    const dbPath = join(dir, 'stol.db');
    const appDataDir = resolve('data');
    const before = existsSync(appDataDir) ? readdirSync(appDataDir).sort() : null;

    const previous = process.env.STOL_DB;
    process.env.STOL_DB = dbPath;
    let db: Db | undefined;
    try {
      db = openDb();
      expect(existsSync(dbPath)).toBe(true);
      expect(tableNames(db)).toEqual([
        'comments',
        'dish_product',
        'dishes',
        'members',
        'products',
      ]);
    } finally {
      db?.close();
      if (previous === undefined) {
        delete process.env.STOL_DB;
      } else {
        process.env.STOL_DB = previous;
      }
    }

    const after = existsSync(appDataDir) ? readdirSync(appDataDir).sort() : null;
    expect(after).toEqual(before);
  });

  it('по умолчанию использует ./data/stol.db, а :memory: не трогает', () => {
    const previous = process.env.STOL_DB;
    delete process.env.STOL_DB;
    try {
      expect(resolveDbPath()).toBe(resolve('data/stol.db'));
      expect(resolveDbPath(':memory:')).toBe(':memory:');
    } finally {
      if (previous !== undefined) {
        process.env.STOL_DB = previous;
      }
    }
  });

  it('схема совпадает с AGENTS.md, event_id отсутствует', () => {
    const db = openDb({ path: join(makeTempDir('stol-schema-'), 'stol.db'), seed: false });
    try {
      expect(columnNames(db, 'members')).toEqual(['id', 'name', 'tg_user_id']);
      expect(columnNames(db, 'dishes')).toEqual([
        'category',
        'cook_id',
        'id',
        'note',
        'portions',
        'status',
        'title',
      ]);
      expect(columnNames(db, 'products')).toEqual([
        'buyer_id',
        'category',
        'id',
        'note',
        'qty',
        'status',
        'title',
        'unit',
      ]);
      expect(columnNames(db, 'dish_product')).toEqual(['dish_id', 'product_id']);
      expect(columnNames(db, 'comments')).toEqual([
        'created_at',
        'id',
        'member_id',
        'target_id',
        'target_type',
        'text',
      ]);

      for (const table of tableNames(db)) {
        expect(columnNames(db, table)).not.toContain('event_id');
      }
    } finally {
      db.close();
    }
  });

  it('CHECK не пускает статусы вне idea|agreed|cooking|done и need|in_cart|bought', () => {
    const db = openDb({ path: join(makeTempDir('stol-check-'), 'stol.db'), seed: false });
    try {
      expect(() =>
        db.prepare("INSERT INTO dishes (title, status) VALUES ('Тест', 'готово')").run(),
      ).toThrow(/CHECK/);
      expect(() =>
        db.prepare("INSERT INTO products (title, status) VALUES ('Тест', 'later')").run(),
      ).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });

  it('seed идемпотентен: повторное открытие не добавляет дублей', () => {
    const dbPath = join(makeTempDir('stol-seed-'), 'stol.db');

    const first = openDb({ path: dbPath, seed: true });
    try {
      expect(counts(first)).toEqual({ members: 2, dishes: 2, products: 3, links: 1 });
      expect(seedDb(first)).toBe(false);
      expect(counts(first)).toEqual({ members: 2, dishes: 2, products: 3, links: 1 });
    } finally {
      first.close();
    }

    const second = openDb({ path: dbPath, seed: true });
    try {
      expect(counts(second)).toEqual({ members: 2, dishes: 2, products: 3, links: 1 });
    } finally {
      second.close();
    }
  });
});
