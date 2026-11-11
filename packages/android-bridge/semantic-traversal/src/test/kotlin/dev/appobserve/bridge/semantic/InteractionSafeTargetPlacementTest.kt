package dev.appobserve.bridge.semantic

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class InteractionSafeTargetPlacementTest {
    private val root = viewport("root", SemanticTraversalViewportKind.ROOT, 0.0, 0.0, 1000.0, 1000.0)
    private val outer = viewport("outer", SemanticTraversalViewportKind.SCROLL_OWNER, 0.0, 100.0, 1000.0, 900.0)
    private val inner = viewport("inner", SemanticTraversalViewportKind.SCROLL_OWNER, 0.0, 200.0, 1000.0, 800.0)

    @Test
    fun `corrects the nearest unsatisfied owner before an outer owner`() {
        val placement =
            InteractionSafeTargetPlacement.resolve(
                target = bounds(100.0, 720.0, 900.0, 780.0),
                viewportChain = listOf(root, outer, inner),
            )

        assertFalse(placement.satisfied)
        assertEquals("inner", placement.nextCorrection()?.ownerId)
    }

    @Test
    fun `corrects the outer owner only after every inner owner is safe`() {
        val placement =
            InteractionSafeTargetPlacement.resolve(
                target = bounds(100.0, 100.0, 900.0, 160.0),
                viewportChain =
                    listOf(
                        root,
                        outer,
                        viewport("inner", SemanticTraversalViewportKind.SCROLL_OWNER, 0.0, 0.0, 1000.0, 400.0),
                    ),
            )

        assertEquals("outer", placement.nextCorrection()?.ownerId)
    }

    @Test
    fun `vertical clipping of a horizontal row is corrected by its vertical parent`() {
        val placement =
            InteractionSafeTargetPlacement.resolve(
                target = bounds(200.0, 150.0, 400.0, 200.0),
                viewportChain =
                    listOf(
                        root,
                        outer,
                        SemanticTraversalViewport(
                            ownerId = "horizontal-row",
                            kind = SemanticTraversalViewportKind.SCROLL_OWNER,
                            bounds = bounds(0.0, 250.0, 1000.0, 350.0),
                            axes = SemanticTraversalAxes(horizontal = true, vertical = false),
                        ),
                    ),
            )

        assertFalse(placement.satisfied)
        assertEquals("outer", placement.nextCorrection()?.ownerId)
        assertTrue(requireNotNull(placement.nextCorrection()).delta.y < 0.0)
    }

    @Test
    fun `root is a constraint and never a correction owner`() {
        val placement =
            InteractionSafeTargetPlacement.resolve(
                target = bounds(100.0, 80.0, 900.0, 160.0),
                viewportChain = listOf(root),
            )

        assertFalse(placement.satisfied)
        assertEquals(null, placement.nextCorrection())
    }

    @Test
    fun `accepts a target only when every viewport in the chain is safe`() {
        val placement =
            InteractionSafeTargetPlacement.resolve(
                target = bounds(200.0, 400.0, 800.0, 500.0),
                viewportChain = listOf(root, outer, inner),
            )

        assertTrue(placement.satisfied)
        assertEquals(null, placement.nextCorrection())
    }

    @Test
    fun `rejects a viewport chain with a second root constraint`() {
        val placement =
            InteractionSafeTargetPlacement.resolve(
                target = bounds(200.0, 400.0, 800.0, 500.0),
                viewportChain =
                    listOf(
                        root,
                        viewport("second-root", SemanticTraversalViewportKind.ROOT, 0.0, 0.0, 1000.0, 1000.0),
                    ),
            )

        assertFalse(placement.valid)
        assertFalse(placement.satisfied)
        assertEquals(null, placement.nextCorrection())
    }

    @Test
    fun `one-pixel residue boundary is stable for ordinary and oversized targets`() {
        // Одна таблица удерживает физическую границу для обоих видов цели: расхождение округления между ними
        // сделает уже видимый элемент недоступным либо оставит непокрытый элемент без коррекции.
        val cases =
            listOf(
                ResidueBoundaryCase(
                    name = "ordinary target at one pixel",
                    target = bounds(0.0, 1709.8, 1080.0, 2093.8),
                    satisfied = true,
                    expectedDeltaY = null,
                ),
                ResidueBoundaryCase(
                    name = "ordinary target above one pixel",
                    target = bounds(0.0, 1709.81, 1080.0, 2093.81),
                    satisfied = false,
                    expectedDeltaY = 1.01,
                ),
                ResidueBoundaryCase(
                    name = "oversized target at one pixel",
                    target = bounds(120.0, -0.2, 960.0, 2399.8),
                    satisfied = true,
                    expectedDeltaY = null,
                ),
                ResidueBoundaryCase(
                    name = "oversized target above one pixel",
                    target = bounds(120.0, -1.01, 960.0, 2398.99),
                    satisfied = false,
                    expectedDeltaY = -1.01,
                ),
            )

        cases.forEach { case ->
            val placement = resolveSingleViewport(target = case.target)

            assertEquals(case.satisfied, placement.satisfied, case.name)
            if (case.expectedDeltaY == null) {
                assertEquals(null, placement.nextCorrection(), case.name)
            } else {
                assertEquals(
                    0.0,
                    placement.levels
                        .single()
                        .delta.x,
                    absoluteTolerance = 0.001,
                    message = case.name,
                )
                assertEquals(
                    case.expectedDeltaY,
                    placement.levels
                        .single()
                        .delta.y,
                    absoluteTolerance = 0.001,
                    message = case.name,
                )
            }
        }
    }

    @Test
    fun `two-axis fractional residue keeps both corrective components`() {
        val placement =
            resolveSingleViewport(
                target = bounds(160.99, 1709.81, 520.99, 2093.81),
                axes = SemanticTraversalAxes(horizontal = true, vertical = true),
            )

        assertFalse(placement.satisfied)
        assertEquals(
            -1.01,
            placement.levels
                .single()
                .delta.x,
            absoluteTolerance = 0.001,
        )
        assertEquals(
            1.01,
            placement.levels
                .single()
                .delta.y,
            absoluteTolerance = 0.001,
        )
    }

    @Test
    fun `rejects a target containing NaN`() {
        val placement =
            resolveSingleViewport(
                target = bounds(0.0, Double.NaN, 100.0, 100.0),
            )

        assertFalse(placement.valid)
        assertFalse(placement.satisfied)
        assertEquals(null, placement.nextCorrection())
    }

    @Test
    fun `rejects a target containing positive infinity`() {
        val placement =
            resolveSingleViewport(
                target = bounds(0.0, 0.0, 100.0, Double.POSITIVE_INFINITY),
            )

        assertFalse(placement.valid)
        assertFalse(placement.satisfied)
        assertEquals(null, placement.nextCorrection())
    }

    @Test
    fun `rejects a viewport containing negative infinity`() {
        val placement =
            InteractionSafeTargetPlacement.resolve(
                target = bounds(0.0, 0.0, 100.0, 100.0),
                viewportChain =
                    listOf(
                        SemanticTraversalViewport(
                            ownerId = "invalid-root",
                            kind = SemanticTraversalViewportKind.ROOT,
                            bounds = bounds(0.0, Double.NEGATIVE_INFINITY, 100.0, 100.0),
                            axes = SemanticTraversalAxes(horizontal = false, vertical = true),
                        ),
                    ),
            )

        assertFalse(placement.valid)
        assertFalse(placement.satisfied)
        assertEquals(null, placement.nextCorrection())
    }

    private fun resolveSingleViewport(
        target: SemanticTraversalBounds,
        axes: SemanticTraversalAxes = SemanticTraversalAxes(horizontal = false, vertical = true),
    ): SemanticTraversalTargetPlacement =
        InteractionSafeTargetPlacement.resolve(
            target = target,
            viewportChain =
                listOf(
                    SemanticTraversalViewport(
                        ownerId = "physical-root",
                        kind = SemanticTraversalViewportKind.ROOT,
                        bounds = bounds(0.0, 352.0, 1080.0, 2400.0),
                        axes = axes,
                    ),
                ),
        )

    private data class ResidueBoundaryCase(
        val name: String,
        val target: SemanticTraversalBounds,
        val satisfied: Boolean,
        val expectedDeltaY: Double?,
    )

    private fun viewport(
        ownerId: String,
        kind: SemanticTraversalViewportKind,
        left: Double,
        top: Double,
        right: Double,
        bottom: Double,
    ): SemanticTraversalViewport =
        SemanticTraversalViewport(
            ownerId = ownerId,
            kind = kind,
            bounds = bounds(left, top, right, bottom),
            axes = SemanticTraversalAxes(horizontal = false, vertical = true),
        )

    private fun bounds(
        left: Double,
        top: Double,
        right: Double,
        bottom: Double,
    ): SemanticTraversalBounds = SemanticTraversalBounds(left, top, right, bottom)
}
