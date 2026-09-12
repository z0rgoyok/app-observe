# app-observe

[Карта файлов репозитория](FILE_MAP.md)

Лёгкий локальный observer для тестов, которые проверяют **реальные HTTP-обмены
приложения** и **отдельные UI-условия**. Тестовый runner получает обычные Promise и значения. Никаких lifecycle-действий
на импорте: listener стартует явным вызовом `startRecorder`.

```
.
  .                  network recorder + capture/watch + exchange/body/error types
  ./ui               generic condition waitFor + one-shot act
  ./embedded-bridge  optional HTTP UI adapter for pinned embedded bridge protocol 18
```

## Структура

```text
src/
  index.ts             публичная запись HTTP
  ui.ts                публичные UI-условия и действия
  embedded-bridge.ts   публичное управление bridge
  domain/              модели, интерфейсы и ошибки
  application/         операции bridge, запись и ожидания UI
  infrastructure/      HTTP-транспорт, пересылка, чтение тел и ответов
  protocol/generated/  DTO TypeScript из OpenAPI
  shared/              общий deadline и отмена
packages/flutter-embedded-bridge/lib/
  scenario_runner_flutter_bridge.dart  публичный импорт Flutter
  src/
    domain/            модель экрана, интерфейс провайдера, бюджет и ошибки
    application/       сетевая привязка, активация и действия по селекторам
    infrastructure/    адаптеры Flutter, HTTP и dart:io
    protocol/          протокол и сгенерированные DTO/константы
    runtime/           запуск и жизненный цикл компонентов
contracts/             OpenAPI и ограничения ресурсов
scripts/               сборка и генерация
```

В каждой папке есть `FILE_MAP.md` с назначением файлов и переходами по слоям.
Node-тесты сгруппированы по `bridge`, `network`, `ui`; Flutter-тесты — по слоям.
Сборка очищает `dist`, чтобы после переносов сохранялись только актуальные модули.

## Состав и окружение

- Runtime: Node `>=26` (ESM). Проверено на Node v26.7.0 / npm 12.0.2.
- Runtime-зависимостей нет — только Node built-ins (`http`, `stream`, `crypto`,
  `zlib`, таймеры/fetch). Dev-зависимости: TypeScript и @types/node (lockfile).
- Сборка: `npm run typecheck`, `npm run build` (ESM JS + `.d.ts` в `dist/`),
  `npm test` (node:test; перед тестами выполняется build). Vitest не используется
  — тесты framework на `node:test` доказывают независимость от test runner.

## Быстрый старт

```ts
import { startRecorder } from 'app-observe';
import { waitFor, act } from 'app-observe/ui';

const net = await startRecorder({
  upstream: new URL('http://127.0.0.1:8080'), // allowlisted local upstream
});
try {
  // Приложение/клиент направляется на net.route (host/port listener'а).
  const exchange = await net.capture(
    { method: 'GET', pathname: '/api/items' },
    async () => {
      await triggerApplicationAction(); // реальное действие, не fetch теста
    },
  );
  if (exchange.outcome !== 'response') throw exchange.failure;
  console.log(exchange.response.status, exchange.response.body.json());
} finally {
  await net.close(); // закрывает только собственные ресурсы
}
```

Локальное подключение пакета (development link, без публикации):

```sh
cd <consumer-project> && npm install --no-save --package-lock=false \
  --ignore-scripts --install-links=false <app-observe-root>
```

Абсолютный путь ссылки не сохраняется в package.json/lock; сборка framework
выполняется отдельно (`npm run build`), lifecycle-хуков установка не запускает.

## Три entrypoints

### `.` — network

```ts
const net = await startRecorder({ upstream, limits? });
net.route;      // { host, port } для внешнего приложения/прокси-настройки
net.identity;   // { runId, proxyInstanceId } — локальная identity recorder'а
net.capture(matcher, action, { timeoutMs?, signal? }): Promise<Exchange>;
net.watch(matcher): { next(options?), close() };
await net.close();
```

- `capture` регистрирует observer **до** action, выполняет action ровно один
  раз, снимает подписку в finally. Ошибка action — `ActionError`, сеть не
  повторяется. HTTP 4xx/5xx и транспортный исход — значение `Exchange`, а не
  rejected Promise.
- `watch` регистрируется синхронно (быстрый ответ между action и `next()` не
  теряется); каждый watcher получает каждый terminal exchange не более одного
  раза; watchers не крадут события друг у друга. На teardown закрывайте
  забытые watchers (`close()`).
- Matcher: exact `method`/`pathname`, optional exact `query`, чистый
  `predicate` по копии запроса. Status по умолчанию не фильтруется: неожиданный
  500 должен быть разобран тестом, а не превращён в timeout. Запрос, начатый
  до регистрации watcher, исключён (watermark).
- События: request-start и terminal sequence, requestId связывает
  request/response/failure. При параллельных запросах terminal order может
  отличаться от start order — сравнивайте `requestId`/предметные параметры.
- Deadline/AbortSignal отменяют только ожидание; запрос приложения не
  отменяется. `net.close()` — bounded drain, остаточные обмены получают
  `outcome: 'aborted'` c `failure.code: 'recorder-closed'`.

`Exchange`:

```ts
{
  runId, proxyInstanceId, requestId,
  request: { startedSequence, method, url, headers: HeaderLine[], body: CapturedBody },
  response?: { status, headers, body },           // только upstream response
  outcome: 'response' | 'transport-error' | 'aborted',
  failure?: { source: 'proxy-upstream' | 'client-proxy', phase, code, message },
  downstream: { origin: 'upstream' | 'proxy', status?, completed },
}
```

- `outcome: 'response'` = полный upstream response (не бизнес-успех).
- Upstream 502: `response.status = 502`, `outcome: 'response'`. Synthetic proxy
  502 (upstream недоступен): `response` отсутствует, `failure` заполнена,
  `downstream.origin: 'proxy'`.
- Сбой после upstream headers: `response` metadata + partial body +
  `failure.phase: 'response'`.
- `CapturedBody`: bounded raw bytes; `bytes()` — копия; `text()`/`json<T>()` —
  декодирование на копии с отдельными ошибками: `BodyUnavailableError`
  (truncated/partial), `EmptyBodyError` (204/HEAD/пустое тело), `JsonParseError`
  (invalid JSON c bounded excerpt; status/headers/raw сохраняются),
  `UnsupportedEncodingError`, `DecodeLimitExceededError`. gzip/deflate/br
  декодируются через zlib с отдельным лимитом; forwarding всегда передаёт
  исходные encoding/bytes.

Границы по умолчанию (конфигурируются в `limits` при старте recorder, не в
assertion): 1 MiB raw capture на тело, 16 MiB суммарного retained evidence,
128 queued terminals на watcher, 16 watchers, 64 активных соединения, 4 MiB
декодированного тела, 64 KiB заголовков сообщения. Превышение capture budget не
останавливает forwarding; превышение admission (активные соединения/watchers/
очередь) даёт явную ошибку ресурса (`admission-overflow`, `WatcherLimitError`,
`CaptureOverflowError`), а не тихий пропуск.

### `./ui` — generic условия

```ts
import { waitFor, act } from 'app-observe/ui';

await waitFor(condition, { timeoutMs?, signal? });
const { value, priorSatisfied } = await act(action, { until: condition });
```

`Condition<T>` = `{ description, read(context): Promise<T>|T,
satisfied(value): boolean }` — локальные JS callbacks, ничего не отправляется
в приложение. Немедленная первая проверка, bounded polling до единого deadline
(бюджет не перезапускается на каждом poll). `act` вызывает action ровно один
раз; `priorSatisfied` фиксирует, было ли условие выполнено до action (исходное
состояние не выдаётся за доказательство перехода). Ошибка action —
`ActionFailedError`.

### `./embedded-bridge` — полный bridge client (UI + bootstrap)

```ts
import { createEmbeddedBridgeClient } from 'app-observe/embedded-bridge';
import { waitFor, act } from 'app-observe/ui';

const bridge = createEmbeddedBridgeClient({ url, expectedBridgeInstanceId?, protocolVersion: '18' });
await bridge.waitHealth({ timeoutMs: config.startupBudgetMs, signal });
const prepared = await bridge.prepareNetwork({
  authority: fixtureAuthority,        // run/binding/proxyInstance ids
  route: net.route,                   // адрес recorder (app-observe '.')
  sessionBinding: fixtureBinding,     // локальная fixture session (не Pots)
  ttlMs: config.bindingTtlMs,
});
const exchange = await net.capture(requestMatcher, async () => {
  await bridge.activate({ prepared, baselineId, adapterId, mappingDigest });
});
await waitFor(bridge.text('Ready'), { timeoutMs: 5000 });
await act(() => bridge.tap({ kind: 'testTag', value: 'example.open' }), {
  until: bridge.text('Details'),
});
```

- Один client владеет wire transport/envelope-валидацией и UI и network
  bootstrap: `health`/`waitHealth`, read-only `preflight`, `prepareNetwork`
  (register→quiesce→bind), `activate` (start barrier), плюс UI: `snapshot`,
  `text`/`contentDescription`/`testTag`/`anyOf` условия, `tap`.
- Контракт — pinned protocol 18; envelope `bridgeInstanceId` сверяется на
  каждом ответе; смена instance прерывает flow (`BridgeInstanceMismatchError`),
  новый client создаёт caller явно. Чужой authority/binding не
  перехватывается (`BridgeForeignBindingError`); mutation response потерян —
  `BridgePartialReceiptError` с последним подтверждённым receipt, без
  автоматического повтора/rollback. `activate` уже activated тем же
  mapping — proof без mutation; чужим — `BridgeAlreadyActivatedError`.
- `prepareNetwork` никогда не снимает barrier; `activate` разрешает старт уже
  запущенной сборки через её barrier и **не запускает app/process**.
- Parser валидирует envelope и читает дерево из `snapshot.root`. Условия:
  `text`/`contentDescription`/`testTag` c `match`, `visible`, `unique`;
  `anyOf` — один batched `/observe`, ветки оцениваются по своим узлам.
  `tap` успешен только при `status: 'success'`.
- Никаких значений конкретного приложения в package: URL/authority/route/
  session/baseline — параметры consumer. Фабрика не делает I/O на
  import/создании.

## Что не поддерживается (границы)

- CONNECT/HTTPS-туннели, WS/SSE и бесконечные streaming response — вне
  HTTP/1.x loopback recorder; адрес вне allowlist отклоняется (`route-rejected`),
  не маскируется под backend-ошибку.
- Ошибки приложение→proxy до приёма headers и ошибки Dart-декодера/бизнес-кода
  recording proxy не видит; отсутствие запроса — observation timeout, а не
  доказанный transport error.
- Browser-native network events и client-side pre-proxy hooks — отдельные
  будущие адаптеры, здесь не реализованы.
- Публикация/tarball/registry/release, поддержка старых Node-линий и
  clean-install smoke не входят в текущий объём.
- `net.close()` не останавливает приложение/backend и не трогает чужие
  процессы; `net.identity` — локальная identity recorder'а, не receipt
  внешней session.

## Ограничение валидации (устройства)

Для проверок этого package **iPhone Simulator не используется** — не
запускается, не управляется, к его bridge/runtime нет подключений. iPad
допустим при необходимости, но текущие проверки — только Node tests на
локальных HTTP/fake bridge fixtures. Никаких device/runtime gates.

## Тесты и evidence

`npm test` поднимает локальные HTTP upstream/client (contract stand-in) на
fresh loopback портах: raw bytes/дубли заголовков, ошибки, caps, chunked/HEAD,
гонки/watermark/overflow, generic UI на фейковом условии, bridge-адаптер на
fake pinned wire. Stand-in PASS не означает PASS реального приложения: для
actual-app проверок нужен consumer runtime с настоящим Flutter-запросом.


## Flutter bridge

The app-side package lives in `packages/flutter-embedded-bridge` (0.7.0,
protocol 18). Imported from Pots commit
`30ee69fc056c65542874d94d9e7bb95482388ef2`; the Dart package name remains
`scenario_runner_flutter_embedded_bridge` to preserve application imports.
See [integration instructions](packages/flutter-embedded-bridge/README.md).

```yaml
dev_dependencies:
  scenario_runner_flutter_embedded_bridge:
    git:
      url: git@github.com:z0rgoyok/app-observe.git
      path: packages/flutter-embedded-bridge
      ref: main # Pin a reviewed commit in application dependencies.
```

```ts
await bridge.setTextSelector({ kind: 'testTag', value: 'profile.name' }, 'Alex');
```

Verification:

```sh
npm run quality
cd packages/flutter-embedded-bridge
flutter pub get
flutter analyze
flutter test
```

`contracts/manifest.json` хранит ресурсные ограничения bridge. Примеры
сопоставления UI-запросов находятся в `contracts/ui-observation-matcher.contract.json`.

## Общие DTO: contract-first

[contracts/bridge.openapi.json](contracts/bridge.openapi.json) — источник версии
протокола, запросов и ответов всех 18 HTTP-операций. Из него генерируются:

- `src/protocol/generated/bridge-dtos.ts` — TypeScript DTO и соответствие маршрутов типам запросов/ответов;
- `packages/flutter-embedded-bridge/lib/src/protocol/generated/bridge_dtos.dart` — Dart DTO с `fromJson`/`toJson`;
- списки полей сетевого протокола в существующем Dart-файле контракта.

TypeScript-клиент использует эти DTO для данных и проверки запросов при сборке.
Flutter использует их при чтении селекторов и преобразовании моделей экрана и
сетевых параметров в JSON. Внутренние модели и правила выполнения операций
остаются в реализации. Публичные результаты клиента сохраняют прежние проекции
данных; полные DTO доступны через `app-observe/embedded-bridge` и публичный импорт
Flutter-пакета.

```sh
npm run contracts:generate  # обновить сгенерированные файлы
npm run contracts:check     # проверить актуальность, входит в quality
npm run quality            # TypeScript, линтер и Node-тесты
npm run contracts:smoke     # реальный HTTP между Dart bridge и Node-клиентом
```

Для Flutter-пакета дополнительно выполняются `flutter analyze` и `flutter test`.
`contracts:smoke` требует установленный Flutter SDK и проверяет ответы всех
18 маршрутов по OpenAPI. UI и потребитель сети в этом тесте — тестовые реализации;
запуск пользовательского приложения в эту проверку не входит.

Генератор намеренно ограничен DTO текущего протокола: объекты, ссылки, строки,
числа, bool, enum, массивы, словари, обязательность и nullable. Неизвестные
конструкции схемы останавливают генерацию. OpenAPI проверяется стандартным
Swagger Parser. Дополнительные проверки значений, размеров и переходов состояний
выполняет bridge. DTO не заменяют эти проверки.

Менять следует контракт, затем запускать генерацию и проверки. Сгенерированные
файлы вручную не редактируются. Dart DTO опускают необязательные поля со значением
null при записи; у текущего необязательного nullable-поля `within` отсутствие и
null имеют одинаковый смысл.
