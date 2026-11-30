import { telegramInitData } from './telegram';

/**
 * Два режима работы SPA:
 *   telegram — есть initData из window.Telegram.WebApp, шлём его заголовком;
 *   dev      — initData нет, но сборка дев-режима: шлём X-Stol-Dev-Id;
 *   none     — ни того, ни другого: показываем «Откройте приложение из Телеграма».
 *
 * Dev-заголовок только помогает клиенту; пускать или нет — решает сервер
 * (`STOL_DEV_AUTH=1` и allowlist). В прод-сборке ID пуст по умолчанию, поэтому
 * случайно дев-заголовок наружу не уедет.
 */
export type AuthMode = 'telegram' | 'dev' | 'none';

function devUserId(): string {
  const configured = import.meta.env.VITE_STOL_DEV_ID?.trim() ?? '';
  if (configured !== '') {
    return configured;
  }
  // `pnpm dev` (Vite dev-сервер) — удобный дефолт; прод-сборка сюда не попадает.
  return import.meta.env.DEV ? '1' : '';
}

export function authMode(): AuthMode {
  if (telegramInitData() !== '') {
    return 'telegram';
  }
  if (devUserId() !== '') {
    return 'dev';
  }
  return 'none';
}

/** Заголовки авторизации для общего fetch. Пустой объект — режима нет. */
export function authHeaders(): Record<string, string> {
  const initData = telegramInitData();
  if (initData !== '') {
    return { 'X-Telegram-Init-Data': initData };
  }

  const devId = devUserId();
  if (devId !== '') {
    return { 'X-Stol-Dev-Id': devId };
  }

  return {};
}

/** `user.id` из initData: чей это участник. `null` в режиме none/битых данных. */
function telegramUserId(initData: string): number | null {
  for (const pair of initData.split('&')) {
    const separator = pair.indexOf('=');
    if (separator <= 0 || pair.slice(0, separator) !== 'user') {
      continue;
    }
    try {
      const value = decodeURIComponent(pair.slice(separator + 1).replace(/\+/g, ' '));
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return null;
      }
      const id = (parsed as Record<string, unknown>).id;
      return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Telegram ID текущего пользователя — по нему SPA находит свою строку в
 * `members`, чтобы показать, какие комментарии можно удалить. В dev-режиме
 * берётся тот ID, который уходит заголовком. Ничего не сохраняется.
 */
export function currentTelegramUserId(): number | null {
  const initData = telegramInitData();
  if (initData !== '') {
    return telegramUserId(initData);
  }

  const devId = devUserId();
  if (devId === '') {
    return null;
  }
  const parsed = Number(devId);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}
