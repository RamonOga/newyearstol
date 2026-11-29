/**
 * Telegram Mini App: единственный источник `initData`.
 *
 * `window.Telegram.WebApp` появляется только внутри Телеграма (его создаёт
 * официальный telegram-web-app.js, подключённый в index.html). В обычном
 * браузере объекта нет — тогда `initData` пуст, и приложение решает, можно ли
 * работать в dev-режиме (см. `auth.ts`).
 *
 * Никаких токенов/подписей в localStorage: initData живёт в памяти страницы и
 * уходит только заголовком в запросах к своему API.
 */

export interface TelegramWebAppLike {
  initData?: string;
  ready?: () => void;
  expand?: () => void;
  colorScheme?: 'light' | 'dark';
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebAppLike };
  }
}

let initData = '';
let initialized = false;

/** Вызывается один раз до монтирования SPA. Возвращает initData (может быть ''). */
export function initTelegram(): string {
  if (initialized) {
    return initData;
  }
  initialized = true;

  const webApp = typeof window === 'undefined' ? undefined : window.Telegram?.WebApp;
  if (!webApp) {
    return initData;
  }

  // ready() — «страница готова, можно убирать спиннер»; expand() — на весь
  // экран. Вне Телеграма методов может не быть, поэтому вызовы необязательные.
  try {
    webApp.ready?.();
    webApp.expand?.();
  } catch {
    // Не критично: Mini App всё равно покажет экран доступа.
  }

  initData = typeof webApp.initData === 'string' ? webApp.initData.trim() : '';
  return initData;
}

export function telegramInitData(): string {
  return initData;
}
