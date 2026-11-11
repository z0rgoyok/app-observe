package dev.appobserve.bridge.semantic

import kotlin.math.min

/**
 * Canonical geometry for semantic scrolling. Platform adapters provide raw bounds and scroll
 * owners; completion, proof and the corrective gesture consume the same placement result.
 */
data class SemanticTraversalBounds(
    val left: Double,
    val top: Double,
    val right: Double,
    val bottom: Double,
) {
    fun hasFiniteCoordinates(): Boolean = listOf(left, top, right, bottom).all(Double::isFinite)

    fun hasPositiveSize(): Boolean = right > left && bottom > top
}

data class SemanticTraversalAxes(
    val horizontal: Boolean,
    val vertical: Boolean,
)

enum class SemanticTraversalViewportKind {
    ROOT,
    SCROLL_OWNER,
}

/**
 * The chain is ordered from the outer root constraint towards the innermost scroll owner.
 * Root constrains visibility but is never a mutation target.
 */
data class SemanticTraversalViewport(
    val ownerId: String,
    val kind: SemanticTraversalViewportKind,
    val bounds: SemanticTraversalBounds,
    val axes: SemanticTraversalAxes,
) {
    init {
        require(ownerId.isNotBlank()) { "semantic traversal viewport ownerId must not be blank" }
    }
}

data class SemanticTraversalDelta(
    val x: Double,
    val y: Double,
) {
    fun hasMeaningfulComponent(): Boolean =
        kotlin.math.abs(x) > EDGE_TOLERANCE_PX ||
            kotlin.math.abs(y) > EDGE_TOLERANCE_PX

    private companion object {
        const val EDGE_TOLERANCE_PX = 1.0
    }
}

data class SemanticTraversalPlacementLevel(
    val viewport: SemanticTraversalViewport,
    val interactionViewport: SemanticTraversalBounds,
    val satisfied: Boolean,
    val delta: SemanticTraversalDelta,
)

data class SemanticTraversalTargetPlacement(
    val valid: Boolean,
    val levels: List<SemanticTraversalPlacementLevel>,
) {
    val satisfied: Boolean
        get() = valid && levels.all(SemanticTraversalPlacementLevel::satisfied)

    /**
     * Corrects the nearest unsatisfied scroll owner first. Once every mutable owner is safe, an
     * unsatisfied root constraint is corrected by the outermost scroll owner that can move the
     * target relative to the screen.
     */
    fun nextCorrection(): SemanticTraversalPlacementCorrection? {
        if (!valid || satisfied) return null
        levels
            .asReversed()
            .firstOrNull { level ->
                level.viewport.kind == SemanticTraversalViewportKind.SCROLL_OWNER &&
                    !level.satisfied && level.delta.hasMeaningfulComponent()
            }?.let { level ->
                return SemanticTraversalPlacementCorrection(
                    ownerId = level.viewport.ownerId,
                    delta = level.delta,
                )
            }

        val root =
            levels.firstOrNull { it.viewport.kind == SemanticTraversalViewportKind.ROOT }
                ?: return null
        if (root.satisfied) return null
        val outermostOwner =
            levels.firstOrNull {
                it.viewport.kind == SemanticTraversalViewportKind.SCROLL_OWNER &&
                    it.viewport.correctableDelta(root.delta).hasMeaningfulComponent()
            } ?: return null
        return SemanticTraversalPlacementCorrection(
            ownerId = outermostOwner.viewport.ownerId,
            delta = outermostOwner.viewport.correctableDelta(root.delta),
        )
    }
}

private fun SemanticTraversalViewport.correctableDelta(delta: SemanticTraversalDelta): SemanticTraversalDelta =
    SemanticTraversalDelta(
        x = if (axes.horizontal) delta.x else 0.0,
        y = if (axes.vertical) delta.y else 0.0,
    )

data class SemanticTraversalPlacementCorrection(
    val ownerId: String,
    val delta: SemanticTraversalDelta,
)

/**
 * One owner of interaction-safe target placement. The edge tolerance is part of the algorithm,
 * rather than a platform-specific proof shortcut, so an accepted bridge result cannot be rejected
 * by Runner for the same raw geometry.
 */
object InteractionSafeTargetPlacement {
    private const val SAFE_EDGE_RATIO = 0.15
    private const val EDGE_TOLERANCE_PX = 1.0

    fun resolve(
        target: SemanticTraversalBounds,
        viewportChain: List<SemanticTraversalViewport>,
    ): SemanticTraversalTargetPlacement {
        val validChain =
            viewportChain.isNotEmpty() &&
                viewportChain.first().kind == SemanticTraversalViewportKind.ROOT &&
                viewportChain.drop(1).all { viewport ->
                    viewport.kind == SemanticTraversalViewportKind.SCROLL_OWNER
                } &&
                viewportChain.map(SemanticTraversalViewport::ownerId).distinct().size == viewportChain.size &&
                target.hasFiniteCoordinates() &&
                target.hasPositiveSize() &&
                viewportChain.all { viewport ->
                    viewport.bounds.hasFiniteCoordinates() && viewport.bounds.hasPositiveSize()
                }
        if (!validChain) return SemanticTraversalTargetPlacement(valid = false, levels = emptyList())

        return SemanticTraversalTargetPlacement(
            valid = true,
            levels =
                viewportChain.map { viewport ->
                    resolveLevel(
                        viewport = viewport,
                        target = target,
                    )
                },
        )
    }

    private fun resolveLevel(
        viewport: SemanticTraversalViewport,
        target: SemanticTraversalBounds,
    ): SemanticTraversalPlacementLevel {
        val interactionViewport =
            interactionViewport(
                viewport = viewport.bounds,
                target = target,
                axes = viewport.axes,
            )
        val horizontal =
            resolveAxisPlacement(
                viewportStart = interactionViewport.left,
                viewportEnd = interactionViewport.right,
                targetStart = target.left,
                targetEnd = target.right,
            )
        val vertical =
            resolveAxisPlacement(
                viewportStart = interactionViewport.top,
                viewportEnd = interactionViewport.bottom,
                targetStart = target.top,
                targetEnd = target.bottom,
            )
        return SemanticTraversalPlacementLevel(
            viewport = viewport,
            interactionViewport = interactionViewport,
            satisfied = horizontal.satisfied && vertical.satisfied,
            delta =
                SemanticTraversalDelta(
                    x = if (viewport.axes.horizontal) horizontal.delta else 0.0,
                    y = if (viewport.axes.vertical) vertical.delta else 0.0,
                ),
        )
    }

    private fun interactionViewport(
        viewport: SemanticTraversalBounds,
        target: SemanticTraversalBounds,
        axes: SemanticTraversalAxes,
    ): SemanticTraversalBounds {
        val horizontalInset = if (axes.horizontal) safeInset(viewport.width(), target.width()) else 0.0
        val verticalInset = if (axes.vertical) safeInset(viewport.height(), target.height()) else 0.0
        return SemanticTraversalBounds(
            left = viewport.left + horizontalInset,
            top = viewport.top + verticalInset,
            right = viewport.right - horizontalInset,
            bottom = viewport.bottom - verticalInset,
        )
    }

    private fun resolveAxisPlacement(
        viewportStart: Double,
        viewportEnd: Double,
        targetStart: Double,
        targetEnd: Double,
    ): AxisPlacement {
        val viewportSize = viewportEnd - viewportStart
        val targetSize = targetEnd - targetStart
        if (viewportSize <= 0.0 || targetSize <= 0.0) return AxisPlacement(false, 0.0)
        val satisfied =
            if (targetSize <= viewportSize) {
                targetStart >= viewportStart - EDGE_TOLERANCE_PX &&
                    targetEnd <= viewportEnd + EDGE_TOLERANCE_PX
            } else {
                targetStart <= viewportStart + EDGE_TOLERANCE_PX &&
                    targetEnd >= viewportEnd - EDGE_TOLERANCE_PX
            }
        return AxisPlacement(
            satisfied = satisfied,
            delta =
                if (satisfied) {
                    0.0
                } else {
                    axisScrollDelta(
                        viewportStart = viewportStart,
                        viewportEnd = viewportEnd,
                        targetStart = targetStart,
                        targetEnd = targetEnd,
                    )
                },
        )
    }

    private fun axisScrollDelta(
        viewportStart: Double,
        viewportEnd: Double,
        targetStart: Double,
        targetEnd: Double,
    ): Double {
        val startDelta = targetStart - viewportStart
        val endDelta = targetEnd - viewportEnd
        val sameDirection =
            (startDelta < 0.0 && endDelta < 0.0) ||
                (startDelta > 0.0 && endDelta > 0.0)
        if (!sameDirection) return 0.0
        return if (kotlin.math.abs(startDelta) < kotlin.math.abs(endDelta)) startDelta else endDelta
    }

    private fun safeInset(
        viewportSize: Double,
        targetSize: Double,
    ): Double {
        if (viewportSize <= 0.0 || targetSize <= 0.0) return 0.0
        val availableInset = (viewportSize - targetSize) / 2.0
        if (availableInset <= 0.0) return 0.0
        return min(viewportSize * SAFE_EDGE_RATIO, availableInset)
    }

    private data class AxisPlacement(
        val satisfied: Boolean,
        val delta: Double,
    )

    private fun SemanticTraversalBounds.width(): Double = right - left

    private fun SemanticTraversalBounds.height(): Double = bottom - top
}
