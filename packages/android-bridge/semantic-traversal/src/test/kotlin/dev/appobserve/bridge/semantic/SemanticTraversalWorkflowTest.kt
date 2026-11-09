package dev.appobserve.bridge.semantic

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

class SemanticTraversalWorkflowTest {
    @Test
    fun `progress dispatches the next gesture without consuming no-progress allowance`() {
        val adapter =
            FakeTraversalAdapter(
                observations =
                    listOf(
                        ready(signature = "0"),
                        ready(signature = "1"),
                        found("target"),
                    ),
            )

        val result = workflow(gestureCap = 2).execute(adapter)

        assertIs<SemanticTraversalWorkflowResult.Found<String>>(result)
        assertEquals(2, result.performedGestures)
        assertEquals(
            listOf(SemanticTraversalDirection.UP, SemanticTraversalDirection.UP),
            adapter.dispatches.map(SemanticTraversalDispatch::direction),
        )
    }

    @Test
    fun `confirmed no-progress reverses exploration exactly once`() {
        val adapter =
            FakeTraversalAdapter(
                observations =
                    listOf(
                        ready(signature = "0"),
                        ready(signature = "0"),
                        ready(signature = "0"),
                        found("target"),
                    ),
            )

        val result = workflow(gestureCap = 2).execute(adapter)

        assertIs<SemanticTraversalWorkflowResult.Found<String>>(result)
        assertEquals(
            listOf(SemanticTraversalDirection.UP, SemanticTraversalDirection.DOWN),
            adapter.dispatches.map(SemanticTraversalDispatch::direction),
        )
    }

    @Test
    fun `second confirmed boundary terminates with exploration reason`() {
        val adapter =
            FakeTraversalAdapter(
                observations =
                    listOf(
                        ready(signature = "0"),
                        ready(signature = "0"),
                        ready(signature = "0"),
                        ready(signature = "0"),
                        ready(signature = "0"),
                    ),
            )

        val result = workflow(gestureCap = 3).execute(adapter)

        assertIs<SemanticTraversalWorkflowResult.Stopped<String>>(result)
        assertEquals(SemanticTraversalStopReason.EXPLORATION_EXHAUSTED, result.reason)
        assertEquals(2, result.performedGestures)
        assertEquals(
            listOf(SemanticTraversalDirection.UP, SemanticTraversalDirection.DOWN),
            adapter.dispatches.map(SemanticTraversalDispatch::direction),
        )
    }

    @Test
    fun `gesture cap terminates after the configured dispatch count`() {
        val adapter =
            FakeTraversalAdapter(
                observations =
                    listOf(
                        ready(signature = "0"),
                        ready(signature = "1"),
                    ),
            )

        val result = workflow(gestureCap = 1).execute(adapter)

        assertIs<SemanticTraversalWorkflowResult.Stopped<String>>(result)
        assertEquals(SemanticTraversalStopReason.GESTURE_CAP_EXHAUSTED, result.reason)
        assertEquals(1, result.performedGestures)
        assertEquals(1, adapter.dispatches.size)
    }

    @Test
    fun `terminal observation preserves its reason and skips dispatch`() {
        val adapter =
            FakeTraversalAdapter(
                observations = listOf(failed("observe-failed")),
            )

        val result = workflow(gestureCap = 2).execute(adapter)

        assertIs<SemanticTraversalWorkflowResult.AdapterStopped<String, String>>(result)
        assertEquals("observe-failed", result.reason)
        assertEquals(0, result.performedGestures)
        assertEquals(emptyList(), adapter.dispatches)
    }

    @Test
    fun `terminal dispatch preserves adapter reason and current observation`() {
        val adapter =
            FakeTraversalAdapter(
                observations = listOf(ready(signature = "0")),
                dispatchStopReason = "dispatch-failed",
            )

        val result = workflow(gestureCap = 2).execute(adapter)

        assertIs<SemanticTraversalWorkflowResult.AdapterStopped<String, String>>(result)
        assertEquals("dispatch-failed", result.reason)
        assertEquals("observation:0", result.lastObservation)
        assertEquals(0, result.performedGestures)
    }

    private fun workflow(gestureCap: Int) =
        SemanticTraversalWorkflow<String, String>(
            SemanticTraversalWorkflowPolicy(
                gestureCap = gestureCap,
                unchangedObservationLimit = 2,
            ),
        )

    private fun ready(signature: String): SemanticTraversalObservationResult.Ready<String> =
        SemanticTraversalObservationResult.Ready(
            payload = "observation:$signature",
            snapshot =
                SemanticTraversalSnapshot(
                    relation = SemanticTraversalTargetRelation.Absent,
                    container =
                        SemanticTraversalContainer(
                            id = "list",
                            canMoveUp = true,
                            canMoveDown = true,
                        ),
                    progressSignature = signature,
                    explicitScope = false,
                ),
        )

    private fun found(payload: String): SemanticTraversalObservationResult.Found<String> = SemanticTraversalObservationResult.Found(payload)

    private fun failed(reason: String): SemanticTraversalObservationResult.AdapterStopped<String> = SemanticTraversalObservationResult.AdapterStopped(reason)

    private class FakeTraversalAdapter(
        observations: List<SemanticTraversalObservationResult<String, String>>,
        private val dispatchStopReason: String? = null,
    ) : SemanticTraversalWorkflowAdapter<String, String> {
        private val remainingObservations = ArrayDeque(observations)
        val dispatches = mutableListOf<SemanticTraversalDispatch>()

        override fun observe(): SemanticTraversalObservationResult<String, String> = remainingObservations.removeFirst()

        override fun dispatch(
            observation: String,
            command: SemanticTraversalDispatch,
        ): SemanticTraversalDispatchResult<String> {
            dispatches += command
            return dispatchStopReason
                ?.let { reason -> SemanticTraversalDispatchResult.AdapterStopped(reason) }
                ?: SemanticTraversalDispatchResult.Applied
        }
    }
}
