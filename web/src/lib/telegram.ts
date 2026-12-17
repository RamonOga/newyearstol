/**
 * Telegram Mini App: единственный источник `initData` и сигнал готовности.
 *
 * Два пути для `initData`, в порядке приоритета:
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
 * Готовность тоже не зависит от официального скрипта. Телеграм держит белый
 * экран загрузки, пока страница не пошлёт `web_app_ready`. Обычно это делает
 * `window.Telegram.WebApp.ready()`, но если телеграм-скрипт не загрузился,
 * `WebApp` нет и вызвать нечего — поэтому событие отправляется напрямую через
 * мост вебвью (`window.TelegramWebviewProxy.postEvent`), а для части клиентов
 * запасным путём через `window.external.notify`. Если же официальный `WebApp`
 * с методом `ready` есть, используется он: дубль события не нужен.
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

/** Мост вебвью, через который страница шлёт события в клиент Телеграма. */
export interface TelegramWebviewProxyLike {
  postEvent?: (method: string, payload: string) => void;
}

/** Запасной канал для части клиентов (например, старых вебвью). */
export interface TelegramExternalLike {
  notify?: (message: string) => void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebAppLike };
    TelegramWebviewProxy?: TelegramWebviewProxyLike;
    external?: TelegramExternalLike;
  }
}

let initData = '';
let initialized = false;

/**
 * Отправляет одно событие готовности через доступный мост.
 *
 * Порядок каналов: `TelegramWebviewProxy.postEvent(method, '')` — основной
 * формат Телеграма; если моста нет (или он упал), пробуем
 * `window.external.notify` с JSON `{eventType, eventData}`. Ошибки любого
 * канала глушатся: недоступный мост не должен ломать страницу.
 */
function postWebAppEvent(method: string): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const proxy = window.TelegramWebviewProxy;
    if (proxy && typeof proxy.postEvent === 'function') {
      proxy.postEvent(method, '');
      return;
    }
  } catch {
    // Мост упал — пробуем запасной канал ниже.
  }

  try {
    const external = window.external;
    if (external && typeof external.notify === 'function') {
      external.notify(JSON.stringify({ eventType: method, eventData: '' }));
    }
  } catch {
    // Не критично: событие — подсказка клиенту, страница работает и без неё.
  }
}

/**
 * Сообщает клиенту, что страница готова, минуя официальный скрипт:
 * `web_app_ready` и `web_app_expand` через мост вебвью.
 *
 * Вызывается из `initTelegram` один раз (там же защита от повторного вызова).
 * Экспортируется для тестов и как явная точка входа; `initData` не трогает.
 */
export function notifyWebAppBridge(): void {
  postWebAppEvent('web_app_ready');
  postWebAppEvent('web_app_expand');
}

/** Вызывается один раз до монтирования SPA. Возвращает initData (может быть ''). */
export function initTelegram(): string {
  if (initialized) {
    return initData;
  }
  initialized = true;

  const webApp = typeof window === 'undefined' ? undefined : window.Telegram?.WebApp;

  // Сначала — подпись: из WebApp, иначе из хэша. Значение уже раскодировано
  // один раз в parseInitDataFromHash.
  if (webApp && typeof webApp.initData === 'string') {
    initData = webApp.initData.trim();
  }
  if (initData === '' && typeof window !== 'undefined') {
    initData = parseInitDataFromHash(window.location.hash) ?? '';
  }

  // Затем — готовность. Если официальный скрипт загрузился и умеет ready(),
  // используем его (он сам пошлёт нужное событие); иначе шлём через мост.
  if (webApp && typeof webApp.ready === 'function') {
    // ready() — «страница готова, можно убирать спиннер»; expand() — на весь
    // экран. Вне Телеграма методов может не быть, поэтому проверяем явно:
    // молчаливое `?.` скрыло бы и отсутствие метода, и ошибку вызова.
    try {
      webApp.ready();
    } catch {
      // Не критично: Mini App всё равно покажет экран доступа.
    }
    if (typeof webApp.expand === 'function') {
      try {
        webApp.expand();
      } catch {
        // Не критично: размер окна — не условие работы.
      }
    }
  } else {
    notifyWebAppBridge();
  }

  return initData;
}

export function telegramInitData(): string {
  return initData;
}
