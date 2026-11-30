import { describe, expect, it } from 'vitest';
import { parseInitDataFromHash } from '../web/src/lib/initdata';

/**
 * Разбор `#tgWebAppData=<urlencoded initData>` — источник подписи, когда
 * официальный telegram-web-app.js не загрузился (telegram.org недоступен).
 *
 * Тесты чистые, без DOM: значение хэша — обычная строка.
 */

/** Пример `initData` до кодирования — как его отдаёт `WebApp.initData`. */
const INIT_DATA =
  'query_id=AAH-test-query-id&user=%7B%22id%22%3A1001%2C%22first_name%22%3A%22Тест%22%7D' +
  '&auth_date=1796000000&hash=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/** Хэш в том виде, в каком его кладёт Телеграм: значение закодировано целиком. */
const ENCODED_HASH = `#tgWebAppData=${encodeURIComponent(INIT_DATA)}&tgWebAppVersion=8.0&tgWebAppPlatform=web`;

describe('parseInitDataFromHash', () => {
  it('достаёт initData из обычного хэша Mini App', () => {
    expect(parseInitDataFromHash(ENCODED_HASH)).toBe(INIT_DATA);
  });

  it('принимает хэш без ведущей решётки', () => {
    expect(parseInitDataFromHash(ENCODED_HASH.slice(1))).toBe(INIT_DATA);
  });

  it('раскодирует %2F, %3D и юникод ровно один раз', () => {
    const inner = 'query_id=a/b=c&user={"first_name":"Тест"}';
    const hash = `#tgWebAppVersion=8.0&tgWebAppData=${encodeURIComponent(inner)}&tgWebAppPlatform=web`;

    expect(hash).toContain('%2F');
    expect(hash).toContain('%3D');
    expect(parseInitDataFromHash(hash)).toBe(inner);
  });

  it('не раскодирует повторно: %252F остаётся %2F', () => {
    expect(parseInitDataFromHash('#tgWebAppData=hash%252Fvalue')).toBe('hash%2Fvalue');
  });

  it('не превращает + в пробел (encodeURIComponent, а не form-urlencoded)', () => {
    expect(parseInitDataFromHash('#tgWebAppData=a%2Bb')).toBe('a+b');
    expect(parseInitDataFromHash('#tgWebAppData=a+b')).toBe('a+b');
  });

  it('возвращает null, если параметра нет', () => {
    expect(parseInitDataFromHash('#tgWebAppVersion=8.0&tgWebAppPlatform=web')).toBeNull();
  });

  it('возвращает null на пустом хэше', () => {
    expect(parseInitDataFromHash('')).toBeNull();
    expect(parseInitDataFromHash('#')).toBeNull();
  });

  it('возвращает null на мусоре', () => {
    expect(parseInitDataFromHash('не-хэш')).toBeNull();
    expect(parseInitDataFromHash('#tgWebAppData')).toBeNull();
    expect(parseInitDataFromHash('#tgWebAppData=')).toBeNull();
    expect(parseInitDataFromHash('#tgWebAppData=%E0%A4%A')).toBeNull();
    expect(parseInitDataFromHash('#&&&')).toBeNull();
  });

  it('пропускает чужие параметры и находит tgWebAppData в любом месте', () => {
    expect(parseInitDataFromHash('#foo=bar&tgWebAppData=query_id%3D1&baz=qux')).toBe('query_id=1');
  });

  it('не путает похожие имена параметров', () => {
    expect(parseInitDataFromHash('#tgWebAppDataX=query_id%3D1')).toBeNull();
    expect(parseInitDataFromHash('#xtgWebAppData=query_id%3D1')).toBeNull();
  });
});
