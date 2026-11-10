package dev.appobserve.bridge.android

import org.json.JSONArray
import org.json.JSONObject

internal object ScreenModelJsonCodec {
    fun capabilities(provider: ScreenModelProvider): JSONArray = JSONArray(provider.capabilities.map(ScreenModelCapability::wireValue))

    fun failureCategories(): JSONArray =
        JSONArray()
            .put("BRIDGE_UNAVAILABLE")
            .put("PROTOCOL_ERROR")
            .put("OPERATION_TIMEOUT")
            .put("APP_NOT_IDLE")
            .put("SCREEN_MODEL_ABSENT")
            .put("SELECTOR_UNSUPPORTED")
            .put("MULTIPLE_MATCHES")
            .put("TARGET_ABSENT")
            .put("ACTION_UNAVAILABLE")
            .put("PROOF_FAILED")
            .put("RELEASE_SAFETY_VIOLATION")
            .put("BRIDGE_INTERNAL_ERROR")
            .put("BRIDGE_INSTANCE_MISMATCH")
            .put("NETWORK_BINDING_NOT_READY")
            .put("NETWORK_BINDING_CONFLICT")
            .put("NETWORK_BINDING_STALE")
            .put("NETWORK_BINDING_EXPIRED")
            .put("NETWORK_BINDING_CONSUMER_FAILURE")

    fun errorResponse(
        config: AppObserveBridgeServerConfig,
        modelLevel: String,
        category: String,
        message: String,
        error: Throwable? = null,
        parameters: Map<String, String> = emptyMap(),
    ): JSONObject {
        val errorJson =
            JSONObject()
                .put("category", category)
                .put("message", BridgePayloadShapePolicy.boundedDiagnostic(message))
                .put("parameters", JSONObject(parameters))
        if (error != null) {
            errorJson
                .put(
                    "exceptionClass",
                    BridgePayloadShapePolicy.boundedDiagnostic(error::class.java.name),
                ).put(
                    "stackTrace",
                    BridgePayloadShapePolicy.boundedDiagnostic(
                        error.stackTraceToString().take(MAX_STACK_TRACE_CHARS),
                    ),
                )
        }
        return JSONObject()
            .put("backend", config.backendName)
            .put("modelLevel", modelLevel)
            .put("error", errorJson)
    }

    fun queryResponse(
        config: AppObserveBridgeServerConfig,
        result: ScreenObservationResult,
    ): JSONObject {
        result.projections.forEach { projection ->
            BridgePayloadShapePolicy.requireNodeSummaries(projection.nodes)
        }
        return JSONObject()
            .put("backend", config.backendName)
            .put("modelLevel", MODEL_LEVEL)
            .put("scope", "currentAppProcess")
            .put("capturedAtEpochMs", result.capturedAtEpochMs)
            .put("screenId", result.screenId)
            .put("source", result.source)
            .put(
                "projections",
                JSONArray(
                    result.projections.map { projection ->
                        JSONObject()
                            .put("queryId", projection.queryId)
                            .put("matchedCount", projection.nodes.size)
                            .put("nodes", JSONArray(projection.nodes.map { node -> node.toJsonSummary() }))
                    },
                ),
            )
    }

    fun snapshotResponse(
        config: AppObserveBridgeServerConfig,
        model: ScreenModel,
    ): JSONObject {
        BridgePayloadShapePolicy.requireScreenModel(model)
        val snapshot = model.toJson().also { BridgePayloadShapePolicy.requireSerializedScreenModel(it) }
        return JSONObject()
            .put("backend", config.backendName)
            .put("modelLevel", MODEL_LEVEL)
            .put("scope", "currentAppProcess")
            .put("snapshot", snapshot)
    }

    fun ScreenActionResult.toJson(config: AppObserveBridgeServerConfig): JSONObject {
        BridgePayloadShapePolicy.requireActionResult(this)
        val proofSnapshot = model.toJson().also { BridgePayloadShapePolicy.requireSerializedScreenModel(it) }
        return JSONObject()
            .put("status", status)
            .put("stopReason", stopReason)
            .put("attempts", attempts)
            .put("backend", config.backendName)
            .put("modelLevel", MODEL_LEVEL)
            .put("scope", "currentAppProcess")
            .put("screenId", model.screenId)
            .put("source", model.source)
            .put("matchedCount", matchedNodes.size)
            .put("nodes", JSONArray(matchedNodes.map { node -> node.toJsonSummary() }))
            .put("proofSnapshot", proofSnapshot)
            .apply {
                scrollBudget?.let { budget ->
                    put(
                        "scrollBudget",
                        JSONObject()
                            .put("requestedGestureCap", budget.requestedGestureCap)
                            .put("appliedGestureCap", budget.appliedGestureCap)
                            .put("performedSwipes", budget.performedSwipes),
                    )
                }
            }
    }

    fun JSONObject.toScreenSelector(): ScreenSelector {
        val kindValue = getString("kind")
        val kind =
            ScreenSelectorKind.entries.firstOrNull { item -> item.wireValue == kindValue }
                ?: throw IllegalArgumentException("Unsupported selector kind: $kindValue")
        val value = getString("value")
        require(value.isNotBlank()) { "selector value must not be blank" }
        return ScreenSelector(kind = kind, value = value)
    }

    fun JSONObject.requiredSelector(): ScreenSelector =
        optJSONObject("selector")?.toScreenSelector()
            ?: throw IllegalArgumentException("selector object is required")

    fun JSONObject.toScreenObservationQuery(): ScreenObservationQuery {
        val queries =
            optJSONArray("queries")
                ?: throw IllegalArgumentException("queries array is required")
        val entries =
            (0 until queries.length()).map { index ->
                val item =
                    queries.optJSONObject(index)
                        ?: throw IllegalArgumentException("queries[$index] must be object")
                val kindValue = item.getString("kind")
                val kind =
                    ScreenObservationKind.entries.firstOrNull { it.wireValue == kindValue }
                        ?: throw IllegalArgumentException("Unsupported observation kind: $kindValue")
                val matchValue = item.getString("match")
                val match =
                    ScreenObservationMatch.entries.firstOrNull { it.wireValue == matchValue }
                        ?: throw IllegalArgumentException("Unsupported observation match: $matchValue")
                ScreenObservationQueryEntry(
                    id = item.getString("id"),
                    kind = kind,
                    value = item.getString("value"),
                    match = match,
                    normalizeWhitespace = item.getBoolean("normalizeWhitespace"),
                )
            }
        return ScreenObservationQuery(entries)
    }

    private fun ScreenModel.toJson(): JSONObject =
        JSONObject()
            .put("screenId", screenId ?: JSONObject.NULL)
            .put("source", source)
            .put("capturedAtEpochMs", capturedAtEpochMs)
            .put("root", root.toJsonTree())

    private fun ScreenNode.toJsonTree(): JSONObject =
        toJsonSummary()
            .put("state", JSONObject(state))
            .put(
                "textSpans",
                JSONArray(
                    textSpans.map { span ->
                        JSONObject()
                            .put("start", span.start)
                            .put("end", span.end)
                            .put("text", span.text)
                            .put("colorHex", span.colorHex ?: JSONObject.NULL)
                    },
                ),
            ).put("children", JSONArray(children.map { child -> child.toJsonTree() }))

    private fun ScreenNode.toJsonSummary(): JSONObject =
        JSONObject()
            .put("stableId", stableId ?: JSONObject.NULL)
            .put("testTag", testTag ?: JSONObject.NULL)
            .put("accessibilityId", accessibilityId ?: JSONObject.NULL)
            .put("text", text ?: JSONObject.NULL)
            .put("contentDescription", contentDescription ?: JSONObject.NULL)
            .put("role", role ?: JSONObject.NULL)
            .put("state", JSONObject(state))
            .put("bounds", bounds?.toJson() ?: JSONObject.NULL)
            .put("visible", visible ?: JSONObject.NULL)
            .put("scrollable", scrollable ?: JSONObject.NULL)
            .put("clickable", clickable ?: JSONObject.NULL)
            .put("enabled", enabled ?: JSONObject.NULL)
            .put("source", source ?: "android-compose-semantics")

    private fun ScreenSelector.toJson(): JSONObject =
        JSONObject()
            .put("kind", kind.wireValue)
            .put("value", value)

    private fun ScreenBounds.toJson(): JSONObject =
        JSONObject()
            .put("left", left)
            .put("top", top)
            .put("right", right)
            .put("bottom", bottom)

    private fun ScreenInteractionGeometry.toJson(): JSONObject =
        JSONObject()
            .put("targetBounds", targetBounds.toJson())
            .put("scrollViewport", scrollViewport.toJson())
            .put("interactionViewport", interactionViewport.toJson())
            .put(
                "viewportChain",
                JSONArray().apply {
                    viewportChain.forEach { viewport ->
                        put(
                            JSONObject()
                                .put("ownerId", viewport.ownerId)
                                .put(
                                    "kind",
                                    when (viewport.kind) {
                                        ScreenInteractionViewportKind.ROOT -> "root"
                                        ScreenInteractionViewportKind.SCROLL_OWNER -> "scrollOwner"
                                    },
                                ).put("bounds", viewport.bounds.toJson())
                                .put(
                                    "axes",
                                    JSONObject()
                                        .put("horizontal", viewport.axes.horizontal)
                                        .put("vertical", viewport.axes.vertical),
                                ),
                        )
                    }
                },
            )

    private const val MODEL_LEVEL = "composeSemantics"
    private const val MAX_STACK_TRACE_CHARS = 8_000
}
