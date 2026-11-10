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

## Пример

```kotlin
import dev.appobserve.junit.DirectoryArtifactStore
import dev.appobserve.junit.ScenarioDefinition
import dev.appobserve.junit.ScenarioStep
import dev.appobserve.junit.runScenario
import org.junit.jupiter.api.Test

class ExampleTest {
    @Test
    fun `opens the screen`() {
        val result = runScenario(
            definition = ScenarioDefinition(
                id = "example",
                steps = listOf(
                    ScenarioStep("assert.ready", "Проверить готовность", ScenarioStage.ASSERTION) {
                        check(true)
                    },
                ),
            ),
            artifacts = DirectoryArtifactStore(Path.of("build/artifacts")),
            runId = "example-run",
        )

        check(result.status == ScenarioStatus.PASSED)
    }
}
```
