package dev.appobserve.bridge.android

internal object AppObserveBridgeContract {
    const val protocolVersion: String = "18"
    const val maximumSerializedScreenModelBytes: Int = 524288
    const val maximumSerializedResponseBytes: Int = 1048576
    const val maximumScreenModelNodes: Int = 2048
    const val maximumScreenModelDepth: Int = 256
    const val maximumChildrenPerNode: Int = 512
    const val maximumTextSpansPerNode: Int = 512
    const val maximumTotalTextSpans: Int = 4096
    const val maximumStateEntriesPerNode: Int = 64
    const val maximumTotalStateEntries: Int = 4096
    const val maximumStringCodeUnits: Int = 32768
    const val maximumStringUtf8Bytes: Int = 65536
    const val maximumTotalStringUtf8Bytes: Int = 524288
    const val maximumJsonValues: Int = 100000
    const val maximumJsonContainerEntries: Int = 4096
    const val jsonFramingDepthPerScreenNode: Int = 2
    const val jsonFramingDepthOverhead: Int = 16
    const val maximumJsonDepth: Int =
        maximumScreenModelDepth * jsonFramingDepthPerScreenNode + jsonFramingDepthOverhead
}

internal object AppObserveBridgePayloadPolicyReason {
    const val screenModelNodeCount: String = "screen-model-node-count"
    const val screenModelDepth: String = "screen-model-depth"
    const val screenModelChildrenPerNode: String = "screen-model-children-per-node"
    const val screenModelTextSpansPerNode: String = "screen-model-text-spans-per-node"
    const val screenModelTotalTextSpans: String = "screen-model-total-text-spans"
    const val screenModelStateEntriesPerNode: String = "screen-model-state-entries-per-node"
    const val screenModelTotalStateEntries: String = "screen-model-total-state-entries"
    const val matchedScreenNodeCount: String = "matched-screen-node-count"
    const val matchedScreenNodeStateEntries: String = "matched-screen-node-state-entries"
    const val matchedScreenNodeTotalStateEntries: String = "matched-screen-node-total-state-entries"
    const val serializedScreenModelBytes: String = "serialized-screen-model-bytes"
    const val screenModelBuildNodeCount: String = "screen-model-build-node-count"
    const val responseJsonValueCount: String = "response-json-value-count"
    const val responseJsonDepth: String = "response-json-depth"
    const val responseJsonObjectEntries: String = "response-json-object-entries"
    const val responseJsonArrayEntries: String = "response-json-array-entries"
    const val responseJsonValueType: String = "response-json-value-type"
    const val payloadTotalStringUtf8Bytes: String = "payload-total-string-utf-8-bytes"
    const val payloadStringCodeUnits: String = "payload-string-code-units"
    const val payloadStringUtf8Bytes: String = "payload-string-utf-8-bytes"
    const val serializedResponseBytes: String = "serialized-response-bytes"
    val all: Set<String> =
        setOf(
            screenModelNodeCount,
            screenModelDepth,
            screenModelChildrenPerNode,
            screenModelTextSpansPerNode,
            screenModelTotalTextSpans,
            screenModelStateEntriesPerNode,
            screenModelTotalStateEntries,
            matchedScreenNodeCount,
            matchedScreenNodeStateEntries,
            matchedScreenNodeTotalStateEntries,
            serializedScreenModelBytes,
            screenModelBuildNodeCount,
            responseJsonValueCount,
            responseJsonDepth,
            responseJsonObjectEntries,
            responseJsonArrayEntries,
            responseJsonValueType,
            payloadTotalStringUtf8Bytes,
            payloadStringCodeUnits,
            payloadStringUtf8Bytes,
            serializedResponseBytes,
        )
}
