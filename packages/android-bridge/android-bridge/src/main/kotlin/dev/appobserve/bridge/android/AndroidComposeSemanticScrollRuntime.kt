package dev.appobserve.bridge.android

internal object AndroidComposeSemanticScrollRuntimePolicy {
    const val attemptTimeoutMs = 3_000L
    const val progressPollMs = 50L
    const val minimumDelta = 1f
    const val minimumProgress = 0.5f
    const val viewportFraction = 0.8f
}

/**
 * Infrastructure boundary of semantic traversal.
 *
 * Observations contain immutable data only. A mutation command is resolved against the current
 * live Compose tree again immediately before dispatch.
 */
internal interface AndroidComposeSemanticScrollRuntime {
    fun observe(deadline: MonotonicExecutionDeadline): AndroidComposeSemanticObservation

    fun applyScroll(
        deadline: MonotonicExecutionDeadline,
        command: AndroidComposeSemanticScrollCommand,
    ): AndroidComposeSemanticScrollDispatch
}

internal data class AndroidComposeSemanticObservation(
    val proofContext: AndroidComposeActionProofContext,
    val nodes: List<AndroidComposeSemanticNodeSnapshot>,
)

internal data class AndroidComposeActionProofContext(
    val screenId: String,
    val activityInstanceId: Int,
    val activityState: String,
    val packageName: String,
)

/**
 * Engine-facing range snapshot. Directional reachability is normalized into target movement
 * coordinates at the Android adapter boundary, so engine decisions never depend on Compose's
 * `reverseScrolling`.
 */
internal data class AndroidComposeVerticalScrollSnapshot(
    val value: Float,
    val maxValue: Float,
    val canMoveTargetUp: Boolean,
    val canMoveTargetDown: Boolean,
    val distanceToTargetUpBoundary: Float,
    val distanceToTargetDownBoundary: Float,
    val actionAvailable: Boolean,
)

internal data class AndroidComposeVerticalScrollRange(
    val value: Float,
    val maxValue: Float,
    val reverseScrolling: Boolean,
) {
    fun canMoveTarget(direction: ScreenScrollDirection): Boolean = distanceToTargetBoundary(direction) > 0f

    fun distanceToTargetBoundary(direction: ScreenScrollDirection): Float {
        val targetDelta = if (direction == ScreenScrollDirection.UP) 1f else -1f
        val rangeDelta = if (reverseScrolling) -targetDelta else targetDelta
        return if (rangeDelta > 0f) {
            (maxValue - value).coerceAtLeast(0f)
        } else {
            value.coerceAtLeast(0f)
        }
    }
}

internal data class AndroidComposeSemanticNodeSnapshot(
    val stableId: String,
    val composeRootId: String,
    val screenNode: ScreenNode,
    val verticalScroll: AndroidComposeVerticalScrollSnapshot?,
    val effectiveViewportBounds: ScreenBounds?,
)

internal data class AndroidComposeSemanticScrollCommand(
    val composeRootId: String,
    val containerStableId: String,
    val targetStableId: String?,
    val direction: ScreenScrollDirection,
    /** Movement required from the target in viewport coordinates. */
    val targetDelta: ScrollTargetDelta,
)

internal sealed interface AndroidComposeSemanticScrollDispatch {
    data object Applied : AndroidComposeSemanticScrollDispatch

    data object ContainerLost : AndroidComposeSemanticScrollDispatch

    data object ActionUnavailable : AndroidComposeSemanticScrollDispatch

    data object DeadlineExpired : AndroidComposeSemanticScrollDispatch
}
