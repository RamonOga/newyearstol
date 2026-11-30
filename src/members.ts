import type { Db } from './db.js';
import type { MemberDto } from './model.js';

/**
 * Участники появляются сами из Telegram (этап 3): при первом же
 * аутентифицированном запросе строка в `members` создаётся по `tg_user_id`,
 * а при смене имени — обновляется.
 *
 * Идемпотентность держится на двух вещах:
 *   * частичный уникальный индекс `idx_members_tg_user_id` (схема v3);
 *   * проверка «имя изменилось?» — запись выполняется только тогда, когда
 *     менять действительно есть что. GET /api/state каждые 3 секунды не
 *     должен писать в БД каждый раз.
 *
 * Всё чтение/вставка/обновление — в одной транзакции.
 */
export function upsertMember(db: Db, tgUserId: number, name: string): MemberDto {
  const clean = name.trim() === '' ? `Пользователь ${tgUserId}` : name.trim();

  const select = db.prepare(
    'SELECT id, tg_user_id AS tgUserId, name FROM members WHERE tg_user_id = ?',
  );
  const insert = db.prepare('INSERT INTO members (tg_user_id, name) VALUES (?, ?)');
  const updateName = db.prepare('UPDATE members SET name = ? WHERE id = ?');

  return db.transaction((): MemberDto => {
    const existing = select.get(tgUserId) as MemberDto | undefined;
    if (existing === undefined) {
      const info = insert.run(tgUserId, clean);
      return { id: Number(info.lastInsertRowid), tgUserId, name: clean };
    }

    if (existing.name === clean) {
      return existing;
    }

    updateName.run(clean, existing.id);
    return { ...existing, name: clean };
  })();
}
