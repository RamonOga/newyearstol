import { afterEach, describe, expect, it } from 'vitest';
import type { StatePayload } from '../src/model';
import {
  buildInitData,
  initDataHeaders,
  TEST_USER_ID,
  testAuthConfig,
} from './auth-helpers';
import {
  createAuthTestContext,
  createTestContext,
  type TestContext,
} from './helpers';

let context: TestContext | null = null;

afterEach(async () => {
  await context?.close();
  context = null;
});

/** initData с произвольным именем того же (разрешённого) пользователя. */
function initDataWithName(first: string, last?: string): string {
  const user: Record<string, unknown> = { id: TEST_USER_ID, first_name: first };
  if (last !== undefined) {
    user.last_name = last;
  }
  return buildInitData({ fields: { user: JSON.stringify(user) } });
}

async function stateAs(ctx: TestContext, initData?: string): Promise<StatePayload> {
  const headers = initData === undefined ? undefined : initDataHeaders(initData);
  const response = await ctx.app.inject({ method: 'GET', url: '/api/state', headers });
  expect(response.statusCode).toBe(200);
  return response.json() as StatePayload;
}

function memberCount(ctx: TestContext, tgUserId: number): number {
  const row = ctx.db
    .prepare('SELECT COUNT(*) AS n FROM members WHERE tg_user_id = ?')
    .get(tgUserId) as { n: number };
  return row.n;
}

describe('участники из Telegram (upsert по tg_user_id)', () => {
  it('новый участник появляется при первом же аутентифицированном запросе', async () => {
    context = createTestContext();

    const body = await stateAs(context);

    expect(body.members).toHaveLength(3);
    expect(body.members.find((member) => member.tgUserId === TEST_USER_ID)).toEqual({
      id: 3,
      tgUserId: TEST_USER_ID,
      name: 'Тест',
    });
  });

  it('повторные запросы не плодят дублей', async () => {
    context = createTestContext();

    await stateAs(context);
    await stateAs(context);
    await stateAs(context);

    expect(memberCount(context, TEST_USER_ID)).toBe(1);

    const body = await stateAs(context);
    expect(body.members).toHaveLength(3);
  });

  it('повторный GET с тем же именем не пишет в members, с новым — пишет', async () => {
    context = createTestContext();

    // Считаем UPDATE-ы триггером: иначе «без лишних записей» не проверить.
    context.db.exec(`
      CREATE TABLE member_updates (id INTEGER);
      CREATE TRIGGER count_member_update AFTER UPDATE ON members
      BEGIN INSERT INTO member_updates (id) VALUES (OLD.id); END;
    `);

    const updates = (): number =>
      (context!.db.prepare('SELECT COUNT(*) AS n FROM member_updates').get() as { n: number }).n;

    await stateAs(context); // INSERT нового участника
    await stateAs(context); // то же имя — записи быть не должно
    await stateAs(context);
    expect(updates()).toBe(0);

    await stateAs(context, initDataWithName('Иван'));
    expect(updates()).toBe(1);

    await stateAs(context, initDataWithName('Иван'));
    expect(updates()).toBe(1);
  });

  it('сменившееся имя обновляется в той же строке, id и число строк не меняются', async () => {
    context = createTestContext();

    const before = await stateAs(context, initDataWithName('Иван'));
    const beforeMember = before.members.find((member) => member.tgUserId === TEST_USER_ID);
    expect(beforeMember).toMatchObject({ name: 'Иван' });

    const after = await stateAs(context, initDataWithName('Иван', 'Петров'));
    const afterMember = after.members.find((member) => member.tgUserId === TEST_USER_ID);

    expect(afterMember).toEqual({
      id: beforeMember?.id,
      tgUserId: TEST_USER_ID,
      name: 'Иван Петров',
    });
    expect(after.members).toHaveLength(3);
    expect(memberCount(context, TEST_USER_ID)).toBe(1);
  });

  it('имя — first_name + last_name с обрезанными пробелами', async () => {
    context = createTestContext();

    const body = await stateAs(context, initDataWithName('  Анна  ', '  Мария  '));

    expect(body.members.find((member) => member.tgUserId === TEST_USER_ID)?.name).toBe(
      'Анна Мария',
    );
  });

  it('без подписи участник не создаётся (401)', async () => {
    const contextWithoutWrapper = createAuthTestContext(testAuthConfig());
    context = contextWithoutWrapper;

    const response = await contextWithoutWrapper.app.inject({
      method: 'GET',
      url: '/api/state',
    });

    expect(response.statusCode).toBe(401);
    expect(memberCount(contextWithoutWrapper, TEST_USER_ID)).toBe(0);
    expect(
      (contextWithoutWrapper.db.prepare('SELECT COUNT(*) AS n FROM members').get() as {
        n: number;
      }).n,
    ).toBe(2);
  });
});
