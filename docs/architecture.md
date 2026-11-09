# Архитектура app-observe

`app-observe` развивается как монорепозиторий универсального тестового движка. Первый этап фиксирует границы модулей, канонический контракт bridge и правила версионирования.

## Канонический контракт

Источник истины по HTTP-протоколу bridge — [`contracts/bridge.openapi.json`](../contracts/bridge.openapi.json). Текущая версия — `18`. В неё входят:

- lifecycle;
- наблюдение и операции с UI;
- start barrier;
- runtime-network.

[`contracts/compatibility.json`](../contracts/compatibility.json) распределяет каждый маршрут по владельцу и хранит отложенные расширения. `/semantic-scroll` из `bridge.tich.app` переносится на этапе 2 вместе с Android Compose bridge. Его включение изменит версию протокола.

TypeScript DTO, Dart DTO и Dart-константы генерируются только из канонического OpenAPI. Ручное редактирование сгенерированных файлов запрещено.

## Целевая структура

| Модуль | Интерфейс | Что скрывает |
|---|---|---|
| `packages/core` | Сценарные действия, ожидания, проверки и evidence | Координацию шагов, повторы, таймауты и формирование доказательств |
| `packages/bridge-client` | Типизированный клиент bridge | HTTP-транспорт, handshake, ошибки и разбор wire-моделей |
| `packages/android-runtime` | Подготовка и lifecycle Android-приложения | ADB, установку APK, forward, очистку состояния и readiness |
| `packages/proxy-client` | Управление ScenarioSession | HTTP-контракт proxy, traffic evidence и жизненный цикл сессии |
| `packages/vitest` | Интеграцию сценариев с Vitest | Fixtures, reporters, тестовые хуки и artifacts |
| `packages/android-bridge` | Debug-only AAR для Compose | Compose semantics, Android lifecycle и локальный HTTP server |
| `packages/flutter-embedded-bridge` | Dart-пакет bridge для Flutter | Flutter semantics, UI actions и runtime-network binding |

Текущий Node-код остаётся в корневом `src` до этапов 2–3. Каталоги целевых пакетов заводятся заранее и содержат границы ответственности; код переносится отдельными проверяемыми срезами.

## Направление зависимостей

```text
contracts
  ├── bridge-client
  ├── android-bridge
  └── flutter-embedded-bridge

core ──> bridge-client
  ├────> android-runtime ──> proxy-client
  └────> vitest

FixPrice plugin ──> core ──> bridge-client
```

Правила:

- `core` не импортирует ADB, Compose, Flutter или приложение FixPrice.
- `bridge-client` не знает про запуск процессов и устройства.
- `android-runtime` не содержит продуктовых сценариев и селекторов.
- `proxy-client` не знает про Gradle, APK и UI.
- `packages/vitest` работает через интерфейс `core`.
- Приложение подключает bridge adapter и не зависит от тестового движка.

## Правило Git SHA

Потребитель движка закрепляет точный commit SHA `app-observe`. Ветки `main`, `master` и `latest` допустимы только для локального эксперимента и не попадают в CI или продуктовую сборку.

Для Flutter и Android bridge публикуется связка:

- версия protocol;
- версия пакета или AAR;
- commit SHA движка;
- digest канонического контракта.

## Проверки этапа

| Команда | Что проверяет |
|---|---|
| `npm run contracts:check` | Актуальность сгенерированных DTO и констант |
| `npm run test:architecture` | Покрытие всех маршрутов, версии, пакеты и целевую структуру |
| `npm run typecheck` | Строгие типы Node-кода и Vitest-проверок |
| `npm run lint` | Правила TypeScript и JavaScript |
| `npm test` | Поведение Node-модулей |
| `npm run contracts:smoke` | HTTP-совместимость Flutter bridge и Node-клиента |
| `npm run quality:flutter` | Анализ и тесты обоих Flutter-пакетов |
| `npm run lint:all` | ESLint, Markdownlint, HTML, Python, `flutter analyze` и Dart-код |
| `npm run quality:all` | Полная локальная проверка Node, Flutter и bridge-контракта |

Полный локальный вход — `npm run quality:all`. В CI Node и Flutter проверяются
раздельными jobs, чтобы падение платформенного пакета не скрывало результат другого.

Python-линтер закреплён в `requirements-dev.txt`; CI устанавливает его через
`actions/setup-python` до основного quality-gate.
