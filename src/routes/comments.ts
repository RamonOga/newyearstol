import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../db.js';
import {
  COMMENT_TARGET_TYPES,
  readComment,
  type CommentTargetType,
} from '../model.js';
import {
  ApiError,
  isPlainObject,
  notFound,
  parsePositiveId,
} from '../validation.js';

export interface CommentRoutesOptions {
  db: Db;
}

/** Максимальная длина текста комментария (после trim). */
export const COMMENT_MAX_LENGTH = 500;

interface CommentValues {
  targetType: CommentTargetType;
  targetId: number;
  text: string;
}

function parseTargetType(value: unknown): CommentTargetType {
  if (
    typeof value !== 'string' ||
    !(COMMENT_TARGET_TYPES as readonly string[]).includes(value)
  ) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `targetType: допустимые значения: ${COMMENT_TARGET_TYPES.join(' | ')}`,
    );
  }
  return value as CommentTargetType;
}

function parseText(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'text: ожидается строка');
  }
  const text = value.trim();
  if (text === '') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'text: ожидается непустая строка');
  }
  if (text.length > COMMENT_MAX_LENGTH) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `text: не длиннее ${COMMENT_MAX_LENGTH} символов`,
    );
  }
  return text;
}

function parseCreate(body: unknown): CommentValues {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Тело запроса: ожидается JSON-объект');
  }
  return {
    targetType: parseTargetType(body.targetType),
    targetId: parsePositiveId(body.targetId, 'targetId'),
    text: parseText(body.text),
  };
}

/**
 * Комментарии ссылаются на блюдо или продукт полиморфно (target_type +
 * target_id), поэтому внешнего ключа нет — существование цели проверяется
 * здесь, а каскад — в транзакциях удаления блюда/продукта.
 */
function targetExists(db: Db, targetType: CommentTargetType, targetId: number): boolean {
  const table = targetType === 'dish' ? 'dishes' : 'products';
  return db.prepare(`SELECT 1 AS ok FROM ${table} WHERE id = ?`).get(targetId) !== undefined;
}

export const commentRoutes: FastifyPluginAsync<CommentRoutesOptions> = async (app, opts) => {
  const { db } = opts;

  app.post('/api/comments', async (request, reply) => {
    const values = parseCreate(request.body);

    // Автор — всегда участник из подписи initData, а не поле тела: иначе можно
    // было бы подписаться чужим именем.
    const member = request.stolMember;
    if (member === undefined) {
      // Недостижимо: onRequest уже пустил запрос и выполнил upsert.
      throw new ApiError(500, 'INTERNAL_ERROR', 'Участник запроса не определён');
    }

    if (!targetExists(db, values.targetType, values.targetId)) {
      const target = values.targetType === 'dish' ? 'Блюдо' : 'Продукт';
      throw notFound(`${target} id=${values.targetId} не найден`);
    }

    const info = db
      .prepare(
        `INSERT INTO comments (target_type, target_id, member_id, text)
         VALUES (?, ?, ?, ?)`,
      )
      .run(values.targetType, values.targetId, member.id, values.text);

    const comment = readComment(db, Number(info.lastInsertRowid));
    return reply.code(201).send(comment);
  });

  app.delete<{ Params: { id: string } }>('/api/comments/:id', async (request, reply) => {
    const id = parsePositiveId(request.params.id, 'id');

    const member = request.stolMember;
    if (member === undefined) {
      throw new ApiError(500, 'INTERNAL_ERROR', 'Участник запроса не определён');
    }

    // Чужой и несуществующий комментарий снаружи неразличимы: оба 404.
    const removed = db
      .prepare('DELETE FROM comments WHERE id = ? AND member_id = ?')
      .run(id, member.id).changes;

    if (removed === 0) {
      // Ни id, ни причину не уточняем: чужой и несуществующий комментарий
      // снаружи должны быть неразличимы.
      throw notFound('Комментарий не найден');
    }
    return reply.code(204).send();
  });
};
