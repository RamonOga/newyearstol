# Стол — этапы 1–3: два списка, доступ по Telegram, участники и комментарии

Планирование праздничного стола: **блюда** и **продукты** двумя списками,
связь многие-ко-многим, тред комментариев у каждого пункта, обновление без
перезагрузки страницы. Бэкенд и SPA живут в одном процессе: Fastify отдаёт
JSON API и собранную статику.

Доступ — только Telegram Mini App: каждый `/api/*` требует валидной подписи
`initData` (HMAC-SHA256 по токену бота) и ID из allowlist. Без токена и списка
приложение всё равно стартует, но отвечает `401` (fail-closed). Бота здесь нет
— это следующий этап `PLAN.md`; деплой в контейнере описан ниже.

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

Чтобы SPA в dev-режиме получила доступ, поднимите API с
`STOL_DEV_AUTH=1` и `STOL_ALLOWED_IDS` (см. «Доступ»): без них Mini App
покажет «Нет доступа» — это ожидаемо и есть fail-closed.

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

### Деплой в контейнере (этап 2c)

Образ собирается **из исходников на хосте**: `Dockerfile` — multi-stage
`node:22-bookworm-slim`, в builder ставятся `python3 make g++` для
`better-sqlite3`, выполняются `pnpm install --frozen-lockfile`, `pnpm build`,
`pnpm build:web`, затем `pnpm prune --prod`. Runtime — slim без компилятора,
в него копируются только prod-`node_modules`, `dist` и `package.json`.

Раскладка на server33 (`/opt/stol`):

```
/opt/stol/src/           исходники (без node_modules, dist, data, .git, .pnpm-store)
/opt/stol/data/          SQLite, владелец user33
/opt/stol/.env           STOL_BOT_TOKEN=/STOL_ALLOWED_IDS= (600, user33)
/opt/stol/docker-compose.yml
```

`docker-compose.yml` (канонический — `deploy/docker-compose.yml`) публикует
порт **только** как `127.0.0.1:9001:9001`, ограничивает память `256m` и
ротацию логов `10m × 3`. TLS и внешний вход — на edge
(`sites/stol.caddy` → `127.0.0.1:9001`).

**Почему контейнер слушает `0.0.0.0`, хотя приложение запрещает не-loopback.**
Внутри контейнера `127.0.0.1` — это его собственный сетевой namespace:
опубликованный порт до такого сокета не доходит. Поэтому для контейнера есть
явный режим из двух переменных:

* `STOL_BIND_ANY=1` — разрешить слушать `0.0.0.0` (значение по умолчанию —
  `127.0.0.1`, всё остальное по-прежнему ошибка);
* `STOL_TRUST_PROXY=1` — доверять `X-Forwarded-For` от edge (иначе в логах
  отказов будет IP docker-proxy, а не клиента). **Обязателен вместе с
  `STOL_BIND_ANY`**: одна переменная режим не включает.

Наружу порт при этом не открывается — его публикует compose только на
`127.0.0.1`, а `ss` на хосте показывает `127.0.0.1:9001`. Проверить это
приложение само не может, поэтому режим включается явно и только для
контейнера; на голом хосте по-прежнему работает `pnpm start` на loopback.

```bash
# на хосте, из /opt/stol
docker compose up -d --build
docker compose ps
curl -s localhost:9001/health        # 200
curl -s localhost:9001/api/state     # 401 без подписи
```

## API

Все ответы — `application/json`. Успех — **прямой объект** (без обёртки
`{data}`); ошибка — объект с единственным полем `error`:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "title: ожидается непустая строка" } }
```

| Метод | Путь | Успех | Тело / поля |
|---|---|---|---|
| `GET` | `/health` | `200` → `{status:"ok"}` | публичный, без авторизации |
| `GET` | `/api/state` | `200` → `{members, dishes, products, links, comments}` | — |
| `POST` | `/api/dishes` | `201` → блюдо | `title, category, cookId, status, portions, note` |
| `PATCH` | `/api/dishes/:id` | `200` → блюдо | любое подмножество полей |
| `DELETE` | `/api/dishes/:id` | `204`, тело пустое | — |
| `POST` | `/api/products` | `201` → продукт | `title, qty, unit, category, buyerId, status, note` |
| `PATCH` | `/api/products/:id` | `200` → продукт | любое подмножество полей |
| `DELETE` | `/api/products/:id` | `204`, тело пустое | — |
| `POST` | `/api/links` | `201` — создана, `200` — уже была | `{dishId, productId}` |
| `DELETE` | `/api/links` | `204`, тело пустое | `{dishId, productId}` в теле **или** query |
| `POST` | `/api/comments` | `201` → комментарий | `{targetType:"dish"\|"product", targetId, text}` |
| `DELETE` | `/api/comments/:id` | `204`, тело пустое | только автор комментария |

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
| пустой/пробельный `text`, `text` длиннее 500, неизвестный `targetType`, плохой `targetId` | `400 VALIDATION_ERROR` |
| несуществующий `targetId` (блюдо/продукт) | `404 NOT_FOUND` |
| `DELETE /api/comments/:id` чужого или несуществующего | `404 NOT_FOUND` (неразличимы) |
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
* `text` комментария — строка; пробелы по краям срезаются; пустая → `400`,
  длиннее 500 символов → `400`.
* `targetType` — только `dish|product`; `targetId` — существующее блюдо/продукт,
  иначе `404`.
* автор комментария — **всегда** участник из `initData`, поле `memberId` в теле
  игнорируется: иначе можно было бы подписаться чужим именем.
* `DELETE /api/comments/:id` удаляет только свой комментарий; чужой и
  несуществующий снаружи неразличимы (тот же `404` и то же тело).

Удаление блюда/продукта в одной транзакции чистит `dish_product`, комментарии
этой цели (`comments` полиморфны, внешнего ключа у них нет) и удаляет строку
(плюс в схеме есть `FOREIGN KEY ... ON DELETE CASCADE`). Висячих связей и
комментариев не остаётся — это закреплено тестами.

## Доступ (этап 2b)

Защищён **весь** `/api/*`: и чтение, и запись, включая несуществующие
`/api/...` (без подписи они отвечают `401`, а не `404`, — наружу не видно,
какие маршруты есть). Публичны только статика SPA (`/`, `/assets/*`) и
`GET /health` — иначе Mini App не загрузится и не сможет показать экран
«нет доступа».

### Участники из Telegram (этап 3)

Отдельной регистрации нет: при первом же аутентифицированном запросе строка в
`members` создаётся по `tg_user_id`, имя — `user.first_name` + `user.last_name`
из `initData` (пробелы обрезаны и сжаты). Повторный запрос дубля не создаёт, а
пишет в БД только при смене имени. Поэтому участники сразу видны в
`/api/state`, и поля «кто готовит» / «кто покупает» работают. Уникальность
держит частичный индекс `idx_members_tg_user_id` (NULL — seed-участники — не
конфликтуют).

### Проверка initData

Алгоритм ровно как у Telegram:

```
secret_key     = HMAC_SHA256(key="WebAppData", message=bot_token)
data_check_str = все поля initData, кроме hash:
                 отсортированы по имени, склеены "\n" как key=value
hash           = HMAC_SHA256(key=secret_key, message=data_check_str)
```

Сравнение хэша — **constant-time** (`crypto.timingSafeEqual` над 32 байтами;
длина 64 hex проверяется заранее, потому что `timingSafeEqual` требует
одинаковых буферов, а длина — не секрет). Значения полей URL-декодируются,
дубли ключей отвергаются: неоднозначность в разборе — это возможность
подмены поля.

Дальше:

* `auth_date` — unix-время, старше **24 часов** → `401`. Часы читаются в
  одном месте (`AuthConfig.now`), поэтому тест подставляет фиксированное
  время и не зависит от момента запуска.
* `user.id` должен быть в allowlist `STOL_ALLOWED_IDS` (числа через запятую).
  **Пустой список = не пускать никого**, а не «пускать всех».
* Нет `STOL_BOT_TOKEN` — проверить подпись нечем, значит `401`. Это и есть
  fail-closed: сервис стартует, SPA отдаётся, `/api/*` закрыт.

### Почему заголовок, а не query

`initData` передаётся заголовком **`X-Telegram-Init-Data`**, а не
`?initData=...`. Причины:

* query целиком попадает в access-логи Fastify/edge и в `Referer` при
  переходах — подпись, пусть и короткоживущая, осела бы в текстовых логах
  и в истории браузера;
* query кэшируется прокси и может попасть в закладки/шаринг ссылки;
* заголовок не участвует в кэшировании и не требует экранирования.

Цена: при открытии ссылки не из Телеграма подписи нет вовсе — это и нужно,
Mini App получает `initData` от клиента.

### Ошибки

Любой отказ — `401` с тем же форматом, что у остальных ошибок:

```json
{ "error": { "code": "UNAUTHORIZED", "message": "Нет доступа" } }
```

Наружу **не различаются** «плохая подпись», «старый auth_date» и «ID не в
списке»: ответ побайтово одинаковый (это закреплено тестом). Детали
(`bad-hash`, `stale-auth-date`, `not-allowed`, `dev-disabled`, …) пишутся
только в серверный лог.

### Dev-режим

Для локальной разработки без Телеграма: `STOL_DEV_AUTH=1` разрешает
заголовок **`X-Stol-Dev-Id: <число>`**. Он заменяет только проверку подписи;
allowlist действует и здесь — иначе dev-режим был бы дырой «пускать всех».
По умолчанию режим **выключен**: без `STOL_DEV_AUTH=1` заголовок игнорируется
и даёт `401` (проверено тестом).

```bash
STOL_DEV_AUTH=1 STOL_ALLOWED_IDS=1 pnpm dev
```

`pnpm dev` по умолчанию шлёт `X-Stol-Dev-Id: 1`; другой ID —
`VITE_STOL_DEV_ID=<id>` (и тот же ID должен быть в allowlist). Если в сборке
ID не задан, дев-заголовок не отправляется вовсе.

## SPA

* два таба — «Блюда» / «Продукты», счётчики;
* списки сгруппированы по категории (пустая категория — «Без категории»);
* создание и редактирование — модальная форма, без перезагрузки;
* статус переключается нажатием на чип по кругу:
  `idea → agreed → cooking → done`, `need → in_cart → bought`;
* удаление — с подтверждением;
* под блюдом и продуктом — тред комментариев: автор, время, текст, поле
  «Написать комментарий…»; удалить можно только свой комментарий;
* тред обновляется вместе с состоянием (тот же опрос раз в 3 секунды);
  текст поля живёт в памяти компонента, в `localStorage` ничего не пишется;
* у продукта видно «Для блюд: …», привязка/отвязка блюда — там же;
* пустые состояния с подсказкой («Пока пусто — добавьте первое блюдо»);
* mobile-first, тёмная тема, одна колонка на телефоне и две на широком экране;
* опрос `/api/state` раз в 3 секунды (реалтайма нет по `DECISIONS.md`).

### Режимы доступа в SPA

При старте `main.ts` берёт `initData` из `window.Telegram?.WebApp` или из
`#tgWebAppData`, затем сообщает клиенту о готовности. Если официальный скрипт
загрузился и у `WebApp` есть `ready()`, вызываются его `ready()`/`expand()`;
иначе `web_app_ready` и `web_app_expand` отправляются напрямую через мост
вебвью — `window.TelegramWebviewProxy.postEvent(method, '')`, а при его
отсутствии через `window.external.notify(JSON.stringify({eventType, eventData}))`.
События уходят один раз при инициализации, ошибки моста глушатся. Дальше
возможны три состояния:

| Режим | Когда | Что шлёт |
|---|---|---|
| `telegram` | есть `initData` | `X-Telegram-Init-Data` в каждом запросе |
| `dev` | `initData` пуст, но сборка дев-режима (`import.meta.env.DEV` или задан `VITE_STOL_DEV_ID`) | `X-Stol-Dev-Id` |
| `none` | ни того, ни другого | запросов нет, экран «Откройте приложение из Телеграма» |

Ответ `401` показывает отдельный экран **«Нет доступа»** с просьбой добавить
ID в allowlist, а не пустой список и не техническую ошибку. Никаких токенов и
подписей в `localStorage`: `initData` живёт в памяти страницы.

`index.html` подключает официальный `telegram-web-app.js` асинхронно, но
страница от него **не зависит**: без скрипта `initData` берётся из хэша, а
событие готовности уходит через мост вебвью. Вне Телеграма скрипт бесполезен,
но безвреден: приложение покажет экран «откройте из Телеграма».

Реальный Телеграм **не проверялся** (задача была локальной): подпись,
которую присылает настоящий клиент, проверится только на деплое, когда
владелец откроет Mini App кнопкой из группы.

## Сервер

По умолчанию — только `127.0.0.1:9001`. Loopback обязателен: приложение стоит
за edge-прокси, наружу само не смотрит. Исключение — контейнер, где адрес
`0.0.0.0` включается только парой `STOL_BIND_ANY=1` + `STOL_TRUST_PROXY=1`,
а наружу порт всё равно публикуется на `127.0.0.1`.

| Переменная | По умолчанию | Смысл |
|---|---|---|
| `STOL_HOST` | `127.0.0.1` | `127.0.0.1`, `localhost` или `::1`; иначе процесс завершится с ошибкой. В контейнерном режиме не задаётся |
| `STOL_BIND_ANY` | выключен | ровно `1` — разрешить `0.0.0.0`; **только вместе с `STOL_TRUST_PROXY=1`**, только в контейнере (см. «Деплой в контейнере») |
| `STOL_TRUST_PROXY` | выключен | ровно `1` — доверять `X-Forwarded-For` от edge (реальный IP клиента в логах); обязателен для `STOL_BIND_ANY` |
| `STOL_PORT` | `9001` | целое 1–65535; также цель прокси Vite в dev |
| `STOL_DB` | `./data/stol.db` | путь к файлу SQLite; каталог создаётся при старте, `:memory:` тоже поддерживается |
| `STOL_SEED` | включён | `STOL_SEED=0` — не засевать БД |
| `STOL_BOT_TOKEN` | нет | токен бота; нет — `/api/*` закрыт (`401`). В репозиторий не попадает, только `.env` на хосте (600) |
| `STOL_ALLOWED_IDS` | пусто | Telegram ID через запятую; пусто — не пускать никого |
| `STOL_DEV_AUTH` | выключен | ровно `1` — разрешить `X-Stol-Dev-Id`, остальное — выключено |

Сборка SPA: `VITE_STOL_DEV_ID` (только на этапе `pnpm build:web`) задаёт ID для
dev-заголовка в **прод**-сборке; в `pnpm dev` по умолчанию `1`. Прод-сборка без
переменной дев-заголовков не шлёт.

Пустой токен или пустой allowlist не мешают старту: в лог уходит `warn`, а
все `/api/*` отвечают `401`. Значения токена и ID в лог не печатаются.

Сам процесс `.env` не читает: на хосте переменные передаёт systemd
(`EnvironmentFile=/opt/stol/.env`, режим 600) или compose. Это этап 2c.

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
сохранением id, данных и связей `dish_product`. **Версия 3** добавляет
частичный уникальный индекс `idx_members_tg_user_id ON members(tg_user_id)
WHERE tg_user_id IS NOT NULL` — таблица `members` не пересобирается, данные
не трогаются.

## Структура

```
src/db.ts                открытие БД, миграции v1→v3, seed
src/model.ts             DTO и чтение состояния (включая комментарии)
src/validation.ts        ApiError и ручные проверки полей
src/auth.ts              initData: HMAC-SHA256, auth_date, allowlist, dev-режим, имя
src/members.ts           идемпотентный upsert участника по tg_user_id
src/config.ts            listen: loopback или контейнерный 0.0.0.0 (два env-флага)
src/app.ts               сборка Fastify, авторизация /api, upsert участника, маршруты
src/server.ts            listen + loopback-guard + env авторизации
src/routes/health.ts     GET /health (публичный)
src/routes/state.ts      GET /api/state
src/routes/dishes.ts     POST/PATCH/DELETE /api/dishes (+ каскад комментариев)
src/routes/products.ts   POST/PATCH/DELETE /api/products (+ каскад комментариев)
src/routes/links.ts      POST/DELETE /api/links
src/routes/comments.ts   POST/DELETE /api/comments (автор — из подписи)
web/                     Svelte SPA (index.html, src/, svelte.config.js)
web/src/components/CommentThread.svelte  тред: автор, время, текст, «Написать»
web/src/lib/telegram.ts  initData (WebApp/хэш), ready через WebApp или мост вебвью
web/src/lib/auth.ts      режим SPA: initData, dev-заголовок или экран
vite.config.ts           root=web, outDir=dist/web, proxy /api → 9001
scripts/dev.mjs          pnpm dev: tsx watch + vite
Dockerfile               multi-stage: builder с тулингом + slim runtime
deploy/docker-compose.yml  канонический compose для /opt/stol (loopback-порт, 256m)
test/                    vitest: API через inject, БД во временных каталогах
```

## Тесты

**122 теста в 13 файлах**: `state`, `dishes`, `products`, `links`, `db`
(миграции v1→v3, seed, CHECK, частичный уникальный индекс), `members`
(создание, повтор без дублей и лишних записей, смена имени, имя без подписи),
`comments` (создание, валидация, 404 на чужое/несуществующее, сортировка,
каскад), `persistence` (данные переживают переоткрытие SQLite), `static` (SPA
публична, `/api` — нет), `auth` (27 тестов: подпись, `auth_date`, allowlist,
dev-режим, границы публичности), `config` (14 тестов: loopback-режим по
умолчанию, контейнерный `0.0.0.0` только парой флагов, `trustProxy` и
`X-Forwarded-For`), `initdata` (разбор `#tgWebAppData`) и `telegram` (источник
`initData`, готовность через `WebApp`/`TelegramWebviewProxy`/`external.notify`,
без дублей и без падения при недоступном мосте).

Тесты авторизации собирают `initData` **своей** реализацией алгоритма
(`test/auth-helpers.ts`) с подставным токеном `123456:TEST-TOKEN`: если
проверка и подпись разойдутся одинаковой ошибкой, тест это заметит. Покрыто:
валидная подпись → `200`/`201`; испорченный на один символ `hash` → `401`;
изменённое после подписи поле → `401`; `auth_date` старше 24 ч → `401`
(и ровно 24 ч — ещё `200`); чужой ID → `401`; пустой allowlist → `401`;
нет заголовка → `401`; нет токена бота → `401`; dev-заголовок при выключенном
режиме → `401`, при включённом и ID из allowlist → `200`; ответы «плохая
подпись» и «чужой ID» побайтово одинаковы; все 13 маршрутов `/api` без
подписи отдают `401` и не меняют данные.

Тесты CRUD работают с включённой авторизацией: `createTestContext`
подставляет валидную подпись тестового пользователя. Отключения проверки в
тестах нет — приложение проверяется таким, каким пойдёт на хост.

Тесты используют `mkdtemp` в `os.tmpdir()` и не создают `data/` в проекте.
SPA в браузере тестами не покрыта — браузера в окружении разработки нет; это
проверяет владелец.

## Про pnpm

`pnpm-workspace.yaml` задаёт `storeDir: .pnpm-store` и `allowBuilds` для
`better-sqlite3`/`esbuild`. Это нужно из-за песочницы, где глобальный store
`~/.local/share/pnpm` смонтирован только для чтения: иначе `pnpm install` падает
на install-скриптах. Store и `node_modules` — в `.gitignore`; на обычной машине
`storeDir` можно убрать.
