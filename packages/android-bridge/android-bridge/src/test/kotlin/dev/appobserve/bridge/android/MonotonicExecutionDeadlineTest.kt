package dev.appobserve.bridge.android

import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class MonotonicExecutionDeadlineTest {
    @Test
    fun `narrowing keeps the shorter relative budget across nanoTime wrap`() {
        val startedAtNanos = Long.MAX_VALUE - 500_000
        var nowNanos = startedAtNanos
        val deadline = MonotonicExecutionDeadline.start(timeoutMs = 2) { nowNanos }

        val narrowed = deadline.narrowedTo(timeoutMs = 1)

        assertEquals(
            startedAtNanos + TimeUnit.MILLISECONDS.toNanos(1),
            narrowed.deadlineNanos,
        )
        assertEquals(1, narrowed.remainingMillis("wrap boundary"))
        nowNanos += TimeUnit.MILLISECONDS.toNanos(1)
        val failure =
            assertFailsWith<ScreenBridgeFailure> {
                narrowed.ensureRemaining("wrap boundary")
            }
        assertEquals("OPERATION_TIMEOUT", failure.category)
    }
}
