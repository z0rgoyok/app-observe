package dev.appobserve.bridge.android

import kotlin.math.abs

/**
 * The exact mutation required to bring an already materialised target into the interaction-safe
 * part of a particular scroll container.
 *
 * [direction] describes movement of the target in the viewport. Compose's `ScrollBy` sign is
 * derived from the same [delta] only at the boundary that invokes the semantic action.
 */
internal data class RequiredScrollMutation(
    val delta: ScrollTargetDelta,
    val direction: ScreenScrollDirection,
) {
    fun composeDelta(
        reverseHorizontal: Boolean,
        reverseVertical: Boolean,
    ): ScrollTargetDelta =
        ScrollTargetDelta(
            x = if (reverseHorizontal) -delta.x else delta.x,
            y = if (reverseVertical) -delta.y else delta.y,
        )
}

/**
 * Converts geometry into the direction in which the target has to move. A vertical semantic
 * container deliberately has no mutation for a target whose needed vertical displacement is
 * below the physical Compose scroll threshold.
 */
internal fun ScrollTargetDelta.requiredVerticalScrollMutation(minimumDelta: Float): RequiredScrollMutation? {
    if (abs(y) < minimumDelta) return null
    return RequiredScrollMutation(
        delta = this,
        direction = if (y > 0.0) ScreenScrollDirection.UP else ScreenScrollDirection.DOWN,
    )
}
