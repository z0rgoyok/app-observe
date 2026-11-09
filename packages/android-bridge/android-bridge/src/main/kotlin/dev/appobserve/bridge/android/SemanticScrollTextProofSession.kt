package dev.appobserve.bridge.android

/**
 * Stable boundary of one semantic traversal surface.
 *
 * The gesture owner may move from an inner container to an outer container while correcting
 * visibility. The traversal root stays stable and prevents evidence from a sibling surface from
 * being combined into the same action proof.
 */
internal data class SemanticScrollProofScopeIdentity(
    val activityInstanceId: Int,
    val composeRootId: String,
    val traversalRootStableId: String,
    val explicitBoundaryStableId: String?,
) {
    val isRootLevel: Boolean
        get() = traversalRootStableId == "$composeRootId/root"

    fun diagnosticValue(): String =
        buildString {
            append("activity:")
            append(activityInstanceId)
            append("/compose:")
            append(composeRootId)
            append("/traversal:")
            append(traversalRootStableId)
            explicitBoundaryStableId?.let { boundary ->
                append("/boundary:")
                append(boundary)
            }
        }
}

internal data class SemanticScrollTextProofCandidate(
    val node: ScreenNode,
    val scopeIdentity: SemanticScrollProofScopeIdentity,
)

internal sealed interface SemanticScrollProofBindingResult {
    data object Bound : SemanticScrollProofBindingResult

    data class Mismatch(
        val expected: SemanticScrollProofScopeIdentity,
        val observed: SemanticScrollProofScopeIdentity,
    ) : SemanticScrollProofBindingResult
}

/**
 * Accumulates text proof satisfying the condition's terminal visibility across observations of
 * one finite semantic traversal.
 *
 * `ALL` means that each expected text is observed at least once inside one compatible traversal
 * surface. It does not require all texts to coexist in the terminal viewport.
 */
internal class SemanticScrollTextProofSession(
    private val condition: ScreenScrollCondition.Texts,
) {
    private val entriesByExpectedIndex =
        condition.texts.indices.associateWith {
            linkedMapOf<SemanticScrollProofScopeIdentity, SemanticScrollTextProofEntry>()
        }
    private var observationCount = 0
    private var boundScope: SemanticScrollProofScopeIdentity? = null

    fun observe(candidates: List<SemanticScrollTextProofCandidate>) {
        val observationIndex = observationCount++
        val acceptedCandidates =
            candidates
                .withIndex()
                .filter { (_, candidate) ->
                    boundScope?.let { scope -> candidate.scopeIdentity.isCompatibleProofScope(scope) } ?: true
                }.sortedWith(
                    compareBy<IndexedValue<SemanticScrollTextProofCandidate>> { (_, candidate) ->
                        candidate.scopeIdentity.diagnosticValue()
                    }.thenBy { (_, candidate) -> candidate.node.stableId.orEmpty() }
                        .thenBy(IndexedValue<SemanticScrollTextProofCandidate>::index),
                )

        condition.texts.forEachIndexed { expectedIndex, expected ->
            acceptedCandidates.forEach { indexed ->
                val candidate = indexed.value
                if (condition.matchesExpected(candidate.node, expected)) {
                    entriesByExpectedIndex
                        .getValue(expectedIndex)
                        .putIfAbsent(
                            candidate.scopeIdentity,
                            SemanticScrollTextProofEntry(
                                observationIndex = observationIndex,
                                candidateIndex = indexed.index,
                                node = candidate.node,
                                scopeIdentity = candidate.scopeIdentity,
                            ),
                        )
                }
            }
        }
    }

    fun bind(scopeIdentity: SemanticScrollProofScopeIdentity): SemanticScrollProofBindingResult {
        val current = boundScope
        if (current == null) {
            boundScope = scopeIdentity
            entriesByExpectedIndex.values.forEach { entries ->
                entries.entries.removeAll { (_, entry) ->
                    !entry.scopeIdentity.isCompatibleProofScope(scopeIdentity)
                }
            }
            return SemanticScrollProofBindingResult.Bound
        }
        return if (current == scopeIdentity) {
            SemanticScrollProofBindingResult.Bound
        } else {
            SemanticScrollProofBindingResult.Mismatch(
                expected = current,
                observed = scopeIdentity,
            )
        }
    }

    fun boundScopeIdentity(): SemanticScrollProofScopeIdentity? = boundScope

    fun activeScopeIdentity(): SemanticScrollProofScopeIdentity? =
        boundScope ?: provisionalScopeCandidates()
            .maxWithOrNull(
                compareBy<SemanticScrollProofScopeIdentity> { scope -> provenExpectedIndices(scope).size }
                    .thenByDescending(SemanticScrollProofScopeIdentity::diagnosticValue),
            )

    fun accepts(scopeIdentity: SemanticScrollProofScopeIdentity): Boolean {
        val active = activeScopeIdentity() ?: return true
        return scopeIdentity.isCompatibleProofScope(active)
    }

    fun isSatisfied(): Boolean {
        val scope = activeScopeIdentity() ?: return false
        val proven = provenExpectedIndices(scope)
        return when (condition.mode) {
            ScreenTextConditionMode.ALL -> proven.size == condition.texts.size
            ScreenTextConditionMode.ANY -> proven.isNotEmpty()
        }
    }

    fun remainingCondition(): ScreenScrollCondition.Texts {
        val scope = activeScopeIdentity()
        val proven = scope?.let(::provenExpectedIndices).orEmpty()
        val remaining =
            when (condition.mode) {
                ScreenTextConditionMode.ALL -> condition.texts.filterIndexed { index, _ -> index !in proven }
                ScreenTextConditionMode.ANY -> if (proven.isEmpty()) condition.texts else emptyList()
            }
        return condition.copy(
            texts =
                remaining.ifEmpty {
                    // A satisfied session is completed before the remaining condition is evaluated.
                    listOf(condition.texts.first())
                },
        )
    }

    fun proofNodes(): List<ScreenNode> {
        val scope = activeScopeIdentity() ?: return emptyList()
        val entries =
            when (condition.mode) {
                ScreenTextConditionMode.ALL -> {
                    condition.texts.indices.mapNotNull { index ->
                        firstCompatibleEntry(index = index, scope = scope)
                    }
                }

                ScreenTextConditionMode.ANY -> {
                    condition.texts.indices
                        .firstNotNullOfOrNull { index ->
                            firstCompatibleEntry(index = index, scope = scope)
                        }?.let(::listOf)
                        .orEmpty()
                }
            }
        val seen = mutableSetOf<String>()
        return entries.mapNotNull { entry ->
            val proofIdentity =
                entry.node.stableId
                    ?.let { stableId -> "stable:$stableId" }
                    ?: "entry:${entry.observationIndex}:${entry.candidateIndex}"
            entry.node.takeIf { seen.add(proofIdentity) }
        }
    }

    fun observationCount(): Int = observationCount

    internal fun storedProofCount(): Int = entriesByExpectedIndex.values.sumOf { entries -> entries.size }

    private fun provisionalScopeCandidates(): Set<SemanticScrollProofScopeIdentity> {
        val allEntries = entriesByExpectedIndex.values.flatMap { entries -> entries.values }
        val nonRootScopes =
            allEntries
                .map(SemanticScrollTextProofEntry::scopeIdentity)
                .filterNot(SemanticScrollProofScopeIdentity::isRootLevel)
                .toSet()
        return if (nonRootScopes.isNotEmpty()) {
            nonRootScopes
        } else {
            allEntries.map(SemanticScrollTextProofEntry::scopeIdentity).toSet()
        }
    }

    private fun provenExpectedIndices(scope: SemanticScrollProofScopeIdentity): Set<Int> =
        entriesByExpectedIndex
            .filterValues { entries ->
                entries.values.any { entry -> entry.scopeIdentity.isCompatibleProofScope(scope) }
            }.keys

    private fun firstCompatibleEntry(
        index: Int,
        scope: SemanticScrollProofScopeIdentity,
    ): SemanticScrollTextProofEntry? =
        entriesByExpectedIndex
            .getValue(index)
            .values
            .firstOrNull { entry -> entry.scopeIdentity.isCompatibleProofScope(scope) }

    private data class SemanticScrollTextProofEntry(
        val observationIndex: Int,
        val candidateIndex: Int,
        val node: ScreenNode,
        val scopeIdentity: SemanticScrollProofScopeIdentity,
    )
}

internal fun SemanticScrollProofScopeIdentity.isCompatibleProofScope(traversalScope: SemanticScrollProofScopeIdentity): Boolean {
    if (activityInstanceId != traversalScope.activityInstanceId) return false
    if (composeRootId != traversalScope.composeRootId) return false
    if (explicitBoundaryStableId != traversalScope.explicitBoundaryStableId) return false
    return traversalRootStableId == traversalScope.traversalRootStableId ||
        isRootLevel ||
        traversalScope.isRootLevel
}
