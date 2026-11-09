package dev.appobserve.junit

import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class ScenarioTest {
    @Test
    fun `runs steps and writes evidence`() {
        val root = Files.createTempDirectory("app-observe-junit-")
        val store = DirectoryArtifactStore(root)

        val result =
            runScenario(
                definition =
                    ScenarioDefinition(
                        id = "scenario-ok",
                        steps =
                            listOf(
                                scenarioStep("first", "first step", ScenarioStage.PREPARE) { context ->
                                    context.evidence.captureText("first.txt", "ok")
                                },
                                scenarioStep("second", "second step", ScenarioStage.ASSERTION) { },
                            ),
                    ),
                artifacts = store,
                runId = "run-ok",
            )

        assertEquals(ScenarioStatus.PASSED, result.status)
        assertEquals(listOf("first", "second"), result.steps.map { it.id })
        assertTrue(Files.exists(root.resolve("run-ok/001-first.txt")))
        assertTrue(Files.exists(root.resolve("run-ok/002-scenario-result.json")))
    }

    @Test
    fun `runs cleanup after a failed step and exposes the failure result`() {
        val root = Files.createTempDirectory("app-observe-junit-")
        var cleaned = false

        val failure =
            assertFailsWith<ScenarioRunException> {
                runScenario(
                    definition =
                        ScenarioDefinition(
                            id = "scenario-fail",
                            steps =
                                listOf(
                                    scenarioStep("failure", "failing step", ScenarioStage.ASSERTION) {
                                        error("expected failure")
                                    },
                                ),
                            cleanup =
                                listOf(
                                    cleanupStep("cleanup", "cleanup step") { cleaned = true },
                                ),
                        ),
                    artifacts = DirectoryArtifactStore(root),
                    runId = "run-fail",
                )
            }

        assertTrue(cleaned)
        assertEquals(ScenarioStatus.FAILED, failure.result.status)
        assertEquals(
            "failure",
            failure.result.steps
                .first()
                .id,
        )
        assertEquals(
            "cleanup",
            failure.result.steps
                .last()
                .id,
        )
    }
}
