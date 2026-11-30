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
