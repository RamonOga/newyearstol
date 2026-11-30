import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MEMBERS_TG_USER_ID_INDEX,
  openDb,
  resolveDbPath,
  seedDb,
  type Db,
} from '../src/db';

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

      // v3: частичный уникальный индекс на tg_user_id.
      const indexes = db
        .prepare("SELECT name, \"partial\" FROM pragma_index_list('members')")
        .all() as { name: string; partial: number }[];
      const tgIndex = indexes.find((index) => index.name === MEMBERS_TG_USER_ID_INDEX);
      expect(tgIndex).toBeDefined();
      expect(tgIndex?.partial).toBe(1);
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

  it('схема v3: qty = 0 разрешён, отрицательный qty — нет', () => {
    const db = openDb({ path: join(makeTempDir('stol-qty-'), 'stol.db'), seed: false });
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(3);
      const info = db
        .prepare("INSERT INTO products (title, qty) VALUES ('Соль', 0)")
        .run();
      expect(info.changes).toBe(1);
      expect(() =>
        db.prepare("INSERT INTO products (title, qty) VALUES ('Перец', -1)").run(),
      ).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });

  it('схема v3: tg_user_id уникален, NULL можно повторять', () => {
    const db = openDb({ path: join(makeTempDir('stol-members-'), 'stol.db'), seed: false });
    try {
      db.prepare("INSERT INTO members (tg_user_id, name) VALUES (NULL, 'Аня')").run();
      db.prepare("INSERT INTO members (tg_user_id, name) VALUES (NULL, 'Борис')").run();
      db.prepare("INSERT INTO members (tg_user_id, name) VALUES (42, 'Пётр')").run();

      expect(() =>
        db.prepare("INSERT INTO members (tg_user_id, name) VALUES (42, 'Другой')").run(),
      ).toThrow(/UNIQUE/);
    } finally {
      db.close();
    }
  });

  it('мигрирует БД v2 на v3, сохраняя участников, блюда и продукты', () => {
    const dbPath = join(makeTempDir('stol-migrate-v3-'), 'stol.db');

    // Свежая БД приводится к состоянию v2: индекса v3 нет, user_version = 2.
    const first = openDb({ path: dbPath, seed: true });
    try {
      first.exec(`DROP INDEX ${MEMBERS_TG_USER_ID_INDEX}; PRAGMA user_version = 2;`);
      first
        .prepare("INSERT INTO members (tg_user_id, name) VALUES (42, 'Пётр')")
        .run();
    } finally {
      first.close();
    }

    const db = openDb({ path: dbPath, seed: false });
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(3);
      expect(counts(db)).toEqual({ members: 3, dishes: 2, products: 3, links: 1 });

      const member = db.prepare('SELECT tg_user_id, name FROM members WHERE id = 3').get();
      expect(member).toEqual({ tg_user_id: 42, name: 'Пётр' });

      const indexes = db
        .prepare("SELECT name, \"partial\" FROM pragma_index_list('members')")
        .all() as { name: string; partial: number }[];
      expect(indexes.some((index) => index.name === MEMBERS_TG_USER_ID_INDEX)).toBe(true);

      expect(() =>
        db.prepare("INSERT INTO members (tg_user_id, name) VALUES (42, 'Другой')").run(),
      ).toThrow(/UNIQUE/);
    } finally {
      db.close();
    }
  });

  it('мигрирует БД v1 на v3, сохраняя id продуктов и связи', () => {
    const dbPath = join(makeTempDir('stol-migrate-'), 'stol.db');

    // Минимальная копия схемы v1: products с CHECK (qty > 0).
    const raw = new Database(dbPath);
    raw.exec(`
      CREATE TABLE members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tg_user_id INTEGER UNIQUE,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0)
      ) STRICT;
      CREATE TABLE dishes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL
      ) STRICT;
      CREATE TABLE products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        qty REAL NOT NULL DEFAULT 1 CHECK (qty > 0),
        unit TEXT NOT NULL DEFAULT 'шт',
        category TEXT NOT NULL DEFAULT '',
        buyer_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'need'
               CHECK (status IN ('need', 'in_cart', 'bought')),
        note TEXT NOT NULL DEFAULT ''
      ) STRICT;
      CREATE TABLE dish_product (
        dish_id INTEGER NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        PRIMARY KEY (dish_id, product_id)
      ) STRICT;
      INSERT INTO dishes (id, title) VALUES (1, 'Старое блюдо');
      INSERT INTO products (id, title, qty) VALUES (7, 'Соль', 0.5);
      INSERT INTO dish_product (dish_id, product_id) VALUES (1, 7);
      PRAGMA user_version = 1;
    `);
    raw.close();

    const db = openDb({ path: dbPath, seed: false });
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(3);

      const product = db.prepare('SELECT id, title, qty FROM products WHERE id = 7').get() as {
        id: number;
        title: string;
        qty: number;
      };
      expect(product).toEqual({ id: 7, title: 'Соль', qty: 0.5 });

      const link = db
        .prepare('SELECT dish_id AS dishId, product_id AS productId FROM dish_product')
        .get();
      expect(link).toEqual({ dishId: 1, productId: 7 });

      // Новый CHECK разрешает 0.
      expect(db.prepare("INSERT INTO products (title, qty) VALUES ('Вода', 0)").run().changes).toBe(1);
      expect(db.pragma('foreign_key_check')).toEqual([]);
    } finally {
      db.close();
    }
  });
});
