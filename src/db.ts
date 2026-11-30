import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Путь по умолчанию, если не задан STOL_DB. Относительный — от текущего каталога. */
export const DEFAULT_DB_PATH = './data/stol.db';

/** Версия схемы в PRAGMA user_version. */
export const SCHEMA_VERSION = 3;

/** Частичный уникальный индекс на members.tg_user_id (схема v3). */
export const MEMBERS_TG_USER_ID_INDEX = 'idx_members_tg_user_id';

export type Db = Database.Database;

export interface OpenDbOptions {
  /** Путь к файлу БД. По умолчанию STOL_DB или ./data/stol.db. ':memory:' — без файла. */
  path?: string;
  /** Засеять пустую БД. По умолчанию включено; STOL_SEED=0 выключает. */
  seed?: boolean;
}

/**
 * Каталог БД создаётся при открытии: ./data/stol.db не должен требовать
 * ручного `mkdir` перед первым запуском.
 */
export function resolveDbPath(path?: string): string {
  const raw = path ?? process.env.STOL_DB ?? DEFAULT_DB_PATH;
  return raw === ':memory:' ? raw : resolve(raw);
}

export function openDb(options: OpenDbOptions = {}): Db {
  const dbPath = resolveDbPath(options.path);
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);

  const shouldSeed = options.seed ?? process.env.STOL_SEED !== '0';
  if (shouldSeed) {
    seedDb(db);
  }

  return db;
}

/**
 * Схема один в один с AGENTS.md. event_id намеренно нет: праздник пока один.
 * CHECK-ограничения дублируют статусы из спеки, чтобы мусор не попадал в БД.
 */
const SCHEMA_V1 = `
CREATE TABLE members (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tg_user_id  INTEGER UNIQUE,
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0)
) STRICT;

CREATE TABLE dishes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL CHECK (length(trim(title)) > 0),
  category   TEXT NOT NULL DEFAULT '',
  cook_id    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  status     TEXT NOT NULL DEFAULT 'idea'
             CHECK (status IN ('idea', 'agreed', 'cooking', 'done')),
  portions   INTEGER NOT NULL DEFAULT 1 CHECK (portions > 0),
  note       TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE products (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL CHECK (length(trim(title)) > 0),
  qty        REAL NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit       TEXT NOT NULL DEFAULT 'шт',
  category   TEXT NOT NULL DEFAULT '',
  buyer_id   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  status     TEXT NOT NULL DEFAULT 'need'
             CHECK (status IN ('need', 'in_cart', 'bought')),
  note       TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE dish_product (
  dish_id    INTEGER NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (dish_id, product_id)
) STRICT;

CREATE TABLE comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL CHECK (target_type IN ('dish', 'product')),
  target_id   INTEGER NOT NULL,
  member_id   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  text        TEXT NOT NULL CHECK (length(trim(text)) > 0),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX idx_dish_product_product ON dish_product(product_id);
CREATE INDEX idx_comments_target ON comments(target_type, target_id, created_at);
`;

/**
 * v2: qty = 0 разрешён (этап 1 требует qty ≥ 0). SQLite не умеет менять
 * CHECK, поэтому таблица пересобирается с сохранением id и данных.
 * FK на dish_product ссылается на имя `products`, поэтому порядок
 * create → copy → drop → rename возвращает ссылку на место.
 */
const SCHEMA_V2 = `
CREATE TABLE products_new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL CHECK (length(trim(title)) > 0),
  qty        REAL NOT NULL DEFAULT 1 CHECK (qty >= 0),
  unit       TEXT NOT NULL DEFAULT 'шт',
  category   TEXT NOT NULL DEFAULT '',
  buyer_id   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  status     TEXT NOT NULL DEFAULT 'need'
             CHECK (status IN ('need', 'in_cart', 'bought')),
  note       TEXT NOT NULL DEFAULT ''
) STRICT;

INSERT INTO products_new (id, title, qty, unit, category, buyer_id, status, note)
  SELECT id, title, qty, unit, category, buyer_id, status, note FROM products;

DROP TABLE products;
ALTER TABLE products_new RENAME TO products;
`;

/**
 * v3: участник Telegram однозначно определяется tg_user_id, но NULL (seed,
 * «участник без Telegram») дублей не запрещает. Поэтому индекс частичный:
 * уникальность только среди строк, где tg_user_id задан. IF NOT EXISTS —
 * у старых БД схема v1 уже содержала inline UNIQUE, повторная миграция не
 * должна падать, а таблица members не пересобирается (данные не трогаем).
 */
const SCHEMA_V3 = `
CREATE UNIQUE INDEX IF NOT EXISTS ${MEMBERS_TG_USER_ID_INDEX}
  ON members(tg_user_id) WHERE tg_user_id IS NOT NULL;
`;

/** Идемпотентная миграция по PRAGMA user_version. */
export function migrate(db: Db): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current >= SCHEMA_VERSION) {
    return;
  }

  // Пересборка products требует выключенных FK: DROP TABLE с включёнными
  // FK каскадно снёс бы связи dish_product.
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      if (current < 1) {
        db.exec(SCHEMA_V1);
        db.pragma('user_version = 1');
      }
      if (current < 2) {
        db.exec(SCHEMA_V2);
        db.pragma('user_version = 2');
      }
      if (current < 3) {
        db.exec(SCHEMA_V3);
        db.pragma('user_version = 3');
      }
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

/**
 * Seed наполняет только пустую БД (проверка по members), поэтому повторный
 * запуск не плодит дубли. Возвращает true, если данные были вставлены.
 */
export function seedDb(db: Db): boolean {
  const existing = db.prepare('SELECT COUNT(*) AS count FROM members').get() as {
    count: number;
  };
  if (existing.count > 0) {
    return false;
  }

  const insertMember = db.prepare('INSERT INTO members (tg_user_id, name) VALUES (NULL, ?)');
  const insertDish = db.prepare(
    `INSERT INTO dishes (title, category, cook_id, status, portions, note)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const insertProduct = db.prepare(
    `INSERT INTO products (title, qty, unit, category, buyer_id, status, note)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertLink = db.prepare(
    'INSERT INTO dish_product (dish_id, product_id) VALUES (?, ?)',
  );

  db.transaction(() => {
    const annaId = Number(insertMember.run('Аня').lastInsertRowid);
    const borisId = Number(insertMember.run('Борис').lastInsertRowid);

    const olivierId = Number(
      insertDish.run('Оливье', 'салаты', annaId, 'agreed', 6, 'Без горошка — как в прошлом году')
        .lastInsertRowid,
    );
    insertDish.run('Утка с яблоками', 'горячее', borisId, 'idea', 4, 'Рецепт у бабушки');

    insertProduct.run('Картофель', 2, 'кг', 'овощи', annaId, 'need', '');
    insertProduct.run('Яблоки', 1.5, 'кг', 'фрукты', borisId, 'in_cart', 'Антоновка');
    const mayoId = Number(
      insertProduct.run('Майонез', 1, 'шт', 'соусы', null, 'bought', '').lastInsertRowid,
    );

    insertLink.run(olivierId, mayoId);
  })();

  return true;
}
