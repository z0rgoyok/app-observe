package dev.appobserve.bridge.android

import kotlin.test.Test
import kotlin.test.assertEquals

class SemanticScrollProgressDecisionTest {
    @Test
    fun `found terminal condition wins even when scroll range has not changed`() {
        assertEquals(
            SemanticScrollProgressDecision.FOUND,
            decide(
                conditionSatisfied = true,
                beforeValue = 42f,
                currentValue = 42f,
            ),
        )
    }

    @Test
    fun `later range change progresses to the next traversal attempt`() {
        assertEquals(
            SemanticScrollProgressDecision.PROGRESSED,
            decide(
                beforeValue = 42f,
                currentValue = 44f,
            ),
        )
    }

    @Test
    fun `unchanged range becomes no progress only at attempt deadline`() {
        assertEquals(
            SemanticScrollProgressDecision.CONTINUE_POLLING,
            decide(
                beforeValue = 42f,
                currentValue = 42f,
                deadlineExpired = false,
            ),
        )
        assertEquals(
            SemanticScrollProgressDecision.NO_PROGRESS,
            decide(
                beforeValue = 42f,
                currentValue = 42f,
                deadlineExpired = true,
            ),
        )
    }

    @Test
    fun `terminal container failure wins over pending progress`() {
        assertEquals(
            SemanticScrollProgressDecision.TERMINAL_FAILURE,
            decide(
                terminalFailure = true,
                conditionSatisfied = true,
                beforeValue = 42f,
                currentValue = 44f,
            ),
        )
    }

    private fun decide(
        terminalFailure: Boolean = false,
        conditionSatisfied: Boolean = false,
        beforeValue: Float,
        currentValue: Float?,
        deadlineExpired: Boolean = false,
    ): SemanticScrollProgressDecision =
        SemanticScrollAttemptPoller(
            beforeValue = beforeValue,
            minimumProgress = 0.5f,
        ).observe(
            terminalFailure = terminalFailure,
            conditionSatisfied = conditionSatisfied,
            currentValue = currentValue,
            deadlineExpired = deadlineExpired,
        )
}
