# @app-observe/junit

JUnit 5 integration for writing `app-observe` scenarios in Kotlin/JVM.

Пакет даёт тот же минимальный контракт, что и JS-адаптер:

- сценарий состоит из именованных шагов и явных cleanup-шагов;
- каждый шаг получает `ScenarioContext` и пишет evidence в `ScenarioArtifactStore`;
- сценарий завершается `ScenarioRunException`, если шаг не прошёл;
- `EmbeddedBridgeClient` работает с каноническим bridge protocol;
- `AndroidDeviceRuntime` инкапсулирует ADB lifecycle;
- `LiveAndroidCaseRunner` собирает ADB, bridge, proxy и artifacts из одного окружения;
- `ScriptedUiHarness` поднимает HTTP bridge double для контрактных тестов UI-драйвера;
- JUnit 5 является runner-ом, поэтому Kotlin-тест остаётся обычным `@Test`.
- `given`, `step`, `expect` делают подготовку, действия и assertions читаемыми в тесте и выводе JUnit.

## Подключение

```kotlin
plugins {
    kotlin("jvm") version "2.2.20"
}

dependencies {
    testImplementation("dev.appobserve:junit:0.1.0")
}

tasks.test {
    useJUnitPlatform()
}
```

Локально модуль подключается через Gradle composite build или публикацию в
локальный Maven repository. Пакет не содержит продуктовых сценариев: потребитель
передаёт профиль приложения и продуктовые hooks, а Android-инфраструктуру и
fixture lifecycle собирает общий runner.

Для live-сценария используется `runLiveAndroidCaseFromEnvironment`. Потребитель
оставляет у себя только `LiveAndroidAppProfile`, подготовку данных приложения,
UI-драйвер и продуктовые assertions. Параметры ADB, bridge, локального proxy,
journal и artifacts приходят из окружения runner-а.

Для контрактного теста без Android используется `ScriptedUiHarness`. Потребитель
описывает `ScriptedUiModel` как состояние фейкового экрана, а HTTP bridge,
разбор protocol, запуск сценария и artifacts остаются в библиотеке.

## Небольшой DSL для тестов

`given` и `step` выполняют блок ровно один раз и возвращают его результат.
`expect` содержит обычный assertion; при его провале добавляет описание ожидания,
сохраняя исходную ошибку и expected/actual. Пропуск JUnit и технические исключения
сохраняют исходный тип. DSL не запускает YAML, не повторяет действия и не создаёт
собственный runner. Ожидания UI задаются через `waitFor` в привязках действий.

```kotlin
import dev.appobserve.junit.expect
import dev.appobserve.junit.given
import dev.appobserve.junit.step
import org.junit.jupiter.api.Test
import kotlin.test.assertEquals

class ExampleTest {
    @Test
    fun sumsValues() {
        val values = given("Два значения: 2 и 3") { listOf(2, 3) }

        val total = step("Сложить значения") { values.sum() }

        expect("Сумма равна 5") { assertEquals(5, total) }
    }
}
```

Технические проверки с `ScenarioContext` можно запускать через
`testing.runTestScenario(id, artifacts) { context -> ... }`. Каталог `artifacts`
передаётся из `@TempDir`, чтобы JUnit удалял временные данные после проверки.
