package dev.appobserve.bridge.android

import kotlin.math.abs

/**
 * Decides how a semantic scroll attempt progresses after one mutation.
 *
 * A visible terminal condition wins over scroll-range telemetry: Compose may materialize the
 * target before its range reports the final value, and range values are only movement evidence.
 */
internal enum class SemanticScrollProgressDecision {
    FOUND,
    PROGRESSED,
    CONTINUE_POLLING,
    NO_PROGRESS,
    TERMINAL_FAILURE,
}

internal class SemanticScrollAttemptPoller(
    private val beforeValue: Float,
    private val minimumProgress: Float,
) {
    /** One poll after the mutation that established [beforeValue]. */
    fun observe(
        terminalFailure: Boolean,
        conditionSatisfied: Boolean,
        currentValue: Float?,
        deadlineExpired: Boolean,
    ): SemanticScrollProgressDecision =
        when {
            terminalFailure -> {
                SemanticScrollProgressDecision.TERMINAL_FAILURE
            }

            conditionSatisfied -> {
                SemanticScrollProgressDecision.FOUND
            }

            currentValue != null && abs(currentValue - beforeValue) >= minimumProgress -> {
                SemanticScrollProgressDecision.PROGRESSED
            }

            deadlineExpired -> {
                SemanticScrollProgressDecision.NO_PROGRESS
            }

            else -> {
                SemanticScrollProgressDecision.CONTINUE_POLLING
            }
        }
}
