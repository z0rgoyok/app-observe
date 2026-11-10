package dev.appobserve.junit.testing

import dev.appobserve.junit.DirectoryArtifactStore
import dev.appobserve.junit.ScenarioContext
import dev.appobserve.junit.ScenarioDefinition
import dev.appobserve.junit.ScenarioRunResult
import dev.appobserve.junit.ScenarioStage
import dev.appobserve.junit.runScenario
import dev.appobserve.junit.scenarioStep
import java.nio.file.Path

/** Запускает блок проверок с evidence; каталог передаётся из JUnit @TempDir. */
fun runTestScenario(
    id: String,
    artifacts: Path,
    verify: (ScenarioContext) -> Unit,
): ScenarioRunResult =
    runScenario(
        definition =
            ScenarioDefinition(
                id = id,
                steps = listOf(scenarioStep("verify", "Verify the contract", ScenarioStage.ASSERTION, verify)),
            ),
        artifacts = DirectoryArtifactStore(artifacts),
        runId = id,
    )
