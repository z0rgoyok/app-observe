package dev.appobserve.bridge.android

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class RequiredScrollMutationTest {
    @Test
    fun `target position determines physical direction regardless of configured traversal`() {
        // Направление принадлежит положению цели, поэтому оба знака обязаны оставаться различающими примерами.
        // Иначе авторский traversal сможет ошибочно развернуть жест и увести пользователя от элемента.
        listOf(
            Triple(284.0, ScreenScrollDirection.UP, 284.0),
            Triple(-284.0, ScreenScrollDirection.DOWN, -284.0),
        ).forEach { (targetDelta, expectedDirection, expectedComposeDelta) ->
            val mutation =
                requireNotNull(
                    ScrollTargetDelta(x = 0.0, y = targetDelta)
                        .requiredVerticalScrollMutation(minimumDelta = 1f),
                )

            assertEquals(expectedDirection, mutation.direction)
            assertEquals(expectedComposeDelta, mutation.composeDelta(false, false).y)
        }
    }

    @Test
    fun `reverse scrolling is applied only when issuing Compose mutation`() {
        val mutation =
            requireNotNull(
                ScrollTargetDelta(x = 12.0, y = -284.0)
                    .requiredVerticalScrollMutation(minimumDelta = 1f),
            )

        assertEquals(
            ScrollTargetDelta(x = -12.0, y = 284.0),
            mutation.composeDelta(reverseHorizontal = true, reverseVertical = true),
        )
    }

    @Test
    fun `sub-threshold vertical residue produces no mutation`() {
        assertNull(
            ScrollTargetDelta(x = 0.0, y = 0.99)
                .requiredVerticalScrollMutation(minimumDelta = 1f),
        )
    }
}
