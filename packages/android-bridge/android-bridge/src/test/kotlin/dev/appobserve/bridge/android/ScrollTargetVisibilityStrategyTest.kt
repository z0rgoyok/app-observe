package dev.appobserve.bridge.android

import org.json.JSONArray
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ScrollTargetVisibilityStrategyTest {
    private val verticalAxes = ScrollTargetAxes(horizontal = false, vertical = true)
    private val horizontalAxes = ScrollTargetAxes(horizontal = true, vertical = false)
    private val bidirectionalAxes = ScrollTargetAxes(horizontal = true, vertical = true)
    private val viewport =
        ScreenBounds(
            left = 0.0,
            top = 352.0,
            right = 1080.0,
            bottom = 2400.0,
        )

    @Test
    fun `target covered by a sticky footer is outside interaction-safe viewport`() {
        val target =
            ScreenBounds(
                left = 226.0,
                top = 2348.0,
                right = 745.0,
                bottom = 2400.0,
            )

        assertFalse(InteractionSafeScrollTargetVisibilityStrategy.isSatisfied(viewport, target, verticalAxes))
        val safeViewport = InteractionSafeScrollTargetVisibilityStrategy.interactionViewport(viewport, target, verticalAxes)
        assertEquals(2092.8, safeViewport.bottom, absoluteTolerance = 0.001)
        val delta = InteractionSafeScrollTargetVisibilityStrategy.scrollDelta(viewport, target, verticalAxes)
        assertEquals(0.0, delta.x, absoluteTolerance = 0.001)
        assertEquals(307.2, delta.y, absoluteTolerance = 0.001)
    }

    @Test
    fun `target in the stable center is ready for interaction`() {
        val target =
            ScreenBounds(
                left = 226.0,
                top = 1200.0,
                right = 745.0,
                bottom = 1252.0,
            )

        assertTrue(InteractionSafeScrollTargetVisibilityStrategy.isSatisfied(viewport, target, verticalAxes))
    }

    @Test
    fun `ordinary target accepts one physical pixel safe-edge residue on every side`() {
        val topResidue = bounds(left = 0.0, top = 658.2, right = 1080.0, bottom = 1042.2)
        val bottomResidue = bounds(left = 0.0, top = 1709.0, right = 1080.0, bottom = 2093.0)
        val leftResidue = bounds(left = 161.8, top = 1000.0, right = 521.8, bottom = 1100.0)
        val rightResidue = bounds(left = 558.2, top = 1000.0, right = 918.2, bottom = 1100.0)

        assertSatisfiedWithoutMutation(topResidue, verticalAxes)
        assertSatisfiedWithoutMutation(bottomResidue, verticalAxes)
        assertSatisfiedWithoutMutation(leftResidue, horizontalAxes)
        assertSatisfiedWithoutMutation(rightResidue, horizontalAxes)
    }

    @Test
    fun `ordinary target accepts exactly one pixel but corrects a larger safe-edge residue`() {
        val exactOnePixel = bounds(left = 0.0, top = 1709.8, right = 1080.0, bottom = 2093.8)
        val aboveTolerance = bounds(left = 0.0, top = 1709.81, right = 1080.0, bottom = 2093.81)

        assertSatisfiedWithoutMutation(exactOnePixel, verticalAxes)
        assertNeedsVerticalCorrection(aboveTolerance)
    }

    @Test
    fun `two-axis ordinary target resolves visibility and delta from one boundary decision`() {
        val withinTolerance = bounds(left = 161.8, top = 1709.0, right = 521.8, bottom = 2093.0)
        val aboveTolerance = bounds(left = 160.99, top = 1709.81, right = 520.99, bottom = 2093.81)

        assertSatisfiedWithoutMutation(withinTolerance, bidirectionalAxes)
        assertFalse(
            InteractionSafeScrollTargetVisibilityStrategy.isSatisfied(
                viewport,
                aboveTolerance,
                bidirectionalAxes,
            ),
        )
        val delta =
            InteractionSafeScrollTargetVisibilityStrategy.scrollDelta(
                viewport,
                aboveTolerance,
                bidirectionalAxes,
            )
        assertTrue(abs(delta.x) > 1.0)
        assertTrue(abs(delta.y) > 1.0)
    }

    @Test
    fun `large target keeps the full viewport available`() {
        val target =
            ScreenBounds(
                left = 0.0,
                top = 352.0,
                right = 1080.0,
                bottom = 2400.0,
            )

        assertTrue(InteractionSafeScrollTargetVisibilityStrategy.isSatisfied(viewport, target, verticalAxes))
        assertEquals(viewport, InteractionSafeScrollTargetVisibilityStrategy.interactionViewport(viewport, target, verticalAxes))
    }

    @Test
    fun `target taller than viewport is ready when viewport shows the maximum achievable area`() {
        val target =
            ScreenBounds(
                left = 120.0,
                top = 200.0,
                right = 960.0,
                bottom = 2600.0,
            )

        assertTrue(InteractionSafeScrollTargetVisibilityStrategy.isSatisfied(viewport, target, verticalAxes))
        val delta = InteractionSafeScrollTargetVisibilityStrategy.scrollDelta(viewport, target, verticalAxes)
        assertEquals(0.0, delta.y, absoluteTolerance = 0.001)
    }

    @Test
    fun `large target accepts one physical pixel safe-viewport coverage residue`() {
        val residue = bounds(left = 120.0, top = -0.2, right = 960.0, bottom = 2399.8)

        assertSatisfiedWithoutMutation(residue, verticalAxes)
    }

    @Test
    fun `large target corrects safe-viewport coverage residue above one physical pixel`() {
        val aboveTolerance = bounds(left = 120.0, top = -1.01, right = 960.0, bottom = 2398.99)

        assertNeedsVerticalCorrection(aboveTolerance)
    }

    @Test
    fun `target taller than viewport is not ready while one viewport edge stays uncovered`() {
        val target =
            ScreenBounds(
                left = 120.0,
                top = 500.0,
                right = 960.0,
                bottom = 2600.0,
            )

        assertFalse(InteractionSafeScrollTargetVisibilityStrategy.isSatisfied(viewport, target, verticalAxes))
    }

    @Test
    fun `left-aligned target in vertical-only lazy column does not require horizontal correction`() {
        val target =
            ScreenBounds(
                left = 0.0,
                top = 2348.0,
                right = 360.0,
                bottom = 2400.0,
            )

        val safeViewport = InteractionSafeScrollTargetVisibilityStrategy.interactionViewport(viewport, target, verticalAxes)
        val delta = InteractionSafeScrollTargetVisibilityStrategy.scrollDelta(viewport, target, verticalAxes)

        assertEquals(viewport.left, safeViewport.left, absoluteTolerance = 0.001)
        assertEquals(viewport.right, safeViewport.right, absoluteTolerance = 0.001)
        assertEquals(0.0, delta.x, absoluteTolerance = 0.001)
        assertEquals(307.2, delta.y, absoluteTolerance = 0.001)
    }

    @Test
    fun `horizontal-only container produces no vertical correction`() {
        val target =
            ScreenBounds(
                left = 950.0,
                top = 352.0,
                right = 1080.0,
                bottom = 500.0,
            )

        val delta = InteractionSafeScrollTargetVisibilityStrategy.scrollDelta(viewport, target, horizontalAxes)

        assertEquals(162.0, delta.x, absoluteTolerance = 0.001)
        assertEquals(0.0, delta.y, absoluteTolerance = 0.001)
    }

    @Test
    fun `shared semantic scroll vectors preserve interaction-safe completion contract`() {
        val vectors =
            JSONArray(
                requireNotNull(javaClass.getResourceAsStream("/semantic-scroll-placement.contract.json"))
                    .bufferedReader()
                    .use { reader -> reader.readText() },
            )

        repeat(vectors.length()) { index ->
            val vector = vectors.getJSONObject(index)
            val target = vector.getJSONArray("target").toScreenBounds()
            val viewport = vector.getJSONArray("interactionViewport").toScreenBounds()
            val actual =
                when (vector.getString("mode")) {
                    "fullInteractionSafe" -> {
                        InteractionSafeScrollTargetVisibilityStrategy.isSatisfied(
                            viewport = viewport,
                            target = target,
                            axes = bidirectionalAxes,
                        )
                    }

                    else -> {
                        error("Unsupported selector visibility vector")
                    }
                }
            assertEquals(vector.getBoolean("expected"), actual, vector.getString("id"))
        }
    }

    private fun assertSatisfiedWithoutMutation(
        target: ScreenBounds,
        axes: ScrollTargetAxes,
    ) {
        assertTrue(InteractionSafeScrollTargetVisibilityStrategy.isSatisfied(viewport, target, axes))
        val delta = InteractionSafeScrollTargetVisibilityStrategy.scrollDelta(viewport, target, axes)
        assertEquals(0.0, delta.x, absoluteTolerance = 0.001)
        assertEquals(0.0, delta.y, absoluteTolerance = 0.001)
    }

    private fun assertNeedsVerticalCorrection(target: ScreenBounds) {
        assertFalse(InteractionSafeScrollTargetVisibilityStrategy.isSatisfied(viewport, target, verticalAxes))
        val delta = InteractionSafeScrollTargetVisibilityStrategy.scrollDelta(viewport, target, verticalAxes)
        assertTrue(abs(delta.y) > 1.0)
    }

    private fun bounds(
        left: Double,
        top: Double,
        right: Double,
        bottom: Double,
    ) = ScreenBounds(
        left = left,
        top = top,
        right = right,
        bottom = bottom,
    )

    private fun JSONArray.toScreenBounds(): ScreenBounds =
        ScreenBounds(
            left = getDouble(0),
            top = getDouble(1),
            right = getDouble(2),
            bottom = getDouble(3),
        )
}
