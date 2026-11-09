package dev.appobserve.bridge.android

/**
 * Resolves the nearest viable container for every target before ranking those target/container
 * pairs deterministically. A parent may have a larger viewport and appear geometrically closer,
 * but an inner scroll owner must be given the first chance to reveal its own child.
 *
 * A known unfulfilled target with no movable ancestor is already a terminal `NO_PROGRESS`.
 * Fallback selection is intentionally reserved for a condition that has not materialised a
 * target in the current semantic tree.
 */
internal data class SemanticScrollPair<Target, Container, Mutation : Any>(
    val target: Target,
    val container: Container,
    val mutation: Mutation,
    val targetDistance: Float,
    val ancestorDistance: Int,
    val targetId: String,
    val containerId: String,
)

internal fun <Target, Container, Mutation : Any> resolveViableSemanticScrollPair(
    targets: List<Target>,
    ancestorsOf: (Target) -> Sequence<Pair<Container, Int>>,
    mutationFor: (target: Target, container: Container) -> Mutation?,
    isViable: (container: Container, mutation: Mutation) -> Boolean,
    targetDistance: (target: Target, container: Container) -> Float,
    targetId: (Target) -> String,
    containerId: (Container) -> String,
): SemanticScrollPair<Target, Container, Mutation>? {
    return targets
        .asSequence()
        .mapNotNull { target ->
            ancestorsOf(target)
                .mapNotNull { (container, ancestorDistance) ->
                    val mutation = mutationFor(target, container) ?: return@mapNotNull null
                    if (!isViable(container, mutation)) return@mapNotNull null
                    SemanticScrollPair(
                        target = target,
                        container = container,
                        mutation = mutation,
                        targetDistance = targetDistance(target, container),
                        ancestorDistance = ancestorDistance,
                        targetId = targetId(target),
                        containerId = containerId(container),
                    )
                }.firstOrNull()
        }.sortedWith(
            compareBy<SemanticScrollPair<Target, Container, Mutation>> { pair -> pair.targetDistance }
                .thenBy { pair -> pair.ancestorDistance }
                .thenBy { pair -> pair.targetId }
                .thenBy { pair -> pair.containerId },
        ).firstOrNull()
}
