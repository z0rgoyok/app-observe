package dev.appobserve.bridge.android

import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.ArrayDeque

internal object BridgePayloadShapePolicy {
    fun requireSerializedScreenModel(body: JSONObject) {
        val bytes = body.toString().toByteArray(StandardCharsets.UTF_8).size
        requireBound(
            bytes <= BridgePayloadSizePolicy.maximumSerializedScreenModelBytes,
            "serialized screen model bytes",
        )
    }

    fun requireScreenModel(model: ScreenModel) {
        val strings = StringBudget()
        strings.add(model.screenId)
        strings.add(model.source)
        val pending = ArrayDeque<ScreenNodeAtDepth>()
        pending.addLast(ScreenNodeAtDepth(model.root, depth = 1))
        var nodeCount = 0
        var stateEntryCount = 0
        var textSpanCount = 0

        while (pending.isNotEmpty()) {
            val current = pending.removeLast()
            val node = current.node
            nodeCount += 1
            requireBound(
                nodeCount <= BridgePayloadSizePolicy.maximumScreenModelNodes,
                "screen model node count",
            )
            requireBound(
                current.depth <= BridgePayloadSizePolicy.maximumScreenModelDepth,
                "screen model depth",
            )
            requireBound(
                node.children.size <= BridgePayloadSizePolicy.maximumChildrenPerNode,
                "screen model children per node",
            )
            requireBound(
                node.textSpans.size <= BridgePayloadSizePolicy.maximumTextSpansPerNode,
                "screen model text spans per node",
            )
            textSpanCount += node.textSpans.size
            requireBound(
                textSpanCount <= BridgePayloadSizePolicy.maximumTotalTextSpans,
                "screen model total text spans",
            )
            requireBound(
                node.state.size <= BridgePayloadSizePolicy.maximumStateEntriesPerNode,
                "screen model state entries per node",
            )
            stateEntryCount += node.state.size
            requireBound(
                stateEntryCount <= BridgePayloadSizePolicy.maximumTotalStateEntries,
                "screen model total state entries",
            )
            addNodeStrings(node, strings)
            node.children.forEach { child ->
                pending.addLast(ScreenNodeAtDepth(child, current.depth + 1))
            }
        }
    }

    fun requireNodeSummaries(nodes: List<ScreenNode>) {
        requireBound(
            nodes.size <= BridgePayloadSizePolicy.maximumScreenModelNodes,
            "matched screen node count",
        )
        val strings = StringBudget()
        var stateEntryCount = 0
        var textSpanCount = 0
        nodes.forEach { node ->
            requireBound(
                node.textSpans.size <= BridgePayloadSizePolicy.maximumTextSpansPerNode,
                "matched screen node text spans",
            )
            textSpanCount += node.textSpans.size
            requireBound(
                textSpanCount <= BridgePayloadSizePolicy.maximumTotalTextSpans,
                "matched screen node total text spans",
            )
            requireBound(
                node.state.size <= BridgePayloadSizePolicy.maximumStateEntriesPerNode,
                "matched screen node state entries",
            )
            stateEntryCount += node.state.size
            requireBound(
                stateEntryCount <= BridgePayloadSizePolicy.maximumTotalStateEntries,
                "matched screen node total state entries",
            )
            addNodeStrings(node, strings)
        }
    }

    fun requireActionResult(result: ScreenActionResult) {
        val strings = StringBudget()
        strings.add(result.status)
        strings.add(result.stopReason)
        requireScreenModel(result.model)
        requireNodeSummaries(result.matchedNodes)
    }

    fun requireJsonShape(body: JSONObject) {
        val strings = StringBudget()
        val pending = ArrayDeque<JsonValueAtDepth>()
        pending.addLast(JsonValueAtDepth(body, depth = 1))
        var valueCount = 0

        while (pending.isNotEmpty()) {
            val current = pending.removeLast()
            valueCount += 1
            requireBound(
                valueCount <= BridgePayloadSizePolicy.maximumJsonValues,
                "response JSON value count",
            )
            requireBound(
                current.depth <= BridgePayloadSizePolicy.maximumJsonDepth,
                "response JSON depth",
            )
            when (val value = current.value) {
                null,
                JSONObject.NULL,
                is Number,
                is Boolean,
                -> {
                    Unit
                }

                is String -> {
                    strings.add(value)
                }

                is JSONObject -> {
                    requireBound(
                        value.length() <= BridgePayloadSizePolicy.maximumJsonContainerEntries,
                        "response JSON object entries",
                    )
                    val keys = value.keys()
                    while (keys.hasNext()) {
                        val key = keys.next()
                        strings.add(key)
                        pending.addLast(
                            JsonValueAtDepth(
                                value = value.opt(key),
                                depth = current.depth + 1,
                            ),
                        )
                    }
                }

                is JSONArray -> {
                    requireBound(
                        value.length() <= BridgePayloadSizePolicy.maximumJsonContainerEntries,
                        "response JSON array entries",
                    )
                    for (index in 0 until value.length()) {
                        pending.addLast(
                            JsonValueAtDepth(
                                value = value.opt(index),
                                depth = current.depth + 1,
                            ),
                        )
                    }
                }

                else -> {
                    failBound("response JSON value type")
                }
            }
        }
    }

    fun boundedDiagnostic(value: String): String =
        value.take(
            minOf(
                BridgePayloadSizePolicy.maximumStringCodeUnits,
                BridgePayloadSizePolicy.maximumStringUtf8Bytes / MAX_UTF8_BYTES_PER_CODE_UNIT,
            ),
        )

    private fun addNodeStrings(
        node: ScreenNode,
        strings: StringBudget,
    ) {
        strings.add(node.stableId)
        strings.add(node.testTag)
        strings.add(node.accessibilityId)
        strings.add(node.text)
        strings.add(node.contentDescription)
        strings.add(node.role)
        strings.add(node.source)
        node.textSpans.forEach { span ->
            strings.add(span.text)
            strings.add(span.colorHex)
        }
        node.state.forEach { (key, value) ->
            strings.add(key)
            strings.add(value)
        }
    }

    private class StringBudget {
        private var totalUtf8Bytes = 0

        fun add(value: String?) {
            if (value == null) {
                return
            }
            requireBound(
                value.length <= BridgePayloadSizePolicy.maximumStringCodeUnits,
                "payload string code units",
            )
            val utf8Bytes = value.toByteArray(StandardCharsets.UTF_8).size
            requireBound(
                utf8Bytes <= BridgePayloadSizePolicy.maximumStringUtf8Bytes,
                "payload string UTF-8 bytes",
            )
            totalUtf8Bytes += utf8Bytes
            requireBound(
                totalUtf8Bytes <= BridgePayloadSizePolicy.maximumTotalStringUtf8Bytes,
                "payload total string UTF-8 bytes",
            )
        }
    }

    private data class ScreenNodeAtDepth(
        val node: ScreenNode,
        val depth: Int,
    )

    private data class JsonValueAtDepth(
        val value: Any?,
        val depth: Int,
    )

    private fun requireBound(
        condition: Boolean,
        limit: String,
    ) {
        if (!condition) {
            failBound(limit)
        }
    }

    private fun failBound(limit: String): Nothing =
        throw ScreenBridgeFailure(
            statusCode = 500,
            category = "BRIDGE_INTERNAL_ERROR",
            message =
                "Embedded bridge payload exceeds bounded policy: $limit; " +
                    "serialized response maximum is " +
                    "${BridgePayloadSizePolicy.maximumSerializedResponseBytes} bytes",
            parameters =
                mapOf(
                    "payloadPolicyReason" to payloadPolicyReason(limit),
                ),
        )

    private fun payloadPolicyReason(limit: String): String =
        when (limit) {
            "screen model node count" -> AppObserveBridgePayloadPolicyReason.screenModelNodeCount
            "screen model depth" -> AppObserveBridgePayloadPolicyReason.screenModelDepth
            "screen model children per node" -> AppObserveBridgePayloadPolicyReason.screenModelChildrenPerNode
            "screen model text spans per node" -> AppObserveBridgePayloadPolicyReason.screenModelTextSpansPerNode
            "screen model total text spans" -> AppObserveBridgePayloadPolicyReason.screenModelTotalTextSpans
            "screen model state entries per node" -> AppObserveBridgePayloadPolicyReason.screenModelStateEntriesPerNode
            "screen model total state entries" -> AppObserveBridgePayloadPolicyReason.screenModelTotalStateEntries
            "matched screen node count" -> AppObserveBridgePayloadPolicyReason.matchedScreenNodeCount
            "matched screen node text spans" -> AppObserveBridgePayloadPolicyReason.screenModelTextSpansPerNode
            "matched screen node total text spans" -> AppObserveBridgePayloadPolicyReason.screenModelTotalTextSpans
            "matched screen node state entries" -> AppObserveBridgePayloadPolicyReason.matchedScreenNodeStateEntries
            "matched screen node total state entries" -> AppObserveBridgePayloadPolicyReason.matchedScreenNodeTotalStateEntries
            "serialized screen model bytes" -> AppObserveBridgePayloadPolicyReason.serializedScreenModelBytes
            "response JSON value count" -> AppObserveBridgePayloadPolicyReason.responseJsonValueCount
            "response JSON depth" -> AppObserveBridgePayloadPolicyReason.responseJsonDepth
            "response JSON object entries" -> AppObserveBridgePayloadPolicyReason.responseJsonObjectEntries
            "response JSON array entries" -> AppObserveBridgePayloadPolicyReason.responseJsonArrayEntries
            "response JSON value type" -> AppObserveBridgePayloadPolicyReason.responseJsonValueType
            "payload string code units" -> AppObserveBridgePayloadPolicyReason.payloadStringCodeUnits
            "payload string UTF-8 bytes" -> AppObserveBridgePayloadPolicyReason.payloadStringUtf8Bytes
            "payload total string UTF-8 bytes" -> AppObserveBridgePayloadPolicyReason.payloadTotalStringUtf8Bytes
            else -> AppObserveBridgePayloadPolicyReason.serializedResponseBytes
        }

    private const val MAX_UTF8_BYTES_PER_CODE_UNIT = 3
}
