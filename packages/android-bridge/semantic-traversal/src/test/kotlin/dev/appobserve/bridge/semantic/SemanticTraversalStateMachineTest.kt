package dev.appobserve.bridge.semantic

import kotlin.test.Test
import kotlin.test.assertEquals

class SemanticTraversalStateMachineTest {
    @Test
    fun `explores primary boundary then reverses exactly once`() {
        val machine = SemanticTraversalStateMachine(gestureCap = 3)
        val middle =
            SemanticTraversalContainer(
                id = "list",
                canMoveUp = true,
                canMoveDown = true,
                distanceToUpBoundary = 8.0,
                distanceToDownBoundary = 2.0,
            )

        assertEquals(
            SemanticTraversalDecision.Dispatch("list", SemanticTraversalDirection.DOWN),
            machine.decide(SemanticTraversalSnapshot(SemanticTraversalTargetRelation.Absent, middle, "0", false)),
        )
        assertEquals(
            SemanticTraversalDecision.AwaitProgress,
            machine.decide(SemanticTraversalSnapshot(SemanticTraversalTargetRelation.Absent, middle, "0", false)),
        )
        val atDownBoundary = middle.copy(canMoveDown = false, distanceToDownBoundary = 0.0)
        assertEquals(
            SemanticTraversalDecision.Dispatch("list", SemanticTraversalDirection.UP),
            machine.decide(SemanticTraversalSnapshot(SemanticTraversalTargetRelation.Absent, atDownBoundary, "1", false)),
        )
        val atBothBoundary = atDownBoundary.copy(canMoveUp = false)
        assertEquals(
            SemanticTraversalDecision.Stop(SemanticTraversalStopReason.EXPLORATION_EXHAUSTED),
            machine.decide(SemanticTraversalSnapshot(SemanticTraversalTargetRelation.Absent, atBothBoundary, "2", false)),
        )
    }

    @Test
    fun `correction keeps exploration direction and cap covers every gesture`() {
        val machine = SemanticTraversalStateMachine(gestureCap = 2)
        val container = SemanticTraversalContainer("list", canMoveUp = true, canMoveDown = true)

        assertEquals(
            SemanticTraversalDecision.Dispatch("list", SemanticTraversalDirection.UP),
            machine.decide(SemanticTraversalSnapshot(SemanticTraversalTargetRelation.Absent, container, "0", false)),
        )
        assertEquals(
            SemanticTraversalDecision.Dispatch("list", SemanticTraversalDirection.DOWN),
            machine.decide(
                SemanticTraversalSnapshot(
                    SemanticTraversalTargetRelation.MaterializedWithinContainer(SemanticTraversalDirection.DOWN),
                    container,
                    "1",
                    false,
                ),
            ),
        )
        assertEquals(
            SemanticTraversalDecision.Stop(SemanticTraversalStopReason.GESTURE_CAP_EXHAUSTED),
            machine.decide(SemanticTraversalSnapshot(SemanticTraversalTargetRelation.Absent, container, "2", false)),
        )
    }

    @Test
    fun `correction may advance from an inner owner to an outer owner`() {
        val machine = SemanticTraversalStateMachine(gestureCap = 3)
        val inner = SemanticTraversalContainer("inner", canMoveUp = true, canMoveDown = true)
        val outer = SemanticTraversalContainer("outer", canMoveUp = true, canMoveDown = true)

        assertEquals(
            SemanticTraversalDecision.Dispatch("inner", SemanticTraversalDirection.DOWN),
            machine.decide(
                SemanticTraversalSnapshot(
                    SemanticTraversalTargetRelation.MaterializedWithinContainer(SemanticTraversalDirection.DOWN),
                    inner,
                    "inner:0",
                    false,
                ),
            ),
        )
        assertEquals(
            SemanticTraversalDecision.Dispatch("outer", SemanticTraversalDirection.UP),
            machine.decide(
                SemanticTraversalSnapshot(
                    SemanticTraversalTargetRelation.MaterializedWithinContainer(SemanticTraversalDirection.UP),
                    outer,
                    "outer:1",
                    false,
                ),
            ),
        )
    }
}
