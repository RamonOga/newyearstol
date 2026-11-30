import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { readAuthConfig } from '../src/auth';
import { resolveListenConfig } from '../src/config';
import { openDb } from '../src/db';

/** Короткая запись «окружение без переменных»: остальное — в каждом тесте. */
function env(values: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { ...values } as NodeJS.ProcessEnv;
}

describe('resolveListenConfig: локальный режим', () => {
  it('по умолчанию слушает 127.0.0.1:9001 и не доверяет прокси', () => {
    expect(resolveListenConfig(env())).toEqual({
      host: '127.0.0.1',
      port: 9001,
      trustProxy: false,
    });
  });

  it('разрешает loopback-имена localhost и ::1', () => {
    expect(resolveListenConfig(env({ STOL_HOST: 'localhost' })).host).toBe('localhost');
    expect(resolveListenConfig(env({ STOL_HOST: '::1' })).host).toBe('::1');
  });

  it('запрещает 0.0.0.0 без STOL_BIND_ANY', () => {
    expect(() => resolveListenConfig(env({ STOL_HOST: '0.0.0.0' }))).toThrow(/loopback/);
  });

  it('запрещает внешний IP', () => {
    expect(() => resolveListenConfig(env({ STOL_HOST: '192.144.15.170' }))).toThrow(/loopback/);
  });

  it('не принимает произвольный STOL_PORT', () => {
    expect(() => resolveListenConfig(env({ STOL_PORT: '0' }))).toThrow(/STOL_PORT/);
    expect(() => resolveListenConfig(env({ STOL_PORT: '70000' }))).toThrow(/STOL_PORT/);
    expect(() => resolveListenConfig(env({ STOL_PORT: 'abc' }))).toThrow(/STOL_PORT/);
  });

  it('принимает валидный STOL_PORT', () => {
    expect(resolveListenConfig(env({ STOL_PORT: '9101' })).port).toBe(9101);
  });
});

describe('resolveListenConfig: контейнерный режим', () => {
  it('STOL_BIND_ANY=1 без STOL_TRUST_PROXY=1 запрещён', () => {
    expect(() => resolveListenConfig(env({ STOL_BIND_ANY: '1' }))).toThrow(/STOL_TRUST_PROXY/);
    expect(() =>
      resolveListenConfig(env({ STOL_BIND_ANY: '1', STOL_TRUST_PROXY: '0' })),
    ).toThrow(/STOL_TRUST_PROXY/);
  });

  it('пара STOL_BIND_ANY=1 + STOL_TRUST_PROXY=1 включает 0.0.0.0', () => {
    expect(
      resolveListenConfig(env({ STOL_BIND_ANY: '1', STOL_TRUST_PROXY: '1' })),
    ).toEqual({ host: '0.0.0.0', port: 9001, trustProxy: true });
  });

  it('явный STOL_HOST=0.0.0.0 в контейнерном режиме допустим', () => {
    const config = resolveListenConfig(
      env({ STOL_BIND_ANY: '1', STOL_TRUST_PROXY: '1', STOL_HOST: '0.0.0.0' }),
    );
    expect(config.host).toBe('0.0.0.0');
  });

  it('STOL_HOST=127.0.0.1 вместе с STOL_BIND_ANY=1 — противоречие', () => {
    expect(() =>
      resolveListenConfig(
        env({ STOL_BIND_ANY: '1', STOL_TRUST_PROXY: '1', STOL_HOST: '127.0.0.1' }),
      ),
    ).toThrow(/противоречит/);
  });

  it('STOL_TRUST_PROXY=1 без STOL_BIND_ANY не расширяет адрес', () => {
    expect(resolveListenConfig(env({ STOL_TRUST_PROXY: '1' }))).toEqual({
      host: '127.0.0.1',
      port: 9001,
      trustProxy: true,
    });
  });

  it('значения кроме ровно "1" флаг не включают', () => {
    expect(() =>
      resolveListenConfig(env({ STOL_HOST: '0.0.0.0', STOL_BIND_ANY: 'true', STOL_TRUST_PROXY: 'yes' })),
    ).toThrow(/loopback/);
  });
});

describe('trustProxy в приложении', () => {
  function ipApp(trustProxy: boolean) {
    const db = openDb({ path: ':memory:', seed: false });
    const app = buildApp({
      db,
      auth: readAuthConfig({ env: env() }),
      webRoot: false,
      trustProxy,
    });
    app.get('/__ip', async (request) => ({ ip: request.ip }));
    return {
      app,
      db,
      close: async () => {
        await app.close();
        db.close();
      },
    };
  }

  it('без trustProxy X-Forwarded-For игнорируется', async () => {
    const context = ipApp(false);
    const response = await context.app.inject({
      method: 'GET',
      url: '/__ip',
      headers: { 'x-forwarded-for': '203.0.113.7' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ip: '127.0.0.1' });
    await context.close();
  });

  it('с trustProxy request.ip берётся из X-Forwarded-For (edge)', async () => {
    const context = ipApp(true);
    const response = await context.app.inject({
      method: 'GET',
      url: '/__ip',
      headers: { 'x-forwarded-for': '203.0.113.7' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ip: '203.0.113.7' });
    await context.close();
  });
});
