# Стол — этап 0 (каркас)

Бэкенд планирования праздничного стола: два списка — блюда и продукты, связь
многие-ко-многим, комментарии в схеме (API появится на этапе 3). UI, авторизации,
бота и деплоя здесь нет — это этап 0 `PLAN.md`.

## Стек

| Что | Выбор |
|---|---|
| Runtime | Node.js 22.23.4, pnpm 11.7.0 |
| Язык | TypeScript 5.9, `strict: true` |
| Модули | **ESM** (`"type": "module"`, `module`/`moduleResolution`: `NodeNext`; в импортах явные `.js`) |
| HTTP | Fastify 5 |
| БД | SQLite через `better-sqlite3` |
| Тесты | Vitest 3 (`app.inject`, без реального порта) |

## Команды

```bash
cd projects/stol/app
pnpm install       # один раз
pnpm build         # tsc -> dist/
pnpm test          # vitest run
pnpm start         # node dist/server.js, нужен build
pnpm dev           # tsx watch src/server.ts, без сборки
```

`pnpm start` не собирает проект сам: сначала `pnpm build`.

## Сервер

По умолчанию — только `127.0.0.1:9001`. Loopback обязателен: приложение стоит
за edge-прокси, наружу само не смотрит.

| Переменная | По умолчанию | Смысл |
|---|---|---|
| `STOL_HOST` | `127.0.0.1` | `127.0.0.1`, `localhost` или `::1`; иначе процесс завершится с ошибкой |
| `STOL_PORT` | `9001` | целое 1–65535 |
| `STOL_DB` | `./data/stol.db` | путь к файлу SQLite; каталог создаётся при старте, `:memory:` тоже поддерживается |
| `STOL_SEED` | включён | `STOL_SEED=0` — не засевать БД |

Seed идемпотентен: наполняет только пустую БД (проверка по `members`), повторный
запуск дублей не добавляет. Данные: 2 члена семьи, 2 блюда, 3 продукта, 1 связь.

## API

`GET /api/state` → `200 application/json`:

```json
{
  "members":  [{ "id": 1, "tgUserId": null, "name": "Аня" }],
  "dishes":   [{ "id": 1, "title": "Оливье", "category": "салаты", "cookId": 1, "status": "agreed", "portions": 6, "note": "…" }],
  "products": [{ "id": 1, "title": "Картофель", "qty": 2, "unit": "кг", "category": "овощи", "buyerId": 1, "status": "need", "note": "" }],
  "links":    [{ "dishId": 1, "productId": 3 }]
}
```

Ответ не кэшируется (`cache-control: no-store`): реалтайма нет, клиент опрашивает
endpoint раз в 3 секунды.

## Схема

Ровно по `AGENTS.md`. `event_id` намеренно нет: праздник пока один.

```
members(id, tg_user_id NULL, name)
dishes(id, title, category, cook_id, status, portions, note)
products(id, title, qty, unit, category, buyer_id, status, note)
dish_product(dish_id, product_id)
comments(id, target_type, target_id, member_id, text, created_at)
```

Статусы блюда: `idea → agreed → cooking → done`; продукта: `need → in_cart →
bought`. Оба набора закреплены `CHECK`-ограничениями. Версия схемы — в
`PRAGMA user_version`; миграция идемпотентна.

## Структура

```
src/db.ts             открытие БД, миграция, seed
src/app.ts            сборка Fastify без listen (для inject)
src/server.ts         только listen + loopback-guard
src/routes/state.ts   GET /api/state
test/                 vitest: API через inject и БД во временных каталогах
```

Тесты используют `mkdtemp` в `os.tmpdir()` и не создают `data/` в проекте.

## Про pnpm

`pnpm-workspace.yaml` задаёт `storeDir: .pnpm-store` и `allowBuilds` для
`better-sqlite3`/`esbuild`. Это нужно из-за песочницы, где глобальный store
`~/.local/share/pnpm` смонтирован только для чтения: иначе `pnpm install` падает
на install-скриптах. Store и `node_modules` — в `.gitignore`; на обычной машине
`storeDir` можно убрать.
