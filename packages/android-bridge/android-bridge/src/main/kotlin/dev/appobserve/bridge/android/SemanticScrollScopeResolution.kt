package dev.appobserve.bridge.android

/**
 * Resolves the proof scope before a provider selects a scroll mutation.
 *
 * An explicit container is a hard boundary: both terminal success and all proof nodes are
 * evaluated only inside it. The generic shape keeps this contract testable without Android or
 * Compose runtime objects.
 */
internal sealed interface SemanticScrollScopeResolution<out Node> {
    data class Available<Node>(
        val explicitContainer: Node?,
        val scopedNodes: List<Node>,
        val matchedNodes: List<Node>,
        val eligibleMatchedNodes: List<Node>,
        val conditionSatisfied: Boolean,
    ) : SemanticScrollScopeResolution<Node>

    data class Failure<Node>(
        val stopReason: String,
    ) : SemanticScrollScopeResolution<Node>
}

internal fun <Node> resolveSemanticScrollScope(
    nodes: List<Node>,
    condition: ScreenScrollCondition,
    containerSelector: ScreenSelector?,
    toScreenNode: (Node) -> ScreenNode,
    contains: (container: Node, candidate: Node) -> Boolean,
    isEligibleProofNode: (Node) -> Boolean,
): SemanticScrollScopeResolution<Node> {
    val explicitContainer =
        containerSelector?.let { selector ->
            val matches = nodes.filter { node -> selector.matches(toScreenNode(node)) }
            when (matches.size) {
                0 -> return SemanticScrollScopeResolution.Failure(
                    stopReason = "CONTAINER_NOT_FOUND",
                )

                1 -> matches.single()

                else -> return SemanticScrollScopeResolution.Failure(
                    stopReason = "ACTION_UNAVAILABLE",
                )
            }
        }
    val scopedNodes =
        explicitContainer?.let { container ->
            nodes.filter { candidate -> contains(container, candidate) }
        } ?: nodes
    val matchedNodes = scopedNodes.filter { node -> condition.matches(toScreenNode(node)) }
    val matchesOutsideExplicitScope =
        explicitContainer != null &&
            matchedNodes.isEmpty() &&
            nodes.any { node -> condition.matches(toScreenNode(node)) }
    if (matchesOutsideExplicitScope) {
        return SemanticScrollScopeResolution.Failure(
            stopReason = "TARGET_OUTSIDE_SCOPE",
        )
    }
    val eligibleNodes = scopedNodes.filter(isEligibleProofNode)
    val eligibleMatchedNodes = eligibleNodes.filter { node -> condition.matches(toScreenNode(node)) }
    val conditionSatisfied = condition.isSatisfiedByEligibleNodes(eligibleNodes.map(toScreenNode))
    return SemanticScrollScopeResolution.Available(
        explicitContainer = explicitContainer,
        scopedNodes = scopedNodes,
        matchedNodes = matchedNodes,
        eligibleMatchedNodes = eligibleMatchedNodes,
        conditionSatisfied = conditionSatisfied,
    )
}
