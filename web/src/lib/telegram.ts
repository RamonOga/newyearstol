/**
 * Telegram Mini App: единственный источник `initData`.
 *
 * Два пути, в порядке приоритета:
 *   1. `window.Telegram.WebApp` — объект создаёт официальный
 *      telegram-web-app.js, подключённый в index.html;
 *   2. `#tgWebAppData=<urlencoded initData>` в URL — Телеграм кладёт подпись
 *      туда при открытии Mini App.
 *
 * Второй путь обязателен: telegram.org в России недоступен, скрипт не
 * загружается, и без хэша приложение показывало «Откройте приложение из
 * Телеграма» вместо списков. Скрипт остаётся необязательным: страница работает
 * и при его таймауте/блокировке.
 *
 * Никаких токенов/подписей в localStorage: initData живёт в памяти страницы и
 * уходит только заголовком в запросах к своему API. В логи не пишется.
 */

import { parseInitDataFromHash } from './initdata';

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

  if (webApp) {
    // ready() — «страница готова, можно убирать спиннер»; expand() — на весь
    // экран. Вне Телеграма методов может не быть, поэтому проверяем явно:
    // молчаливое `?.` скрыло бы и отсутствие метода, и ошибку вызова.
    if (typeof webApp.ready === 'function') {
      try {
        webApp.ready();
      } catch {
        // Не критично: Mini App всё равно покажет экран доступа.
      }
    }
    if (typeof webApp.expand === 'function') {
      try {
        webApp.expand();
      } catch {
        // Не критично: размер окна — не условие работы.
      }
    }

    if (typeof webApp.initData === 'string') {
      initData = webApp.initData.trim();
    }
  }

  // Скрипт не загрузился (или Телеграм не заполнил WebApp.initData) — берём
  // подпись из хэша. Значение уже раскодировано один раз в parseInitDataFromHash.
  if (initData === '' && typeof window !== 'undefined') {
    initData = parseInitDataFromHash(window.location.hash) ?? '';
  }

  return initData;
}

export function telegramInitData(): string {
  return initData;
}
