package dev.appobserve.bridge.android

import dev.appobserve.bridge.semantic.InteractionSafeTargetPlacement
import dev.appobserve.bridge.semantic.SemanticTraversalAxes
import dev.appobserve.bridge.semantic.SemanticTraversalBounds
import dev.appobserve.bridge.semantic.SemanticTraversalTargetPlacement
import dev.appobserve.bridge.semantic.SemanticTraversalViewport
import dev.appobserve.bridge.semantic.SemanticTraversalViewportKind

/**
 * Compatibility-facing bridge adapter around the shared placement resolver. Physical geometry is
 * owned by `semantic-traversal`, so the embedded provider and Runner cannot diverge on rounding,
 * safe edges or oversized targets.
 */
internal interface ScrollTargetVisibilityStrategy {
    fun interactionViewport(
        viewport: ScreenBounds,
        target: ScreenBounds,
        axes: ScrollTargetAxes,
    ): ScreenBounds

    fun isSatisfied(
        viewport: ScreenBounds,
        target: ScreenBounds,
        axes: ScrollTargetAxes,
    ): Boolean

    fun scrollDelta(
        viewport: ScreenBounds,
        target: ScreenBounds,
        axes: ScrollTargetAxes,
    ): ScrollTargetDelta
}

internal data class ScrollTargetDelta(
    val x: Double,
    val y: Double,
)

internal object InteractionSafeScrollTargetVisibilityStrategy : ScrollTargetVisibilityStrategy {
    override fun interactionViewport(
        viewport: ScreenBounds,
        target: ScreenBounds,
        axes: ScrollTargetAxes,
    ): ScreenBounds =
        resolve(viewport, target, axes)
            .levels
            .singleOrNull()
            ?.interactionViewport
            ?.toScreenBounds()
            ?: viewport

    override fun isSatisfied(
        viewport: ScreenBounds,
        target: ScreenBounds,
        axes: ScrollTargetAxes,
    ): Boolean = resolve(viewport, target, axes).satisfied

    override fun scrollDelta(
        viewport: ScreenBounds,
        target: ScreenBounds,
        axes: ScrollTargetAxes,
    ): ScrollTargetDelta {
        val level =
            resolve(viewport, target, axes).levels.singleOrNull()
                ?: return ScrollTargetDelta(x = 0.0, y = 0.0)
        return ScrollTargetDelta(x = level.delta.x, y = level.delta.y)
    }

    private fun resolve(
        viewport: ScreenBounds,
        target: ScreenBounds,
        axes: ScrollTargetAxes,
    ) = InteractionSafeTargetPlacement.resolve(
        target = target.toSemanticBounds(),
        viewportChain =
            listOf(
                SemanticTraversalViewport(
                    ownerId = "single-viewport",
                    kind = SemanticTraversalViewportKind.ROOT,
                    bounds = viewport.toSemanticBounds(),
                    axes = axes.toSemanticAxes(),
                ),
            ),
    )
}

internal fun ScreenBounds.toSemanticBounds(): SemanticTraversalBounds =
    projectBounds(
        left = left,
        top = top,
        right = right,
        bottom = bottom,
        factory = ::SemanticTraversalBounds,
    )

internal fun SemanticTraversalBounds.toScreenBounds(): ScreenBounds =
    projectBounds(
        left = left,
        top = top,
        right = right,
        bottom = bottom,
        factory = ::ScreenBounds,
    )

private fun <T> projectBounds(
    left: Double,
    top: Double,
    right: Double,
    bottom: Double,
    factory: (Double, Double, Double, Double) -> T,
): T = factory(left, top, right, bottom)

internal fun ScrollTargetAxes.toSemanticAxes(): SemanticTraversalAxes =
    SemanticTraversalAxes(
        horizontal = horizontal,
        vertical = vertical,
    )

internal fun ScreenInteractionGeometry.targetPlacement(): SemanticTraversalTargetPlacement? {
    if (viewportChain.isEmpty()) return null
    return InteractionSafeTargetPlacement
        .resolve(
            target = targetBounds.toSemanticBounds(),
            viewportChain =
                viewportChain.map { viewport ->
                    SemanticTraversalViewport(
                        ownerId = viewport.ownerId,
                        kind =
                            when (viewport.kind) {
                                ScreenInteractionViewportKind.ROOT -> SemanticTraversalViewportKind.ROOT
                                ScreenInteractionViewportKind.SCROLL_OWNER -> SemanticTraversalViewportKind.SCROLL_OWNER
                            },
                        bounds = viewport.bounds.toSemanticBounds(),
                        axes = viewport.axes.toSemanticAxes(),
                    )
                },
        ).takeIf(SemanticTraversalTargetPlacement::valid)
}
