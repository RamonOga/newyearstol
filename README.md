# Стол — этап 1: два списка

Планирование праздничного стола: **блюда** и **продукты** двумя списками,
связь многие-ко-многим, обновление без перезагрузки страницы. Бэкенд и SPA
живут в одном процессе: Fastify отдаёт JSON API и собранную статику.
Авторизации, бота и деплоя здесь нет — это следующие этапы `PLAN.md`.

## Стек

| Что | Выбор |
|---|---|
| Runtime | Node.js 22.23.4, pnpm 11.7.0 |
| Язык | TypeScript 5.9, `strict: true` |
| Модули | **ESM** (`"type": "module"`, `module`/`moduleResolution`: `NodeNext`; в импортах явные `.js`) |
| HTTP | Fastify 5 + `@fastify/static` |
| БД | SQLite через `better-sqlite3` |
| SPA | Vite 8 + Svelte 5 + TypeScript (без UI-китов) |
| Тесты | Vitest 3 (`app.inject`, без реального порта) |

## Команды

```bash
cd projects/stol/app
pnpm install       # один раз
pnpm build         # tsc -> dist/
pnpm build:web     # Vite -> dist/web/ (SPA)
pnpm build:all     # build + build:web
pnpm test          # vitest run
pnpm start         # node dist/server.js, нужны build и build:web
pnpm dev           # API + Vite одним процессом (см. ниже)
```

`pnpm start` ничего не собирает сам: сначала `pnpm build && pnpm build:web`.

### Dev-режим

`pnpm dev` поднимает два процесса:

* Fastify — `http://127.0.0.1:9001` (tsx watch, перезапуск при правке `src/`);
* Vite — `http://127.0.0.1:5173`, проксирует `/api` на `http://127.0.0.1:9001`.

Порт API для прокси берётся из `STOL_PORT` (по умолчанию 9001). Отдельно:
`pnpm dev:api` и `pnpm dev:web`. Ctrl+C в `pnpm dev` гасит оба процесса.

### Прод-режим

```bash
pnpm build && pnpm build:web && pnpm start
curl -s localhost:9001/          # HTML SPA
curl -s localhost:9001/api/state # JSON
```

Fastify отдаёт `dist/web` с корня `/` (`index.html`), навигационные GET с
`Accept: text/html` получают `index.html` (задел под клиентские маршруты).
Неизвестный `/api/*` всегда JSON `404`, а не HTML. Если `dist/web` не собран,
API работает, а `/` отвечает `404`.

## API

Все ответы — `application/json`. Успех — **прямой объект** (без обёртки
`{data}`); ошибка — объект с единственным полем `error`:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "title: ожидается непустая строка" } }
```

| Метод | Путь | Успех | Тело / поля |
|---|---|---|---|
| `GET` | `/api/state` | `200` → `{members, dishes, products, links}` | — |
| `POST` | `/api/dishes` | `201` → блюдо | `title, category, cookId, status, portions, note` |
| `PATCH` | `/api/dishes/:id` | `200` → блюдо | любое подмножество полей |
| `DELETE` | `/api/dishes/:id` | `204`, тело пустое | — |
| `POST` | `/api/products` | `201` → продукт | `title, qty, unit, category, buyerId, status, note` |
| `PATCH` | `/api/products/:id` | `200` → продукт | любое подмножество полей |
| `DELETE` | `/api/products/:id` | `204`, тело пустое | — |
| `POST` | `/api/links` | `201` — создана, `200` — уже была | `{dishId, productId}` |
| `DELETE` | `/api/links` | `204`, тело пустое | `{dishId, productId}` в теле **или** query |

Примеры:

```bash
curl -s -X POST localhost:9001/api/dishes \
  -H 'content-type: application/json' \
  -d '{"title":"Оливье","category":"салаты","cookId":1,"status":"agreed","portions":6,"note":""}'

curl -s -X PATCH localhost:9001/api/dishes/1 \
  -H 'content-type: application/json' -d '{"status":"cooking"}'

curl -s -X POST localhost:9001/api/links \
  -H 'content-type: application/json' -d '{"dishId":1,"productId":3}'

curl -s -X DELETE localhost:9001/api/links \
  -H 'content-type: application/json' -d '{"dishId":1,"productId":3}'

curl -s -X DELETE 'localhost:9001/api/links?dishId=1&productId=3'
```

`POST /api/links` идемпотентен: повтор возвращает `200` и не создаёт дубль
(`ON CONFLICT DO NOTHING`). `DELETE /api/links` идемпотентным **не** сделан:
повторное удаление уже отсутствующей связи → `404` (единое правило для
удаления несуществующего ресурса).

### Коды и решения по 400/404

| Ситуация | Ответ |
|---|---|
| пустой/пробельный `title`, неверный статус, `qty < 0`, `portions < 1`, нечисловой id | `400 VALIDATION_ERROR` |
| неизвестный `cookId`/`buyerId` в теле блюда/продукта | `400 VALIDATION_ERROR` |
| неизвестный `dishId`/`productId` в `/api/links` | `404 NOT_FOUND` |
| `PATCH`/`DELETE` несуществующего блюда/продукта | `404 NOT_FOUND` |
| `DELETE /api/links` для несуществующей пары | `404 NOT_FOUND` |
| битый JSON | `400 INVALID_JSON` |
| не `application/json` на POST/PATCH | `415 UNSUPPORTED_MEDIA_TYPE` |
| неизвестный маршрут | `404 NOT_FOUND` |
| непредвиденная ошибка | `500 INTERNAL_ERROR` (без внутренностей) |

Почему так: неизвестный `cookId`/`buyerId` — это плохое значение **поля тела**,
поэтому `400`; неизвестный id в `/api/links` — ссылка на **несуществующий
ресурс**, поэтому `404`. Решение зафиксировано здесь, чтобы не менять его от
эндпоинта к эндпоинту.

Правила валидации:

* `title` — строка; ведущие/хвостовые пробелы срезаются; пустая → `400`.
* `status` — только `idea|agreed|cooking|done` (блюдо) и
  `need|in_cart|bought` (продукт).
* `qty` — конечное число `≥ 0` (ноль разрешён: «соль по вкусу»).
* `portions` — целое `≥ 1`; `category`/`unit`/`note` — строки.
* `cookId`/`buyerId` — целое `≥ 1` или `null` (снять назначение).
* неизвестные поля в JSON игнорируются; `PATCH` без известных полей → `400`.
* id в пути — целое `≥ 1`; `abc` → `400`, отсутствующий числовой id → `404`.

Удаление блюда/продукта в одной транзакции чистит `dish_product` и удаляет
строку (плюс в схеме есть `FOREIGN KEY ... ON DELETE CASCADE`). Висячих связей
не остаётся — это закреплено тестом.

## SPA

* два таба — «Блюда» / «Продукты», счётчики;
* списки сгруппированы по категории (пустая категория — «Без категории»);
* создание и редактирование — модальная форма, без перезагрузки;
* статус переключается нажатием на чип по кругу:
  `idea → agreed → cooking → done`, `need → in_cart → bought`;
* удаление — с подтверждением;
* у продукта видно «Для блюд: …», привязка/отвязка блюда — там же;
* пустые состояния с подсказкой («Пока пусто — добавьте первое блюдо»);
* mobile-first, тёмная тема, одна колонка на телефоне и две на широком экране;
* опрос `/api/state` раз в 3 секунды (реалтайма нет по `DECISIONS.md`).

## Сервер

По умолчанию — только `127.0.0.1:9001`. Loopback обязателен: приложение стоит
за edge-прокси, наружу само не смотрит.

| Переменная | По умолчанию | Смысл |
|---|---|---|
| `STOL_HOST` | `127.0.0.1` | `127.0.0.1`, `localhost` или `::1`; иначе процесс завершится с ошибкой |
| `STOL_PORT` | `9001` | целое 1–65535; также цель прокси Vite в dev |
| `STOL_DB` | `./data/stol.db` | путь к файлу SQLite; каталог создаётся при старте, `:memory:` тоже поддерживается |
| `STOL_SEED` | включён | `STOL_SEED=0` — не засевать БД |

Seed идемпотентен: наполняет только пустую БД (проверка по `members`), повторный
запуск дублей не добавляет. Данные: 2 члена семьи, 2 блюда, 3 продукта, 1 связь.

## Схема

```
members(id, tg_user_id NULL, name)
dishes(id, title, category, cook_id, status, portions, note)
products(id, title, qty, unit, category, buyer_id, status, note)
dish_product(dish_id, product_id)
comments(id, target_type, target_id, member_id, text, created_at)
```

`event_id` намеренно нет: праздник пока один. Версия схемы — `PRAGMA
user_version`; миграция идемпотентна. **Версия 2** разрешает `qty = 0`
(в v1 было `qty > 0`); существующая БД v1 пересобирает таблицу `products` с
сохранением id, данных и связей `dish_product`.

## Структура

```
src/db.ts                открытие БД, миграции v1→v2, seed
src/model.ts             DTO и чтение состояния
src/validation.ts        ApiError и ручные проверки полей
src/app.ts               сборка Fastify, маршруты, статика, формат ошибок
src/server.ts            listen + loopback-guard
src/routes/state.ts      GET /api/state
src/routes/dishes.ts     POST/PATCH/DELETE /api/dishes
src/routes/products.ts   POST/PATCH/DELETE /api/products
src/routes/links.ts      POST/DELETE /api/links
web/                     Svelte SPA (index.html, src/, svelte.config.js)
vite.config.ts           root=web, outDir=dist/web, proxy /api → 9001
scripts/dev.mjs          pnpm dev: tsx watch + vite
test/                    vitest: API через inject, БД во временных каталогах
```

## Тесты

36 тестов в 7 файлах: `state`, `dishes`, `products`, `links`, `db` (миграции,
seed, CHECK), `persistence` (данные переживают переоткрытие SQLite) и `static`
(SPA и JSON-404 для `/api`). SPA в браузере тестами не покрыта — браузера в
окружении разработки нет; это проверяет владелец.

Тесты используют `mkdtemp` в `os.tmpdir()` и не создают `data/` в проекте.

## Про pnpm

`pnpm-workspace.yaml` задаёт `storeDir: .pnpm-store` и `allowBuilds` для
`better-sqlite3`/`esbuild`. Это нужно из-за песочницы, где глобальный store
`~/.local/share/pnpm` смонтирован только для чтения: иначе `pnpm install` падает
на install-скриптах. Store и `node_modules` — в `.gitignore`; на обычной машине
`storeDir` можно убрать.
