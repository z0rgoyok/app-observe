package dev.appobserve.bridge.android

internal object BridgeExecutionTimingPolicy {
    const val timerCapacityMillis = Int.MAX_VALUE.toLong()
    const val responseTransmissionReserveMillis = 100L

    const val requestAdmissionDefaultMillis = 3_000L
    const val requestProcessingMillis =
        requestAdmissionDefaultMillis - responseTransmissionReserveMillis
    const val healthDefaultMillis = 3_000L
    const val awaitIdleDefaultMillis = 3_000L
    const val selectorQueryDefaultMillis = 3_000L
    const val screenModelSnapshotDefaultMillis = 3_000L
    const val tapSelectorDefaultMillis = 3_000L
    const val scrollToSelectorDefaultMillis = 3_000L
    const val setTextSelectorDefaultMillis = 3_000L
    const val shutdownDefaultMillis = 3_000L
    const val unsupportedEndpointDefaultMillis = 3_000L

    init {
        require(responseTransmissionReserveMillis in 1 until requestAdmissionDefaultMillis)
        listOf(
            requestAdmissionDefaultMillis,
            healthDefaultMillis,
            awaitIdleDefaultMillis,
            selectorQueryDefaultMillis,
            screenModelSnapshotDefaultMillis,
            tapSelectorDefaultMillis,
            scrollToSelectorDefaultMillis,
            setTextSelectorDefaultMillis,
            shutdownDefaultMillis,
            unsupportedEndpointDefaultMillis,
        ).forEach { defaultMillis ->
            require(defaultMillis in 1..timerCapacityMillis)
        }
    }

    fun handlerTimeoutMillis(requestedMillis: Long): Long {
        require(requestedMillis in 1..timerCapacityMillis) {
            "timeoutMs must fit timer capacity"
        }
        if (requestedMillis == 1L) return requestedMillis
        val responseReserve =
            minOf(
                responseTransmissionReserveMillis,
                maxOf(1L, requestedMillis / 10L),
            )
        return requestedMillis - responseReserve
    }

    fun defaultFor(path: String): Long =
        when (path) {
            "/health" -> healthDefaultMillis
            "/await-idle" -> awaitIdleDefaultMillis
            "/observe" -> selectorQueryDefaultMillis
            "/snapshot" -> screenModelSnapshotDefaultMillis
            "/tap-selector" -> tapSelectorDefaultMillis
            "/scroll-to-selector" -> scrollToSelectorDefaultMillis
            "/set-text-selector" -> setTextSelectorDefaultMillis
            "/shutdown" -> shutdownDefaultMillis
            else -> unsupportedEndpointDefaultMillis
        }
}
