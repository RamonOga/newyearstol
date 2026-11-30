import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAllowedIds, readAuthConfig, type AuthConfig } from '../src/auth';
import type { StatePayload } from '../src/model';
import {
  buildInitData,
  devHeaders,
  initDataHeaders,
  OTHER_TEST_BOT_TOKEN,
  tamperField,
  tamperHash,
  TEST_DEV_ID,
  TEST_UNKNOWN_ID,
  TEST_USER_ID,
  testAuthConfig,
} from './auth-helpers';
import { createAuthTestContext, type TestContext } from './helpers';

/** Фиксированные часы: тесты не зависят от момента запуска. */
const NOW = 1_700_000_000;

let context: TestContext | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  await context?.close();
  context = null;
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function start(auth: AuthConfig, options: { seed?: boolean; webRoot?: string | false } = {}) {
  context = createAuthTestContext(auth, options);
  return context;
}

function freshInitData(options: Parameters<typeof buildInitData>[0] = {}): string {
  return buildInitData({ authDate: NOW, ...options });
}

async function getState(
  ctx: TestContext,
  headers: Record<string, string>,
): Promise<Awaited<ReturnType<TestContext['app']['inject']>>> {
  return ctx.app.inject({ method: 'GET', url: '/api/state', headers });
}

describe('валидная подпись initData', () => {
  it('пускает читать: GET /api/state → 200 и данные', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    const response = await getState(ctx, initDataHeaders(freshInitData()));

    expect(response.statusCode).toBe(200);
    const body = response.json() as StatePayload;
    expect(body.dishes).toHaveLength(2);
    expect(body.products).toHaveLength(3);
  });

  it('пускает писать: POST /api/dishes → 201', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/dishes',
      headers: initDataHeaders(freshInitData()),
      payload: { title: 'Холодец', portions: 2 },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ title: 'Холодец', portions: 2 });
  });

  it('принимает подпись, посчитанную с другим тестовым токеном, только если токен совпал', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));
    const signedWithOtherToken = freshInitData({ token: OTHER_TEST_BOT_TOKEN });

    const response = await getState(ctx, initDataHeaders(signedWithOtherToken));
    expect(response.statusCode).toBe(401);
  });
});

describe('отказы initData', () => {
  it('подделанный hash (один символ) → 401', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    const response = await getState(ctx, initDataHeaders(tamperHash(freshInitData())));

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
  });

  it('подделанное поле после подписи → 401', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));
    const tampered = tamperField(freshInitData(), 'query_id', 'AAH-someone-else');

    const response = await getState(ctx, initDataHeaders(tampered));

    expect(response.statusCode).toBe(401);
  });

  it('подмена user.id после подписи → 401', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));
    const tampered = tamperField(
      freshInitData(),
      'user',
      JSON.stringify({ id: TEST_USER_ID, first_name: 'Подмена' }),
    );

    const response = await getState(ctx, initDataHeaders(tampered));
    expect(response.statusCode).toBe(401);
  });

  it('auth_date старше 24 часов → 401', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    const response = await getState(
      ctx,
      initDataHeaders(freshInitData({ authDate: NOW - 24 * 60 * 60 - 1 })),
    );

    expect(response.statusCode).toBe(401);
  });

  it('auth_date ровно 24 часа назад ещё принимается (граница)', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    const response = await getState(
      ctx,
      initDataHeaders(freshInitData({ authDate: NOW - 24 * 60 * 60 })),
    );

    expect(response.statusCode).toBe(200);
  });

  it('ID не из allowlist → 401', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    const response = await getState(
      ctx,
      initDataHeaders(freshInitData({ userId: TEST_UNKNOWN_ID })),
    );

    expect(response.statusCode).toBe(401);
  });

  it('пустой allowlist не пускает никого, даже с валидной подписью', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW, allowedIds: new Set() }));

    const response = await getState(ctx, initDataHeaders(freshInitData()));
    expect(response.statusCode).toBe(401);
  });

  it('заголовка нет → 401', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    const response = await getState(ctx, {});
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: { code: 'UNAUTHORIZED', message: 'Нет доступа' },
    });
  });

  it('токен бота не настроен → 401 (fail-closed)', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW, botToken: null }));

    const response = await getState(ctx, initDataHeaders(freshInitData()));
    expect(response.statusCode).toBe(401);
  });

  it('битый initData → 401', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));
    const broken = ['мусор', 'user=%7B%7D&auth_date=1', 'auth_date=1&hash=zzzz', freshInitData().replace('&hash=', '&hash=00')];

    for (const initData of broken) {
      const response = await getState(ctx, initDataHeaders(initData));
      expect(response.statusCode, initData).toBe(401);
    }
  });

  it('плохая подпись и чужой ID снаружи неразличимы', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    const badHash = await getState(ctx, initDataHeaders(tamperHash(freshInitData())));
    const stranger = await getState(
      ctx,
      initDataHeaders(freshInitData({ userId: TEST_UNKNOWN_ID })),
    );

    expect(badHash.statusCode).toBe(401);
    expect(stranger.statusCode).toBe(401);
    expect(badHash.body).toBe(stranger.body);
    expect(badHash.headers['content-type']).toBe(stranger.headers['content-type']);
  });
});

describe('dev-режим', () => {
  it('по умолчанию выключен: dev-заголовок не пускает, даже если ID в allowlist', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW, allowedIds: new Set([TEST_DEV_ID]) }));

    const response = await getState(ctx, devHeaders(TEST_DEV_ID));
    expect(response.statusCode).toBe(401);
  });

  it('включён явно: dev-заголовок с ID из allowlist пускает', async () => {
    const ctx = start(
      testAuthConfig({ now: () => NOW, devAuth: true, allowedIds: new Set([TEST_DEV_ID]) }),
    );

    const response = await getState(ctx, devHeaders(TEST_DEV_ID));
    expect(response.statusCode).toBe(200);
  });

  it('включён, но ID не из allowlist → 401', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW, devAuth: true }));

    const response = await getState(ctx, devHeaders(TEST_UNKNOWN_ID));
    expect(response.statusCode).toBe(401);
  });

  it('включён, но заголовок не число → 401', async () => {
    const ctx = start(
      testAuthConfig({ now: () => NOW, devAuth: true, allowedIds: new Set([TEST_DEV_ID]) }),
    );

    const response = await getState(ctx, devHeaders('1002abc'));
    expect(response.statusCode).toBe(401);
  });

  it('валидная подпись приоритетнее dev-заголовка', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW, devAuth: true }));

    const response = await getState(ctx, {
      ...initDataHeaders(freshInitData()),
      ...devHeaders(TEST_UNKNOWN_ID),
    });

    expect(response.statusCode).toBe(200);
  });
});

describe('конфигурация из окружения', () => {
  it('без переменных: токена нет, allowlist пуст, dev-режим выключен', () => {
    const auth = readAuthConfig({ env: {} });

    expect(auth.botToken).toBeNull();
    expect(auth.allowedIds.size).toBe(0);
    expect(auth.devAuth).toBe(false);
  });

  it('dev-режим включается только значением 1', () => {
    expect(readAuthConfig({ env: { STOL_DEV_AUTH: '1' } }).devAuth).toBe(true);
    expect(readAuthConfig({ env: { STOL_DEV_AUTH: '0' } }).devAuth).toBe(false);
    expect(readAuthConfig({ env: { STOL_DEV_AUTH: '' } }).devAuth).toBe(false);
  });

  it('allowlist: пустая строка — никого, мусор не расширяет список', () => {
    expect(parseAllowedIds(undefined).size).toBe(0);
    expect(parseAllowedIds('').size).toBe(0);
    expect(parseAllowedIds(' ').size).toBe(0);
    expect(parseAllowedIds('1, 2 ,3')).toEqual(new Set([1, 2, 3]));
    expect(parseAllowedIds('1,abc,2')).toEqual(new Set([1, 2]));
    expect(parseAllowedIds('0,-5')).toEqual(new Set());
  });
});

describe('границы публичности', () => {
  const PROTECTED: Array<{
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    url: string;
    payload?: unknown;
  }> = [
    { method: 'GET', url: '/api/state' },
    { method: 'GET', url: '/api' },
    { method: 'GET', url: '/api/unknown' },
    { method: 'POST', url: '/api/dishes', payload: { title: 'Нельзя' } },
    { method: 'PATCH', url: '/api/dishes/1', payload: { status: 'done' } },
    { method: 'DELETE', url: '/api/dishes/2' },
    { method: 'POST', url: '/api/products', payload: { title: 'Нельзя' } },
    { method: 'PATCH', url: '/api/products/1', payload: { status: 'bought' } },
    { method: 'DELETE', url: '/api/products/3' },
    { method: 'POST', url: '/api/links', payload: { dishId: 1, productId: 1 } },
    { method: 'DELETE', url: '/api/links', payload: { dishId: 1, productId: 3 } },
    {
      method: 'POST',
      url: '/api/comments',
      payload: { targetType: 'dish', targetId: 1, text: 'Без подписи нельзя' },
    },
    { method: 'DELETE', url: '/api/comments/1' },
  ];

  it('каждый маршрут /api без подписи → 401, данные не меняются', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    for (const request of PROTECTED) {
      const response = await ctx.app.inject(request);
      expect(response.statusCode, `${request.method} ${request.url}`).toBe(401);
      expect(response.json(), `${request.method} ${request.url}`).toMatchObject({
        error: { code: 'UNAUTHORIZED' },
      });
    }

    const state = await getState(ctx, initDataHeaders(freshInitData()));
    const body = state.json() as StatePayload;
    expect(body.dishes).toHaveLength(2);
    expect(body.products).toHaveLength(3);
    expect(body.links).toEqual([{ dishId: 1, productId: 3 }]);
  });

  it('те же маршруты с валидной подписью не получают 401', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));
    const headers = initDataHeaders(freshInitData());

    for (const request of PROTECTED) {
      const response = await ctx.app.inject({ ...request, headers });
      expect(response.statusCode, `${request.method} ${request.url}`).not.toBe(401);
    }
  });

  it('/health публичен', async () => {
    const ctx = start(testAuthConfig({ now: () => NOW }));

    const response = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('статика SPA публична, /api — нет', async () => {
    const webRoot = mkdtempSync(join(tmpdir(), 'stol-auth-web-'));
    tempDirs.push(webRoot);
    const marker = '<h1>stol-public-marker</h1>';
    writeFileSync(join(webRoot, 'index.html'), `<!doctype html>${marker}`);

    const ctx = start(testAuthConfig({ now: () => NOW }), { webRoot });

    const root = await ctx.app.inject({ method: 'GET', url: '/' });
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain(marker);

    const asset = await ctx.app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.statusCode).toBe(404);
    expect(asset.statusCode).not.toBe(401);

    const api = await ctx.app.inject({ method: 'GET', url: '/api/state' });
    expect(api.statusCode).toBe(401);
  });

  it('без единой переменной авторизации SPA отдаётся, /api/* отвечает 401', async () => {
    const webRoot = mkdtempSync(join(tmpdir(), 'stol-auth-web-'));
    tempDirs.push(webRoot);
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><h1>stol</h1>');

    const ctx = start(readAuthConfig({ env: {} }), { webRoot });

    expect((await ctx.app.inject({ method: 'GET', url: '/' })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/state' })).statusCode).toBe(401);
  });
});
