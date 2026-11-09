# Версионирование и публикация

В `app-observe` одновременно живут пять независимых версий. Их нельзя выводить одну из другой.

| Объект | Где хранится | Когда меняется |
|---|---|---|
| Protocol | `contracts/bridge.openapi.json` | Маршруты, wire-модели или обязательные capability bridge |
| Node package | `package.json` | Публичный JavaScript/TypeScript API и поведение |
| Flutter package | `packages/flutter-embedded-bridge/pubspec.yaml` | Dart API и совместимость bridge |
| Android AAR | Gradle publication после этапа 2 | Android API и совместимость bridge |
| Kotlin/JUnit package | `packages/junit/build.gradle.kts` | Kotlin API сценариев, bridge client и Android runtime |

Добавление маршрута, изменение обязательного поля, capability handshake или семантики ответа увеличивает integer-версию protocol. Старые версии не переиспользуются.

## Потребители

Для локальной разработки допустимо подключать каталог репозитория. Для CI и сборок приложения используется точный commit SHA:

```yaml
dev_dependencies:
  scenario_runner_flutter_embedded_bridge:
    git:
      url: git@github.com:z0rgoyok/app-observe.git
      path: packages/flutter-embedded-bridge
      ref: 0123456789abcdef0123456789abcdef01234567
```

Перед обновлением SHA потребитель запускает `npm run quality` и `npm run contracts:smoke` из точной редакции `app-observe`. Ссылка на ветку в CI считается ошибкой конфигурации.

## Выпуск

1. Обновить контракт и выполнить `npm run contracts:generate`.
2. Обновить версии затронутых пакетов.
3. Запустить `npm run quality` и `npm run contracts:smoke`.
4. Зафиксировать protocol version, package versions и commit SHA в релизной записи.
5. Подключить точный SHA в потребителе и повторить его проверки.

Секреты, токены и подписные ключи в репозиторий не попадают.
