import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Проверка связки `initTelegram()`: приоритет `window.Telegram.WebApp`, затем
 * `#tgWebAppData` в URL. Окружение — node, DOM-библиотеки нет: `window` —
 * минимальная заглушка с `location.hash`, ничего не рендерим.
 */

interface FakeWebApp {
  initData?: string;
  ready?: () => void;
  expand?: () => void;
}

interface FakeWindow {
  location: { hash: string };
  Telegram?: { WebApp?: FakeWebApp };
}

/** Модуль держит состояние в памяти, поэтому каждый тест — свежий импорт. */
async function loadModule(fake: FakeWindow): Promise<typeof import('../web/src/lib/telegram')> {
  (globalThis as unknown as { window: FakeWindow }).window = fake;
  vi.resetModules();
  return import('../web/src/lib/telegram');
}

const INIT_DATA = 'query_id=AAH-test&user=%7B%22id%22%3A1001%7D&auth_date=1&hash=abc';

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  vi.resetModules();
});

describe('initTelegram: откуда берётся initData', () => {
  it('без telegram-web-app.js берёт подпись из #tgWebAppData и раскодирует её', async () => {
    const telegram = await loadModule({
      location: { hash: `#tgWebAppData=${encodeURIComponent(INIT_DATA)}&tgWebAppVersion=8.0` },
    });

    expect(telegram.initTelegram()).toBe(INIT_DATA);
    expect(telegram.telegramInitData()).toBe(INIT_DATA);
  });

  it('если скрипт загрузился, window.Telegram.WebApp.initData приоритетнее хэша', async () => {
    const webApp: FakeWebApp = { initData: 'webapp-init-data' };
    const telegram = await loadModule({
      location: { hash: '#tgWebAppData=hash-init-data' },
      Telegram: { WebApp: webApp },
    });

    expect(telegram.initTelegram()).toBe('webapp-init-data');
  });

  it('пустой WebApp.initData не мешает взять подпись из хэша', async () => {
    const telegram = await loadModule({
      location: { hash: '#tgWebAppData=hash-init-data' },
      Telegram: { WebApp: { initData: '' } },
    });

    expect(telegram.initTelegram()).toBe('hash-init-data');
  });

  it('без WebApp и без хэша возвращает пустую строку (экран «Откройте из Телеграма»)', async () => {
    const telegram = await loadModule({ location: { hash: '' } });

    expect(telegram.initTelegram()).toBe('');
  });

  it('вызывает ready() и expand() только если они есть', async () => {
    const ready = vi.fn();
    const expand = vi.fn();
    const telegram = await loadModule({
      location: { hash: '' },
      Telegram: { WebApp: { initData: 'x', ready, expand } },
    });

    telegram.initTelegram();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(expand).toHaveBeenCalledTimes(1);

    const bare = await loadModule({ location: { hash: '' }, Telegram: { WebApp: {} } });
    expect(() => bare.initTelegram()).not.toThrow();
  });
});
