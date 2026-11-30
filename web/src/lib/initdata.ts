/**
 * `initData` из URL-хэша Telegram Mini App.
 *
 * При открытии Mini App Телеграм кладёт подпись в хэш:
 *
 *   https://example.org/#tgWebAppData=<urlencoded initData>&tgWebAppVersion=...
 *
 * Это единственный источник `initData`, если официальный
 * `telegram-web-app.js` не загрузился (например, telegram.org недоступен).
 * Значение в хэше закодировано один раз через `encodeURIComponent`, поэтому и
 * декодируем его ровно один раз — повторный `decodeURIComponent` испортил бы
 * данные (а `%2F` внутри уже раскодированной строки сломал бы разбор).
 *
 * `+` не заменяем пробелом: это не `application/x-www-form-urlencoded` форма, а
 * `encodeURIComponent`, где пробел — `%20`, а `+` — `%2B`.
 *
 * Функция чистая: ни `window`, ни DOM, ни логирования — `initData` одноразовый
 * креденшл, его нельзя писать в консоль или хранилище. `null` — параметра нет
 * или он пустой/битый.
 */

/** Имя параметра хэша, в котором Телеграм передаёт подпись. */
export const INIT_DATA_HASH_KEY = 'tgWebAppData';

/**
 * Достаёт `initData` из хэша (можно передавать как `#...`, так и без решётки).
 *
 * Возвращает раскодированную строку как есть либо `null`, если параметра нет,
 * значение пустое или процентное кодирование битое.
 */
export function parseInitDataFromHash(hash: string): string | null {
  let raw = hash;
  if (raw.startsWith('#')) {
    raw = raw.slice(1);
  } else if (raw.startsWith('?')) {
    raw = raw.slice(1);
  }
  if (raw === '') {
    return null;
  }

  for (const pair of raw.split('&')) {
    if (pair === '') {
      continue;
    }
    const separator = pair.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    if (pair.slice(0, separator) !== INIT_DATA_HASH_KEY) {
      continue;
    }

    const value = pair.slice(separator + 1);
    if (value === '') {
      return null;
    }
    try {
      const decoded = decodeURIComponent(value);
      return decoded === '' ? null : decoded;
    } catch {
      // Битая процентная последовательность — не initData.
      return null;
    }
  }

  return null;
}
