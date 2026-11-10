package dev.appobserve.junit.testing

import dev.appobserve.junit.DirectoryArtifactStore
import dev.appobserve.junit.ScenarioContext
import dev.appobserve.junit.ScenarioDefinition
import dev.appobserve.junit.ScenarioRunResult
import dev.appobserve.junit.ScenarioStage
import dev.appobserve.junit.bridge.EmbeddedBridgeClient
import dev.appobserve.junit.bridge.LiveAndroidUi
import dev.appobserve.junit.bridge.ObservationKind
import dev.appobserve.junit.bridge.ObservationMatch
import dev.appobserve.junit.bridge.ScreenModel
import dev.appobserve.junit.bridge.Selector
import dev.appobserve.junit.bridge.UiNode
import dev.appobserve.junit.runScenario
import dev.appobserve.junit.scenarioStep
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.nio.file.Files
import java.nio.file.Path

/** Состояние фейкового приложения, с которым работает [ScriptedUiHarness]. */
interface ScriptedUiModel {
    fun snapshot(): ScreenModel

    fun onTap(selector: Selector) = Unit

    fun onScroll(selector: Selector) = Unit
}

data class ScriptedUiRunResult(
    val scenario: ScenarioRunResult,
    val artifactRoot: Path,
)

/**
 * JUnit-harness для проверки продуктового UI-драйвера без Android.
 *
 * Продукт описывает [ScriptedUiModel] и сам сценарий, а HTTP double bridge,
 * разбор protocol и запись artifacts остаются в app-observe.
 */
class ScriptedUiHarness(
    private val model: ScriptedUiModel,
    private val artifactRoot: Path? = null,
) : AutoCloseable {
    private val bridge =
        ScriptedBridgeServer { path, request ->
            when (path) {
                "/health" -> HEALTH
                "/observe" -> observe(request)
                "/snapshot" -> snapshot()
                "/tap-selector" -> tap(request)
                "/scroll-to-selector" -> scroll(request)
                else -> null
            }
        }

    fun run(
        scenarioId: String,
        runId: String,
        driveUi: (LiveAndroidUi, ScenarioContext) -> Unit,
    ): ScriptedUiRunResult {
        val artifacts = artifactRoot ?: Files.createTempDirectory("app-observe-scripted-ui-")
        val scenario =
            runScenario(
                definition =
                    ScenarioDefinition(
                        id = scenarioId,
                        steps =
                            listOf(
                                scenarioStep(
                                    id = "ui.drive",
                                    description = "Drive the application UI",
                                    stage = ScenarioStage.ACTION,
                                    run = { context -> driveUi(bridge.client, context) },
                                ),
                            ),
                    ),
                artifacts = DirectoryArtifactStore(artifacts),
                runId = runId,
            )
        return ScriptedUiRunResult(scenario = scenario, artifactRoot = artifacts)
    }

    override fun close() {
        bridge.close()
    }

    private fun observe(request: JsonObject?): String {
        val root = model.snapshot().root
        val projections =
            buildJsonArray {
                request
                    ?.get("queries")
                    ?.jsonArray
                    .orEmpty()
                    .forEach { query ->
                        val queryObject = query.jsonObject
                        val kind = observationKindByWireName(queryObject.string("kind"))
                        val match = observationMatchByWireName(queryObject.string("match"))
                        val value = queryObject.string("value")
                        add(
                            buildJsonObject {
                                put(
                                    "nodes",
                                    JsonArray(
                                        root
                                            ?.flattenNodes()
                                            .orEmpty()
                                            .filter { it.matches(kind, match, value) }
                                            .map(::encodeNode),
                                    ),
                                )
                            },
                        )
                    }
            }
        return buildJsonObject { put("projections", projections) }.toString()
    }

    private fun snapshot(): String =
        buildJsonObject {
            put("snapshot", JSON.encodeToJsonElement(ScreenModel.serializer(), model.snapshot()))
        }.toString()

    private fun tap(request: JsonObject?): String {
        model.onTap(request.requiredSelector())
        return actionJson(model.snapshot().screenId)
    }

    private fun scroll(request: JsonObject?): String {
        model.onScroll(request.requiredSelector())
        val requestedGestureCap =
            request
                ?.get("gestureCap")
                ?.jsonPrimitive
                ?.content
                ?.toIntOrNull()
                ?: 8
        return buildJsonObject {
            put("status", "success")
            put("attempts", 1)
            put("matchedCount", 1)
            put("screenId", model.snapshot().screenId)
            put("stopReason", null as String?)
            put(
                "scrollBudget",
                buildJsonObject {
                    put("requestedGestureCap", requestedGestureCap)
                    put("appliedGestureCap", 1)
                    put("performedSwipes", 1)
                },
            )
        }.toString()
    }

    private fun actionJson(screenId: String?): String =
        buildJsonObject {
            put("status", "success")
            put("attempts", 1)
            put("matchedCount", 1)
            put("screenId", screenId)
            put("stopReason", null as String?)
        }.toString()

    private fun encodeNode(node: UiNode): JsonObject = JSON.encodeToJsonElement(UiNode.serializer(), node).jsonObject

    private fun UiNode.matches(
        kind: ObservationKind,
        match: ObservationMatch,
        value: String,
    ): Boolean {
        val actual =
            when (kind) {
                ObservationKind.TEXT -> text
                ObservationKind.CONTENT_DESCRIPTION -> contentDescription
                ObservationKind.TEST_TAG -> testTag
            }
        return when (match) {
            ObservationMatch.EXACT -> actual == value
            ObservationMatch.CONTAINS -> actual?.contains(value) == true
        }
    }

    private fun UiNode.flattenNodes(): List<UiNode> = listOf(this) + children.flatMap { it.flattenNodes() }

    private fun JsonObject.string(name: String): String = get(name)?.jsonPrimitive?.content.orEmpty()

    private fun JsonObject?.requiredSelector(): Selector {
        val selector = this?.get("selector")?.jsonObject ?: error("selector is required")
        return Selector(
            kind = selector.string("kind"),
            value = selector.string("value"),
        )
    }

    private companion object {
        val JSON = Json

        const val HEALTH =
            """{"bridgeInstanceId":"bridge-1","protocolVersion":"18","backend":"test",""" +
                """"modelLevel":"full","scope":"app","capabilities":[]}"""
    }
}

private fun observationKindByWireName(value: String): ObservationKind =
    ObservationKind.entries.firstOrNull { it.wireName == value }
        ?: error("unsupported observation kind: $value")

private fun observationMatchByWireName(value: String): ObservationMatch =
    ObservationMatch.entries.firstOrNull { it.wireName == value }
        ?: error("unsupported observation match: $value")
