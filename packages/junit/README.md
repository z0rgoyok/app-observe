# @app-observe/junit

JUnit 5 integration for writing `app-observe` scenarios in Kotlin/JVM.

Пакет даёт тот же минимальный контракт, что и JS-адаптер:

- сценарий состоит из именованных шагов и явных cleanup-шагов;
- каждый шаг получает `ScenarioContext` и пишет evidence в `ScenarioArtifactStore`;
- сценарий завершается `ScenarioRunException`, если шаг не прошёл;
- `EmbeddedBridgeClient` работает с каноническим bridge protocol;
- `AndroidDeviceRuntime` инкапсулирует ADB lifecycle;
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
локальный Maven repository. Пакет не содержит продуктовых сценариев: bridge,
ADB и fixtures передаются потребителем явно.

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
