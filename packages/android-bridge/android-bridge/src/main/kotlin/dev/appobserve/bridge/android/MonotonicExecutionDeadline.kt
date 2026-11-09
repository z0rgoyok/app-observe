package dev.appobserve.bridge.android

import java.util.concurrent.TimeUnit
import kotlin.math.min

internal class MonotonicExecutionDeadline private constructor(
    val timeoutMs: Long,
    private val startedAtNanos: Long,
    val deadlineNanos: Long,
    private val nanoTime: () -> Long,
) {
    fun remainingMillis(phase: String): Long {
        val remainingNanos = remainingNanos(phase)
        return (remainingNanos / NANOS_PER_MILLISECOND)
            .coerceAtMost(timeoutMs)
            .also { remainingMillis ->
                if (remainingMillis <= 0) {
                    throw timeoutFailure(phase)
                }
            }
    }

    fun remainingNanos(phase: String): Long =
        (deadlineNanos - nanoTime()).also { remaining ->
            if (remaining <= 0) {
                throw timeoutFailure(phase)
            }
        }

    fun ensureRemaining(phase: String) {
        remainingNanos(phase)
    }

    fun narrowedTo(timeoutMs: Long): MonotonicExecutionDeadline {
        require(timeoutMs in 1..BridgeExecutionTimingPolicy.timerCapacityMillis) {
            "timeoutMs must fit timer capacity"
        }
        val narrowedTimeoutMs = min(this.timeoutMs, timeoutMs)
        return MonotonicExecutionDeadline(
            timeoutMs = narrowedTimeoutMs,
            startedAtNanos = startedAtNanos,
            deadlineNanos =
                startedAtNanos + TimeUnit.MILLISECONDS.toNanos(narrowedTimeoutMs),
            nanoTime = nanoTime,
        )
    }

    fun sleepAtMost(
        maximumMillis: Long,
        phase: String,
    ) {
        require(maximumMillis >= 0) { "sleep duration must not be negative" }
        if (maximumMillis == 0L) {
            ensureRemaining(phase)
            return
        }
        val sleepNanos =
            min(
                TimeUnit.MILLISECONDS.toNanos(maximumMillis),
                remainingNanos(phase),
            )
        TimeUnit.NANOSECONDS.sleep(sleepNanos)
        ensureRemaining(phase)
    }

    fun timeoutFailure(phase: String): ScreenBridgeFailure =
        ScreenBridgeFailure(
            category = "OPERATION_TIMEOUT",
            message = "Embedded bridge operation exceeded ${timeoutMs}ms during $phase",
        )

    companion object {
        private const val NANOS_PER_MILLISECOND = 1_000_000L

        fun start(
            timeoutMs: Long,
            nanoTime: () -> Long = System::nanoTime,
        ): MonotonicExecutionDeadline {
            require(timeoutMs in 1..BridgeExecutionTimingPolicy.timerCapacityMillis) {
                "operation timeout must fit timer capacity"
            }
            val startedAtNanos = nanoTime()
            return MonotonicExecutionDeadline(
                timeoutMs = timeoutMs,
                startedAtNanos = startedAtNanos,
                deadlineNanos = startedAtNanos + TimeUnit.MILLISECONDS.toNanos(timeoutMs),
                nanoTime = nanoTime,
            )
        }
    }
}

internal inline fun <T> invokeMutationBeforeDeadline(
    deadline: MonotonicExecutionDeadline,
    phase: String,
    mutation: () -> T,
): T {
    deadline.ensureRemaining(phase)
    return mutation()
}
