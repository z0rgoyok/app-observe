package dev.appobserve.bridge.semantic

/**
 * Internal traversal policy shared by every runtime implementation.  It deliberately models
 * intent-level state only; platform code owns node inspection and the physical gesture.
 */
enum class SemanticTraversalDirection {
    UP,
    DOWN,
    ;

    fun opposite(): SemanticTraversalDirection =
        when (this) {
            UP -> DOWN
            DOWN -> UP
        }
}

data class SemanticTraversalContainer(
    val id: String,
    val canMoveUp: Boolean,
    val canMoveDown: Boolean,
    /** Lower values are closer to the corresponding reachable boundary. */
    val distanceToUpBoundary: Double? = null,
    val distanceToDownBoundary: Double? = null,
) {
    init {
        require(id.isNotBlank()) { "semantic traversal container id must not be blank" }
    }

    fun canMove(direction: SemanticTraversalDirection): Boolean =
        when (direction) {
            SemanticTraversalDirection.UP -> canMoveUp
            SemanticTraversalDirection.DOWN -> canMoveDown
        }

    fun primaryDirection(): SemanticTraversalDirection? {
        val nearest =
            listOfNotNull(
                distanceToUpBoundary?.let { SemanticTraversalDirection.UP to it },
                distanceToDownBoundary?.let { SemanticTraversalDirection.DOWN to it },
            ).minByOrNull { (_, distance) -> distance }?.first
        return when {
            nearest != null && canMove(nearest) -> nearest
            nearest != null && canMove(nearest.opposite()) -> nearest.opposite()
            canMove(SemanticTraversalDirection.UP) -> SemanticTraversalDirection.UP
            canMove(SemanticTraversalDirection.DOWN) -> SemanticTraversalDirection.DOWN
            else -> null
        }
    }
}

sealed interface SemanticTraversalContainerResolution {
    data class Resolved(
        val container: SemanticTraversalContainer,
    ) : SemanticTraversalContainerResolution

    data object Unresolved : SemanticTraversalContainerResolution

    data object Ambiguous : SemanticTraversalContainerResolution
}

/**
 * Resolves a unique scroll container from the platform's semantically eligible candidates.
 * Candidate discovery stays platform-specific; ambiguity is deliberately terminal.
 */
object SemanticTraversalContainerResolver {
    fun resolve(candidates: List<SemanticTraversalContainer>): SemanticTraversalContainerResolution =
        when {
            candidates.isEmpty() -> {
                SemanticTraversalContainerResolution.Unresolved
            }

            candidates.map(SemanticTraversalContainer::id).distinct().size != 1 -> {
                SemanticTraversalContainerResolution.Ambiguous
            }

            else -> {
                SemanticTraversalContainerResolution.Resolved(candidates.single())
            }
        }
}

sealed interface SemanticTraversalTargetRelation {
    data object SatisfiedWithinContainer : SemanticTraversalTargetRelation

    /** Target exists in the bound container but needs a direction-specific corrective gesture. */
    data class MaterializedWithinContainer(
        val correctionDirection: SemanticTraversalDirection,
    ) : SemanticTraversalTargetRelation

    data object Absent : SemanticTraversalTargetRelation

    data object OutsideBoundContainer : SemanticTraversalTargetRelation
}

data class SemanticTraversalSnapshot(
    val relation: SemanticTraversalTargetRelation,
    val container: SemanticTraversalContainer?,
    val progressSignature: String,
    val explicitScope: Boolean,
) {
    init {
        require(progressSignature.isNotBlank()) { "semantic traversal progress signature must not be blank" }
    }
}

enum class SemanticTraversalStopReason {
    TARGET_CONTAINER_UNRESOLVED,
    TARGET_CONTAINER_AMBIGUOUS,
    TARGET_OUTSIDE_SCOPE,
    TARGET_CONTAINER_MISMATCH,
    CONTAINER_LOST,
    TARGET_CORRECTION_BLOCKED,
    EXPLORATION_EXHAUSTED,
    GESTURE_CAP_EXHAUSTED,
}

sealed interface SemanticTraversalDecision {
    data object Found : SemanticTraversalDecision

    data class Dispatch(
        val containerId: String,
        val direction: SemanticTraversalDirection,
    ) : SemanticTraversalDecision

    /** A dispatched gesture may still be animating; caller polls under its functional deadline. */
    data object AwaitProgress : SemanticTraversalDecision

    data class Stop(
        val reason: SemanticTraversalStopReason,
    ) : SemanticTraversalDecision
}

/**
 * A finite, monotonic semantic traversal.  One instance belongs to one semantic action.
 *
 * The machine fixes a binding and a primary exploration direction exactly once.  It permits at
 * most one exploration reversal, while visibility corrections may happen in either direction
 * without resetting exploration.  A gesture cap counts all physical gestures.
 */
class SemanticTraversalStateMachine(
    private val gestureCap: Int,
) {
    init {
        require(gestureCap > 0) { "semantic traversal gestureCap must be positive" }
    }

    private var binding: Binding? = null
    private var pending: PendingDispatch? = null
    private var consumedGestures = 0

    val performedGestures: Int
        get() = consumedGestures

    fun decide(snapshot: SemanticTraversalSnapshot): SemanticTraversalDecision {
        val container =
            snapshot.container
                ?: return SemanticTraversalDecision.Stop(SemanticTraversalStopReason.CONTAINER_LOST)
        pending?.let { dispatched ->
            if (snapshot.progressSignature == dispatched.progressSignature) {
                return SemanticTraversalDecision.AwaitProgress
            }
            pending = null
            if (dispatched.kind is DispatchKind.Exploration) {
                binding
                    ?.takeIf { it.containerId == dispatched.containerId }
                    ?.takeIf { !container.canMove(dispatched.direction) }
                    ?.confirmedBoundary(dispatched.direction)
            }
        }
        return when (val relation = snapshot.relation) {
            SemanticTraversalTargetRelation.SatisfiedWithinContainer -> {
                SemanticTraversalDecision.Found
            }

            is SemanticTraversalTargetRelation.MaterializedWithinContainer -> {
                dispatchCorrection(container, relation.correctionDirection, snapshot.progressSignature)
            }

            SemanticTraversalTargetRelation.OutsideBoundContainer -> {
                val currentBinding = binding ?: return unresolved(snapshot)
                SemanticTraversalDecision.Stop(
                    if (currentBinding.explicitScope) {
                        SemanticTraversalStopReason.TARGET_OUTSIDE_SCOPE
                    } else {
                        SemanticTraversalStopReason.TARGET_CONTAINER_MISMATCH
                    },
                )
            }

            SemanticTraversalTargetRelation.Absent -> {
                val currentBinding = binding ?: bind(snapshot) ?: return unresolved(snapshot)
                if (container.id != currentBinding.containerId) {
                    return SemanticTraversalDecision.Stop(SemanticTraversalStopReason.CONTAINER_LOST)
                }
                dispatchExploration(currentBinding, container, snapshot.progressSignature)
            }
        }
    }

    /** Call only after the current functional observation deadline proved no progress. */
    fun confirmNoProgress(snapshot: SemanticTraversalSnapshot): SemanticTraversalDecision.Stop? {
        val dispatched =
            pending ?: return SemanticTraversalDecision.Stop(
                SemanticTraversalStopReason.EXPLORATION_EXHAUSTED,
            )
        pending = null
        val container =
            snapshot.container
                ?: return SemanticTraversalDecision.Stop(SemanticTraversalStopReason.CONTAINER_LOST)
        return when (dispatched.kind) {
            DispatchKind.Correction -> {
                SemanticTraversalDecision.Stop(
                    SemanticTraversalStopReason.TARGET_CORRECTION_BLOCKED,
                )
            }

            DispatchKind.Exploration -> {
                val currentBinding = requireNotNull(binding)
                if (container.id != dispatched.containerId || container.id != currentBinding.containerId) {
                    return SemanticTraversalDecision.Stop(SemanticTraversalStopReason.CONTAINER_LOST)
                }
                val reverse =
                    currentBinding.reverseAfterBoundary(dispatched.direction)
                        ?: return SemanticTraversalDecision.Stop(
                            SemanticTraversalStopReason.EXPLORATION_EXHAUSTED,
                        )
                if (!container.canMove(reverse)) {
                    SemanticTraversalDecision.Stop(SemanticTraversalStopReason.EXPLORATION_EXHAUSTED)
                } else {
                    null
                }
            }
        }
    }

    private fun bind(snapshot: SemanticTraversalSnapshot): Binding? {
        val container = snapshot.container ?: return null
        val primary = container.primaryDirection() ?: return null
        return Binding(
            containerId = container.id,
            primaryDirection = primary,
            explicitScope = snapshot.explicitScope,
        ).also { binding = it }
    }

    private fun unresolved(snapshot: SemanticTraversalSnapshot): SemanticTraversalDecision.Stop =
        when (snapshot.relation) {
            SemanticTraversalTargetRelation.OutsideBoundContainer -> {
                SemanticTraversalDecision.Stop(
                    SemanticTraversalStopReason.TARGET_OUTSIDE_SCOPE,
                )
            }

            else -> {
                SemanticTraversalDecision.Stop(SemanticTraversalStopReason.TARGET_CONTAINER_UNRESOLVED)
            }
        }

    private fun dispatchCorrection(
        container: SemanticTraversalContainer,
        direction: SemanticTraversalDirection,
        progressSignature: String,
    ): SemanticTraversalDecision {
        if (!container.canMove(direction)) {
            return SemanticTraversalDecision.Stop(SemanticTraversalStopReason.TARGET_CORRECTION_BLOCKED)
        }
        return dispatch(container.id, direction, DispatchKind.Correction, progressSignature)
    }

    private fun dispatchExploration(
        binding: Binding,
        container: SemanticTraversalContainer,
        progressSignature: String,
    ): SemanticTraversalDecision {
        val direction =
            binding.nextExplorationDirection(container)
                ?: return SemanticTraversalDecision.Stop(SemanticTraversalStopReason.EXPLORATION_EXHAUSTED)
        return dispatch(container.id, direction, DispatchKind.Exploration, progressSignature)
    }

    private fun dispatch(
        containerId: String,
        direction: SemanticTraversalDirection,
        kind: DispatchKind,
        progressSignature: String,
    ): SemanticTraversalDecision {
        if (consumedGestures == gestureCap) {
            return SemanticTraversalDecision.Stop(SemanticTraversalStopReason.GESTURE_CAP_EXHAUSTED)
        }
        consumedGestures += 1
        pending = PendingDispatch(containerId, direction, kind, progressSignature)
        return SemanticTraversalDecision.Dispatch(containerId, direction)
    }

    private class Binding(
        val containerId: String,
        val primaryDirection: SemanticTraversalDirection,
        val explicitScope: Boolean,
    ) {
        private var reversed = false

        fun confirmedBoundary(direction: SemanticTraversalDirection) = Unit

        fun reverseAfterBoundary(direction: SemanticTraversalDirection): SemanticTraversalDirection? {
            if (direction != primaryDirection || reversed) return null
            reversed = true
            return primaryDirection.opposite()
        }

        fun nextExplorationDirection(container: SemanticTraversalContainer): SemanticTraversalDirection? {
            val active = if (reversed) primaryDirection.opposite() else primaryDirection
            if (container.canMove(active)) return active
            if (!reversed && !container.canMove(primaryDirection)) {
                val reverse = primaryDirection.opposite()
                if (container.canMove(reverse)) {
                    reversed = true
                    return reverse
                }
            }
            return null
        }
    }

    private data class PendingDispatch(
        val containerId: String,
        val direction: SemanticTraversalDirection,
        val kind: DispatchKind,
        val progressSignature: String,
    )

    private sealed interface DispatchKind {
        data object Exploration : DispatchKind

        data object Correction : DispatchKind
    }
}
