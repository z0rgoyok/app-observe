package dev.appobserve.junit.testing

import dev.appobserve.junit.ScenarioStatus
import dev.appobserve.junit.bridge.ConditionOptions
import dev.appobserve.junit.bridge.ScreenModel
import dev.appobserve.junit.bridge.Selector
import dev.appobserve.junit.bridge.UiNode
import dev.appobserve.junit.waitFor
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ScriptedUiHarnessTest {
    @Test
    fun `runs product driver against scripted ui model`() {
        val model = MutableUiModel()

        val result =
            ScriptedUiHarness(model).use { harness ->
                harness.run("scripted-ui", "scripted-ui-run") { ui, _ ->
                    waitFor(ui.testTag("open", ConditionOptions(visible = true)))
                    ui.tap(Selector.testTag("open"))
                    waitFor(ui.text("Ready", ConditionOptions(visible = true)))
                }
            }

        assertEquals(ScenarioStatus.PASSED, result.scenario.status)
        assertEquals("ready", model.screenId)
        assertTrue(result.artifactRoot.toFile().isDirectory)
    }

    private class MutableUiModel : ScriptedUiModel {
        var screenId = "home"

        override fun snapshot(): ScreenModel =
            ScreenModel(
                screenId = screenId,
                source = "test",
                capturedAtEpochMs = 1,
                root =
                    UiNode(
                        visible = true,
                        children =
                            if (screenId == "home") {
                                listOf(UiNode(testTag = "open", visible = true))
                            } else {
                                listOf(UiNode(text = "Ready", visible = true))
                            },
                    ),
            )

        override fun onTap(selector: Selector) {
            if (selector == Selector.testTag("open")) screenId = "ready"
        }
    }
}
