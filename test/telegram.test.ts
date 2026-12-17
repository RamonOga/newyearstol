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

interface FakeProxy {
  postEvent?: (method: string, payload: string) => void;
}

interface FakeExternal {
  notify?: (message: string) => void;
}

interface FakeWindow {
  location: { hash: string };
  Telegram?: { WebApp?: FakeWebApp };
  TelegramWebviewProxy?: FakeProxy;
  external?: FakeExternal;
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

describe('initTelegram: готовность через мост вебвью', () => {
  it('без WebApp шлёт web_app_ready и web_app_expand через TelegramWebviewProxy', async () => {
    const postEvent = vi.fn();
    const telegram = await loadModule({
      location: { hash: `#tgWebAppData=${encodeURIComponent(INIT_DATA)}` },
      TelegramWebviewProxy: { postEvent },
    });

    expect(telegram.initTelegram()).toBe(INIT_DATA);
    expect(postEvent.mock.calls).toEqual([
      ['web_app_ready', ''],
      ['web_app_expand', ''],
    ]);
  });

  it('шлёт события один раз: повторный initTelegram не дублирует их', async () => {
    const postEvent = vi.fn();
    const telegram = await loadModule({
      location: { hash: '' },
      TelegramWebviewProxy: { postEvent },
    });

    telegram.initTelegram();
    telegram.initTelegram();

    expect(postEvent.mock.calls).toEqual([
      ['web_app_ready', ''],
      ['web_app_expand', ''],
    ]);
  });

  it('без TelegramWebviewProxy и без WebApp не падает', async () => {
    const telegram = await loadModule({
      location: { hash: `#tgWebAppData=${encodeURIComponent(INIT_DATA)}` },
    });

    expect(() => telegram.initTelegram()).not.toThrow();
    expect(telegram.telegramInitData()).toBe(INIT_DATA);
  });

  it('вне браузера (window нет) не падает и возвращает пустую строку', async () => {
    delete (globalThis as { window?: unknown }).window;
    vi.resetModules();
    const telegram = await import('../web/src/lib/telegram');

    expect(() => telegram.initTelegram()).not.toThrow();
    expect(telegram.telegramInitData()).toBe('');
  });

  it('без TelegramWebviewProxy использует window.external.notify', async () => {
    const notify = vi.fn();
    const telegram = await loadModule({ location: { hash: '' }, external: { notify } });

    telegram.initTelegram();

    expect(notify.mock.calls).toEqual([
      [JSON.stringify({ eventType: 'web_app_ready', eventData: '' })],
      [JSON.stringify({ eventType: 'web_app_expand', eventData: '' })],
    ]);
  });

  it('упавший postEvent не ломает страницу и уходит в external.notify', async () => {
    const postEvent = vi.fn(() => {
      throw new Error('мост недоступен');
    });
    const notify = vi.fn();
    const telegram = await loadModule({
      location: { hash: '' },
      TelegramWebviewProxy: { postEvent },
      external: { notify },
    });

    expect(() => telegram.initTelegram()).not.toThrow();
    expect(postEvent).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('с официальным WebApp не шлёт события моста и не дублирует ready()', async () => {
    const ready = vi.fn();
    const expand = vi.fn();
    const postEvent = vi.fn();
    const notify = vi.fn();
    const telegram = await loadModule({
      location: { hash: '' },
      Telegram: { WebApp: { initData: 'x', ready, expand } },
      TelegramWebviewProxy: { postEvent },
      external: { notify },
    });

    telegram.initTelegram();
    telegram.initTelegram();

    expect(ready).toHaveBeenCalledTimes(1);
    expect(expand).toHaveBeenCalledTimes(1);
    expect(postEvent).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('WebApp без ready() получает события через мост', async () => {
    const postEvent = vi.fn();
    const telegram = await loadModule({
      location: { hash: '' },
      Telegram: { WebApp: { initData: 'x' } },
      TelegramWebviewProxy: { postEvent },
    });

    expect(telegram.initTelegram()).toBe('x');
    expect(postEvent.mock.calls).toEqual([
      ['web_app_ready', ''],
      ['web_app_expand', ''],
    ]);
  });

  it('ready() вызывается уже после захвата initData', async () => {
    let seen = '';
    let telegram: typeof import('../web/src/lib/telegram') | undefined;
    const ready = vi.fn(() => {
      seen = telegram?.telegramInitData() ?? '';
    });
    telegram = await loadModule({
      location: { hash: `#tgWebAppData=${encodeURIComponent(INIT_DATA)}` },
      Telegram: { WebApp: { initData: 'webapp-init-data', ready } },
    });

    telegram.initTelegram();

    expect(seen).toBe('webapp-init-data');
  });
});
