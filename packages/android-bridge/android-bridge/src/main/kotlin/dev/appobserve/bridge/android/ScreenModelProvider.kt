package dev.appobserve.bridge.android

interface ScreenModelProvider {
    val capabilities: Set<ScreenModelCapability>
        get() =
            setOf(
                ScreenModelCapability.AWAIT_IDLE,
                ScreenModelCapability.OBSERVE_SELECTORS,
                ScreenModelCapability.SCREEN_MODEL_SNAPSHOT,
                ScreenModelCapability.ACTION_PROOF_SNAPSHOT,
                ScreenModelCapability.SHUTDOWN,
            )

    fun awaitIdle(timeoutMs: Long) = Unit

    fun currentScreenModel(timeoutMs: Long): ScreenModel

    fun querySelectors(
        query: ScreenObservationQuery,
        timeoutMs: Long,
    ): ScreenObservationResult

    fun tap(
        selector: ScreenSelector,
        timeoutMs: Long,
    ): ScreenActionResult =
        throw ScreenBridgeFailure(
            category = "ACTION_UNAVAILABLE",
            message = "tap selector action is not provided by current screen model provider",
        )

    fun scrollTo(
        selector: ScreenSelector,
        terminalVisibility: ScreenScrollTerminalVisibility,
        gestureCap: Int,
        timeoutMs: Long,
    ): ScreenActionResult {
        BridgeScrollBudget.requireSupported(gestureCap)
        throw ScreenBridgeFailure(
            category = "ACTION_UNAVAILABLE",
            message = "scrollTo selector action is not provided by current screen model provider",
        )
    }

    fun semanticScroll(
        condition: ScreenScrollCondition,
        terminalVisibility: ScreenScrollTerminalVisibility,
        traversal: ScreenTraversalPolicy,
        timeoutMs: Long,
    ): ScreenActionResult =
        throw ScreenBridgeFailure(
            category = "ACTION_UNAVAILABLE",
            message = "semantic scroll condition is not provided by current screen model provider",
        )

    fun setText(
        selector: ScreenSelector,
        text: String,
        timeoutMs: Long,
    ): ScreenActionResult =
        throw ScreenBridgeFailure(
            category = "ACTION_UNAVAILABLE",
            message = "setText selector action is not provided by current screen model provider",
        )

    fun setFocusedText(
        text: String,
        timeoutMs: Long,
    ): ScreenActionResult =
        throw ScreenBridgeFailure(
            category = "ACTION_UNAVAILABLE",
            message = "setFocusedText action is not provided by current screen model provider",
        )
}
