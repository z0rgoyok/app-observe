package dev.appobserve.bridge.android

internal object BridgePayloadSizePolicy {
    const val maximumSerializedScreenModelBytes = AppObserveBridgeContract.maximumSerializedScreenModelBytes
    const val maximumSerializedResponseBytes = AppObserveBridgeContract.maximumSerializedResponseBytes
    const val maximumScreenModelNodes = AppObserveBridgeContract.maximumScreenModelNodes
    const val maximumScreenModelDepth = AppObserveBridgeContract.maximumScreenModelDepth
    const val maximumChildrenPerNode = AppObserveBridgeContract.maximumChildrenPerNode
    const val maximumTextSpansPerNode = AppObserveBridgeContract.maximumTextSpansPerNode
    const val maximumTotalTextSpans = AppObserveBridgeContract.maximumTotalTextSpans
    const val maximumStateEntriesPerNode = AppObserveBridgeContract.maximumStateEntriesPerNode
    const val maximumTotalStateEntries = AppObserveBridgeContract.maximumTotalStateEntries
    const val maximumStringCodeUnits = AppObserveBridgeContract.maximumStringCodeUnits
    const val maximumStringUtf8Bytes = AppObserveBridgeContract.maximumStringUtf8Bytes
    const val maximumTotalStringUtf8Bytes = AppObserveBridgeContract.maximumTotalStringUtf8Bytes
    const val maximumJsonValues = AppObserveBridgeContract.maximumJsonValues
    const val maximumJsonContainerEntries = AppObserveBridgeContract.maximumJsonContainerEntries
    const val maximumJsonDepth = AppObserveBridgeContract.maximumJsonDepth
}
