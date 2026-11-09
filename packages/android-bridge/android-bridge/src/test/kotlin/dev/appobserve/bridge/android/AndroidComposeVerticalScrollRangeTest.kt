package dev.appobserve.bridge.android

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AndroidComposeVerticalScrollRangeTest {
    @Test
    fun `forward range maps target movement to current boundaries`() {
        val start = range(value = 0f, reverseScrolling = false)
        val middle = range(value = 50f, reverseScrolling = false)
        val end = range(value = 100f, reverseScrolling = false)

        assertTrue(start.canMoveTarget(ScreenScrollDirection.UP))
        assertFalse(start.canMoveTarget(ScreenScrollDirection.DOWN))
        assertTrue(middle.canMoveTarget(ScreenScrollDirection.UP))
        assertTrue(middle.canMoveTarget(ScreenScrollDirection.DOWN))
        assertFalse(end.canMoveTarget(ScreenScrollDirection.UP))
        assertTrue(end.canMoveTarget(ScreenScrollDirection.DOWN))
        assertEquals(50f, middle.distanceToTargetBoundary(ScreenScrollDirection.UP))
        assertEquals(50f, middle.distanceToTargetBoundary(ScreenScrollDirection.DOWN))
    }

    @Test
    fun `reverse range swaps only adapter reachability`() {
        val start = range(value = 0f, reverseScrolling = true)
        val end = range(value = 100f, reverseScrolling = true)

        assertFalse(start.canMoveTarget(ScreenScrollDirection.UP))
        assertTrue(start.canMoveTarget(ScreenScrollDirection.DOWN))
        assertTrue(end.canMoveTarget(ScreenScrollDirection.UP))
        assertFalse(end.canMoveTarget(ScreenScrollDirection.DOWN))
        assertEquals(100f, start.distanceToTargetBoundary(ScreenScrollDirection.DOWN))
        assertEquals(100f, end.distanceToTargetBoundary(ScreenScrollDirection.UP))
    }

    private fun range(
        value: Float,
        reverseScrolling: Boolean,
    ): AndroidComposeVerticalScrollRange =
        AndroidComposeVerticalScrollRange(
            value = value,
            maxValue = 100f,
            reverseScrolling = reverseScrolling,
        )
}
