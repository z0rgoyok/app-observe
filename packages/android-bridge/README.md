# android-bridge

Debug-only Android AAR с Compose semantics, UI-операциями и протоколом
`app-observe` 18.

## Состав

- `android-bridge` — Android library, HTTP server и Compose provider.
- `semantic-traversal` — независимый runtime обхода semantic-контейнеров.
- `gradle/` и wrapper — автономная сборка внутри `app-observe`.

## Сборка

```sh
./gradlew :android-bridge:check
./gradlew :android-bridge:prepareDebugEmbeddedBridgeAar
```

Проверенный AAR:

```text
android-bridge/build/outputs/aar/android-bridge-debug.aar
```

## Подключение

```kotlin
debugImplementation(files("/absolute/path/android-bridge-debug.aar"))
```

AAR запускается только в debuggable-сборке. Manifest provider включается
глобальной настройкой устройства:

```sh
adb shell settings put global app_observe_bridge_enabled 1
adb forward tcp:8798 tcp:8798
```

Хост может управлять жизненным циклом явно через `AppObserveBridge.start`.

## Сетевой контур и start barrier

Общий пакет не знает про HTTP-стек приложения. Приложение передаёт optional
адаптеры:

- `AppObserveNetworkBinding` — register/quiesce/bind/restore и traffic evidence;
- `AppObserveStartBarrier` — удержание запуска до активации точного прогона.

Без адаптеров bridge остаётся совместимым по протоколу, не объявляет capability
и возвращает typed `ACTION_UNAVAILABLE` на соответствующие маршруты.

## Проверки

```sh
npm run lint:android
npm run quality:android
```

`quality:android` собирает Node-клиент, запускает Kotlin/Android тесты и проверяет
все канонические маршруты реальным Node-клиентом.

Источник импорта и upstream SHA зафиксированы в [UPSTREAM.md](UPSTREAM.md).
