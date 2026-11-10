# app-observe

Сценарии на JavaScript/TypeScript или Kotlin для проверки приложения: **найти элемент по тегу,
нажать, дождаться нужного экрана и проверить HTTP-запрос, который отправило приложение**.

В составе библиотеки — Node-клиент, Kotlin/JUnit-клиент, локальный HTTP-recorder
и Flutter bridge, который встраивается в debug/profile-сборку приложения.

[Подключение](#подключение) · [Запускаемые примеры](#запускаемые-примеры) ·
[Справочник API](docs/api.md) · [Архитектура](docs/architecture.md)

## Локальная проверка на iPhone

Минимальный TUI проверяет подключённый iPhone, установленную версию приложения,
локальный backend и HTTP proxy. Команда `p` запускает proxy, `a` собирает и
устанавливает debug-версию proCLEVER, `x` останавливает приложение, `q` закрывает
сеанс. Proxy пропускает HTTP-запросы приложения только к указанному локальному API.
Backend и тестовые учётные записи готовятся отдельно.

```sh
npm run device:ios -- --device <UDID> --api-url http://<IP_MAC>:8002/api/v1
```

Для однократной проверки окружения без TUI добавьте `--check`. Нужны Node.js 26,
Flutter, Xcode и `mitmdump`. iPhone должен быть доступен в Developer Mode и видеть
IP Mac в локальной сети. Debug-сборка использует тот же bundle ID и заменит
установленный proCLEVER на выбранном телефоне; TUI требует повторно нажать `a`
в течение 30 секунд перед заменой. Команда не запускает backend, миграции, FCM
или публикацию. Нативные Firebase SDK используют настройки самой сборки и не
проходят через этот proxy.

Для наблюдения в браузере за запущенным iOS Simulator и текущим TUI:

```sh
npm run device:gui -- --simulator <UDID_СИМУЛЯТОРА> --api-url http://<IP_MAC>:8002/api/v1
```

Откройте `http://127.0.0.1:18777/`. GUI показывает живой экран симулятора,
установленную версию, локальный API и последние обезличенные HTTP-события из
tmux-сеанса `proc2-iphone`. По умолчанию оно только наблюдает: не устанавливает
сборку, не меняет данные, не отправляет FCM и не управляет production. Для другого
tmux-сеанса используйте `--tmux-session <имя>`, для другого локального порта GUI —
`--port <порт>`. Сетевой интерфейс GUI всегда `127.0.0.1`.

## 1. Нажать кнопку и дождаться списка

В приложении открыта главная страница. Кнопка каталога имеет тег `catalog.open`,
а загруженный список товаров — `catalog.list`. В Flutter эти теги задаются через
`key: const ValueKey('catalog.open')` и `key: const ValueKey('catalog.list')`.
Bridge уже запущен и доступен на `127.0.0.1:8798`.

```ts
import { createEmbeddedBridgeClient } from 'app-observe/embedded-bridge';
import { act } from 'app-observe/ui';

const app = createEmbeddedBridgeClient({ url: 'http://127.0.0.1:8798' });
await app.waitHealth({ timeoutMs: 5000 });

await act(async () => {
  await app.tap({ kind: 'testTag', value: 'catalog.open' });
}, {
  until: app.testTag('catalog.list', { visible: true, unique: true }),
  timeoutMs: 5000,
});
```

Что происходит:

1. `waitHealth` проверяет, что bridge приложения доступен и совместим с клиентом.
2. `tap` находит кнопку по `ValueKey` и нажимает её один раз.
3. `act` ждёт появления одного видимого элемента с тегом `catalog.list`.
4. Сценарий продолжается, когда список появился. Если общий бюджет `act` в 5 секунд
   истечёт раньше, сценарий получит ошибку таймаута.

Так сценарий синхронизируется с интерфейсом через наблюдаемое состояние.
Тег списка нужно ставить на виджет, который появляется после загрузки товаров.
`visible: true` проверяет видимость, `unique: true` — единственность совпадения.
Названия тегов выбирает приложение; их поиск не зависит от языка интерфейса.

## 2. Нажать кнопку и проверить её HTTP-запрос

Теперь проверим, что открытие каталога отправило `GET /api/items`, backend вернул
HTTP 200, а список появился на экране.

**Подготовка сети.** Recorder пересылает запросы одному backend. Создайте его
с адресом этого backend:

```ts
import assert from 'node:assert/strict';
import { startRecorder } from 'app-observe';
import { waitFor } from 'app-observe/ui';

const net = await startRecorder({ upstream: new URL('http://127.0.0.1:8080') });
```

Передайте `net.route` — `{ host, port }` — в настройку HTTP-клиента приложения.
В изолированном Flutter-прогоне сетевой маршрут подготавливает владелец тестовой
сессии через [prepareNetwork и activate](docs/api.md#подготовка-сети-и-запуск).
`app` — клиент bridge из первого примера. Следующий фрагмент выполняется после
подключения сети, с приложением на главной странице.

```ts
try {
  const exchange = await net.capture(
    { method: 'GET', pathname: '/api/items' },
    async () => {
      await app.tap({ kind: 'testTag', value: 'catalog.open' });
    },
    { timeoutMs: 5000 },
  );

  assert.equal(exchange.outcome, 'response');
  assert.ok(exchange.response);
  assert.equal(exchange.response.status, 200);
  console.log(exchange.response.body.json());

  await waitFor(app.testTag('catalog.list', { visible: true, unique: true }), {
    timeoutMs: 5000,
  });
} finally {
  await net.close();
}
```

`capture` включает наблюдение **до нажатия**, поэтому успевает записать быстрый
ответ. Нажатие обрабатывает приложение, его HTTP-клиент отправляет запрос через
recorder, и сценарий получает `exchange` с запросом и ответом. Затем `waitFor`
подтверждает появление списка на экране. `finally` освобождает ресурсы recorder.

```mermaid
sequenceDiagram
    participant T as Сценарий
    participant A as Приложение
    participant R as Recorder
    participant B as Backend
    T->>R: Начать capture
    T->>A: Нажать catalog.open через bridge
    A->>R: GET /api/items
    R->>B: Переслать запрос
    B-->>R: HTTP 200 + JSON
    R-->>A: Передать ответ
    R-->>T: Вернуть Exchange
    T->>A: Дождаться catalog.list через bridge
```

## 3. Увидеть ошибку, исправить ввод и повторить действие

Отдельный сценарий начинается на экране заказа с подготовленными `app` и `net`,
как в предыдущем примере. У поля промокода тег `checkout.promo`, у кнопки отправки —
`checkout.submit`, у сообщения об ошибке — `checkout.promo.error`, у подтверждения —
`checkout.confirmed`.

```ts
try {
  await app.setTextSelector({ kind: 'testTag', value: 'checkout.promo' }, 'EXPIRED');

  const rejected = await net.capture(
    { method: 'POST', pathname: '/api/orders' },
    async () => { await app.tap({ kind: 'testTag', value: 'checkout.submit' }); },
    { timeoutMs: 5000 },
  );
  assert.equal(rejected.outcome, 'response');
  assert.ok(rejected.response);
  assert.equal(rejected.response.status, 422);
  await waitFor(app.testTag('checkout.promo.error', { visible: true, unique: true }), {
    timeoutMs: 5000,
  });

  await app.setTextSelector({ kind: 'testTag', value: 'checkout.promo' }, 'BOOK10');

  const accepted = await net.capture(
    { method: 'POST', pathname: '/api/orders' },
    async () => { await app.tap({ kind: 'testTag', value: 'checkout.submit' }); },
    { timeoutMs: 5000 },
  );
  assert.equal(accepted.outcome, 'response');
  assert.ok(accepted.response);
  assert.equal(accepted.response.status, 201);
  await waitFor(app.testTag('checkout.confirmed', { visible: true, unique: true }), {
    timeoutMs: 5000,
  });
} finally {
  await net.close();
}
```

Сначала сценарий вводит `EXPIRED`, нажимает кнопку и проверяет HTTP 422 вместе
с появлением ошибки на экране. Затем вводит `BOOK10`, снова нажимает кнопку и
проверяет HTTP 201 вместе с подтверждением заказа.

Обе отправки заданы явно. Каждый `capture` вызывает своё действие один раз.
HTTP 422 считается полученным ответом (`outcome: 'response'`); результат заказа
определяется статусом, данными ответа и состоянием интерфейса.

## Подключение

Node-часть требует **Node.js 26 или новее**. Пакет приватный; для локального
подключения сначала соберите checkout:

```sh
git clone git@github.com:z0rgoyok/app-observe.git
cd app-observe
npm ci
npm run build
```

Из соседнего проекта с тестами подключите каталог библиотеки:

```sh
npm install --no-save --package-lock=false --ignore-scripts --install-links=false ../app-observe
```

Путь предполагает, что оба проекта лежат в одной родительской папке.
После изменения библиотеки обновляйте `dist` командой `npm run build`.

| Импорт | Назначение |
|---|---|
| `app-observe` | `startRecorder`, `capture`, `watch`, данные HTTP-обменов. |
| `app-observe/ui` | `waitFor` — дождаться условия; `act` — выполнить действие и дождаться условия. |
| `app-observe/embedded-bridge` | Подключение к Flutter bridge, поиск по тегам, нажатия, ввод текста и настройка сети. |
| `app-observe/scenario` | Сценарные шаги, deadline, evidence и итоговый отчёт. |
| `app-observe/android-runtime` | ADB lifecycle и команды устройства. |
| `app-observe/proxy-client` | Bounded ScenarioSession client. |
| `app-observe/vitest` | Fixtures, artifacts и запуск сценариев в Vitest. |
| `dev.appobserve:junit` | Сценарии, bridge client и Android runtime для Kotlin/JUnit 5. |

Flutter-пакет находится в [packages/flutter-embedded-bridge](packages/flutter-embedded-bridge/README.md).
Для его подключения можно закрепить редакцию в `pubspec.yaml`:

```yaml
dev_dependencies:
  scenario_runner_flutter_embedded_bridge:
    git:
      url: git@github.com:z0rgoyok/app-observe.git
      path: packages/flutter-embedded-bridge
      ref: ebfe1342a464c9517311ddacf932c5320b8a33cb
```

[Руководство Flutter bridge](packages/flutter-embedded-bridge/README.md#app-opt-in)
описывает установку bootstrap, регистрацию сетевых клиентов и активацию приложения.
Текущая версия пакета — 0.7.0, протокол — 18. Адрес bridge должен быть доступен
из Node-процесса; для устройства может понадобиться перенаправление порта.

Android AAR собирается и проверяется внутри
[packages/android-bridge](packages/android-bridge/README.md). Он использует тот же
protocol 18 и подключается только к debug-варианту приложения.

## Запускаемые примеры

Для знакомства с HTTP-recorder и ожиданиями есть три самостоятельных Node-примера.
Они поднимают локальные серверы и демонстрационные клиенты; состояние клиента
представлено объектом в памяти. UI-сценарии с Flutter bridge показаны выше.

| Команда | Сценарий и код |
|---|---|
| `npm run example:catalog` | [Каталог](examples/01-catalog.mjs): запрос приложения, статус, JSON и полученные товары. |
| `npm run example:checkout` | [Заказ](examples/02-checkout.mjs): неверный промокод, исправление, два ответа и состояние клиента. |
| `npm run example:search` | [Поиск](examples/03-search-race.mjs): ответы приходят в обратном порядке, приложение сохраняет последнюю выдачу. |

`npm run examples` запускает все три. В каждом файле видны код приложения,
настройка маршрута и проверки. Общий запуск сервера вынесен в
[examples/support/http-server.mjs](examples/support/http-server.mjs).

## Контракт, проверки и структура

[contracts/bridge.openapi.json](contracts/bridge.openapi.json) — общий контракт
всех 18 HTTP-операций bridge. Из него генерируются
[TypeScript DTO](src/protocol/generated/bridge-dtos.ts) и
[Dart DTO](packages/flutter-embedded-bridge/lib/src/protocol/generated/bridge_dtos.dart).
Ресурсные ограничения находятся в [contracts/manifest.json](contracts/manifest.json).
Владельцы групп маршрутов, версии адаптеров и отложенные расширения зафиксированы в
[contracts/compatibility.json](contracts/compatibility.json).

Границы будущего монорепозитория и направление зависимостей описаны в
[архитектуре](docs/architecture.md). Правило закрепления consumers на точном Git SHA и
порядок выпуска находятся в [документе о версионировании](docs/versioning.md).

| Команда из корня | Результат |
|---|---|
| `npm run contracts:generate` | Обновляет DTO обеих сторон и Dart-константы. |
| `npm run test:architecture` | Проверяет покрытие контракта, версии пакетов и целевую структуру через Vitest. |
| `npm run quality` | Проверяет актуальность DTO, архитектурные границы, TypeScript, ESLint и Node-тесты. Примеры входят в ESLint. |
| `npm run quality:flutter` | Запускает `flutter analyze` и `flutter test` для обоих Flutter-пакетов. |
| `npm run quality:android` | Собирает Node-клиент, проверяет Kotlin/Android и собирает AAR. |
| `npm run test:stage3` | Проверяет workspace-пакеты и полный fake-device/fake-proxy сценарий. |
| `npm run lint:all` | Проверяет TypeScript/JavaScript, JSON, YAML, Markdown, HTML, Python и Dart-код. |
| `npm run quality:all` | Выполняет Node quality, Flutter quality и контрактный smoke. |
| `npm run examples` | Выполняет три самостоятельных примера. |
| `npm run contracts:smoke` | Проверяет ответы 18 маршрутов через HTTP между Dart bridge и Node-клиентом; нужен Flutter SDK. |
| `cd packages/flutter-embedded-bridge && flutter analyze && flutter test` | Проверяет Flutter-пакет. |

Контрактный smoke использует тестовые реализации экрана и сетевого потребителя.
Проверка конкретного приложения на устройстве выполняется в проекте этого приложения.
Recorder рассчитан на конечные HTTP/1.x-обмены с одним заданным backend.
HTTPS/CONNECT, WebSocket и SSE требуют других транспортных адаптеров.

Подробности `watch`, чтения тел, ошибок, таймаутов и сетевой активации находятся
в [справочнике API](docs/api.md). Границы модулей и порядок развития описаны
в [архитектуре](docs/architecture.md).

## Общие привязки тестовой инфраструктуры

`app-observe/fixture-proxy` предоставляет `FixtureProxyRuntime`: запуск и
остановку локального proxy, очередь ответов сценария и атомарные подстановки
фикстур. Python entry point и matcher входят в пакет как
`scripts/app_observe_fixture_proxy.py` и `scripts/app_observe_fixture_scenario.py`.
Данные и сценарии приложения передаются потребителем через конфигурацию.

`app-observe/embedded-bridge` экспортирует `nodeStateCondition`,
`textSpanCondition`, `containsVisibleText` и `scrollUntilTextsVisible`.
Они проверяют фактическую видимость, состояние, обрезку viewport и метаданные
текстовых фрагментов. Поиск нескольких текстов использует общий лимит жестов.

`app-observe/assertions` содержит `jsonBodyMatches` и `headersContain`:
точное сравнение JSON, подмножества полей объектов с сохранением длины и порядка
массивов, проверки JSON path и
сравнение HTTP-заголовков с учётом нечувствительности их имён к регистру.
