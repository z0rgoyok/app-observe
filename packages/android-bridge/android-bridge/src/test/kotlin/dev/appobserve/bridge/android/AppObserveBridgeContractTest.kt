package dev.appobserve.bridge.android

import org.json.JSONObject
import java.io.File
import java.net.ServerSocket
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals

class AppObserveBridgeContractTest {
    @Test
    fun `Node client accepts every canonical route from the Android AAR`() {
        val repositoryRoot =
            generateSequence(File("").absoluteFile) { directory -> directory.parentFile }
                .first { directory -> File(directory, "test/support/bridge-contract-client.mjs").isFile }
        check(File(repositoryRoot, "dist/embedded-bridge.js").isFile) {
            "Build the Node package before running the Android contract test: npm run build"
        }
        val port = ServerSocket(0).use { it.localPort }
        AppObserveBridgeServer(
            config =
                AppObserveBridgeServerConfig(
                    port = port,
                    networkBinding = FakeNetworkBinding(),
                    startBarrier = FakeStartBarrier(),
                ),
            provider = FakeScreenModelProvider(),
        ).start().use {
            val process =
                ProcessBuilder(
                    "node",
                    File(repositoryRoot, "test/support/bridge-contract-client.mjs").absolutePath,
                    "http://127.0.0.1:$port",
                ).redirectErrorStream(true).start()
            check(process.waitFor(30, TimeUnit.SECONDS)) {
                process.destroyForcibly()
                "Node contract client did not finish within 30 seconds"
            }
            val output = process.inputStream.bufferedReader().readText()
            assertEquals(0, process.exitValue(), output)
        }
    }
}

private class FakeScreenModelProvider : ScreenModelProvider {
    private val model =
        ScreenModel(
            source = "contract-test",
            screenId = "screen",
            root = ScreenNode(testTag = "field", text = "hello", visible = true, enabled = true),
        )

    override val capabilities: Set<ScreenModelCapability> =
        setOf(
            ScreenModelCapability.AWAIT_IDLE,
            ScreenModelCapability.OBSERVE_SELECTORS,
            ScreenModelCapability.SCREEN_MODEL_SNAPSHOT,
            ScreenModelCapability.TAP_SELECTOR,
            ScreenModelCapability.SCROLL_TO_SELECTOR,
            ScreenModelCapability.SCROLL_TO_SELECTOR_GESTURE_CAP,
            ScreenModelCapability.SEMANTIC_SCROLL_CONDITION,
            ScreenModelCapability.SET_TEXT_SELECTOR,
            ScreenModelCapability.SET_FOCUSED_TEXT,
            ScreenModelCapability.ACTION_PROOF_SNAPSHOT,
            ScreenModelCapability.SHUTDOWN,
        )

    override fun awaitIdle(timeoutMs: Long) = Unit

    override fun currentScreenModel(timeoutMs: Long): ScreenModel = model

    override fun querySelectors(
        query: ScreenObservationQuery,
        timeoutMs: Long,
    ): ScreenObservationResult =
        ScreenObservationResult(
            screenId = model.screenId,
            source = model.source,
            projections =
                query.entries.map { entry ->
                    ScreenObservationProjection(
                        queryId = entry.id,
                        nodes = listOf(model.root),
                    )
                },
        )

    override fun tap(
        selector: ScreenSelector,
        timeoutMs: Long,
    ): ScreenActionResult = action()

    override fun setText(
        selector: ScreenSelector,
        text: String,
        timeoutMs: Long,
    ): ScreenActionResult = action()

    override fun setFocusedText(
        text: String,
        timeoutMs: Long,
    ): ScreenActionResult = action()

    override fun scrollTo(
        selector: ScreenSelector,
        terminalVisibility: ScreenScrollTerminalVisibility,
        gestureCap: Int,
        timeoutMs: Long,
    ): ScreenActionResult =
        action(
            scrollBudget =
                ScreenScrollBudgetEvidence(
                    requestedGestureCap = gestureCap,
                    appliedGestureCap = gestureCap,
                    performedSwipes = 0,
                ),
        )

    override fun semanticScroll(
        condition: ScreenScrollCondition,
        terminalVisibility: ScreenScrollTerminalVisibility,
        traversal: ScreenTraversalPolicy,
        timeoutMs: Long,
    ): ScreenActionResult = action()

    private fun action(scrollBudget: ScreenScrollBudgetEvidence? = null): ScreenActionResult =
        ScreenActionResult(
            status = "success",
            stopReason = "matched",
            attempts = 1,
            model = model,
            matchedNodes = listOf(model.root),
            scrollBudget = scrollBudget,
        )
}

private class FakeNetworkBinding : AppObserveNetworkBinding {
    private var state = "base"
    private var authority: JSONObject? = null
    private var epoch = 0
    private var routeRevision = 0
    private var leaseRevision = 0
    private var leaseRemainingMs: Long? = null
    private var route: JSONObject? = null
    private var sessionBinding: JSONObject? = null
    private val transitionHash = "0".repeat(64)

    override fun health(): JSONObject =
        JSONObject()
            .put("ready", true)
            .put("protocol", NETWORK_PROTOCOL)
            .put("maxSerializedMutationMs", 1000)

    override fun status(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject = receipt("status")

    override fun register(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject {
        authority = request.getJSONObject("authority")
        epoch = 1
        return receipt("register")
    }

    override fun renew(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject {
        leaseRevision += 1
        leaseRemainingMs = request.getLong("ttlMs")
        return receipt("renew")
    }

    override fun quiesce(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject {
        state = "quiesced"
        routeRevision += 1
        return receipt("quiesce")
    }

    override fun bind(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject {
        state = "bound"
        route = request.getJSONObject("route")
        sessionBinding = request.getJSONObject("sessionBinding")
        routeRevision += 1
        leaseRevision += 1
        leaseRemainingMs = 600_000
        return receipt("bind")
    }

    override fun terminalQuiesce(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject {
        state = "terminalQuiesced"
        routeRevision += 1
        return receipt("terminal-quiesce")
    }

    override fun restore(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject {
        state = "base"
        route = null
        sessionBinding = null
        leaseRemainingMs = null
        routeRevision += 1
        return receipt("restore")
    }

    private fun receipt(operation: String): JSONObject =
        JSONObject()
            .put("protocol", NETWORK_PROTOCOL)
            .put("operation", operation)
            .put("ready", true)
            .put("state", state)
            .put("authority", authority ?: JSONObject.NULL)
            .put("targetLocalFencingEpoch", epoch)
            .put("routeRevision", routeRevision)
            .put("leaseRevision", leaseRevision)
            .put("leaseRemainingMs", leaseRemainingMs ?: JSONObject.NULL)
            .put("route", route ?: JSONObject.NULL)
            .put("sessionBinding", sessionBinding ?: JSONObject.NULL)
            .put("transitionHash", transitionHash)
            .put("tombstone", JSONObject.NULL)

    private companion object {
        const val NETWORK_PROTOCOL = "run-scoped-application-network-binding-v1"
    }
}

private class FakeStartBarrier : AppObserveStartBarrier {
    private var state = "waiting"
    private var activation: JSONObject? = null

    override fun health(): JSONObject =
        JSONObject()
            .put("ready", true)
            .put("protocol", START_BARRIER_PROTOCOL)
            .put("state", state)

    override fun status(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject = response("status")

    override fun activate(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject {
        state = "activated"
        activation =
            JSONObject()
                .put("baselineId", request.getString("baselineId"))
                .put("adapterId", request.getString("adapterId"))
                .put("mappingDigest", request.getString("mappingDigest"))
                .put("networkTransitionHash", "0".repeat(64))
        return response("activate")
    }

    private fun response(operation: String): JSONObject =
        JSONObject()
            .put("protocol", START_BARRIER_PROTOCOL)
            .put("operation", operation)
            .put("ready", true)
            .put("state", state)
            .put("activation", activation ?: JSONObject.NULL)

    private companion object {
        const val START_BARRIER_PROTOCOL = "run-scoped-application-start-barrier-v1"
    }
}
