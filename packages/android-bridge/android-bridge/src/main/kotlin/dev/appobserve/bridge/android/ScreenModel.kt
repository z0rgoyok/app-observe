package dev.appobserve.bridge.android

data class ScreenModel(
    val screenId: String? = null,
    val source: String,
    val root: ScreenNode,
    val capturedAtEpochMs: Long = System.currentTimeMillis(),
) {
    fun flatten(): List<ScreenNode> = root.flatten()
}

data class ScreenNode(
    val stableId: String? = null,
    /** Stable IDs ordered from the semantic root to the direct parent. */
    val ancestorStableIds: List<String> = emptyList(),
    val testTag: String? = null,
    val accessibilityId: String? = null,
    val text: String? = null,
    val textSpans: List<ScreenTextSpan> = emptyList(),
    val contentDescription: String? = null,
    val role: String? = null,
    val state: Map<String, String> = emptyMap(),
    val bounds: ScreenBounds? = null,
    val interactionGeometry: ScreenInteractionGeometry? = null,
    val visible: Boolean? = null,
    val scrollable: Boolean? = null,
    val clickable: Boolean? = null,
    val enabled: Boolean? = null,
    val source: String? = null,
    val children: List<ScreenNode> = emptyList(),
) {
    fun flatten(): List<ScreenNode> = listOf(this) + children.flatMap(ScreenNode::flatten)
}

data class ScreenTextSpan(
    val start: Int,
    val end: Int,
    val text: String,
    val colorHex: String? = null,
)

data class ScreenBounds(
    val left: Double,
    val top: Double,
    val right: Double,
    val bottom: Double,
)

data class ScrollTargetAxes(
    val horizontal: Boolean,
    val vertical: Boolean,
)

enum class ScreenInteractionViewportKind {
    ROOT,
    SCROLL_OWNER,
}

/**
 * A canonical visibility constraint for one semantic scroll owner. The chain is ordered from
 * the root constraint to the innermost owner; only `SCROLL_OWNER` entries may receive a gesture.
 */
data class ScreenInteractionViewport(
    val ownerId: String,
    val kind: ScreenInteractionViewportKind,
    val bounds: ScreenBounds,
    val axes: ScrollTargetAxes,
)

data class ScreenInteractionGeometry(
    val targetBounds: ScreenBounds,
    val scrollViewport: ScreenBounds,
    val interactionViewport: ScreenBounds,
    val viewportChain: List<ScreenInteractionViewport> = emptyList(),
)

data class ScreenSelector(
    val kind: ScreenSelectorKind,
    val value: String,
) {
    fun matches(node: ScreenNode): Boolean =
        when (kind) {
            ScreenSelectorKind.STABLE_ID -> node.stableId == value
            ScreenSelectorKind.TEST_TAG -> node.testTag == value
            ScreenSelectorKind.ACCESSIBILITY_ID -> node.accessibilityId == value
            ScreenSelectorKind.TEXT -> node.text == value
            ScreenSelectorKind.CONTENT_DESCRIPTION -> node.contentDescription == value
            ScreenSelectorKind.ROLE -> node.role == value
        }
}

data class ScreenObservationQuery(
    val entries: List<ScreenObservationQueryEntry>,
) {
    init {
        require(entries.isNotEmpty()) { "screen observation query requires entries" }
        require(entries.map(ScreenObservationQueryEntry::id).distinct().size == entries.size) {
            "screen observation query ids must be unique"
        }
    }
}

data class ScreenObservationQueryEntry(
    val id: String,
    val kind: ScreenObservationKind,
    val value: String,
    val match: ScreenObservationMatch,
    val normalizeWhitespace: Boolean,
) {
    init {
        require(id.isNotBlank()) { "screen observation query id must not be blank" }
        require(value.isNotBlank()) { "screen observation query value must not be blank" }
    }
}

enum class ScreenObservationKind(
    val wireValue: String,
) {
    TEXT("text"),
    CONTENT_DESCRIPTION("contentDescription"),
    TEST_TAG("testTag"),
    RESOURCE_ID("resourceId"),
    CLICKABLE("clickable"),
}

enum class ScreenObservationMatch(
    val wireValue: String,
) {
    EXACT("exact"),
    CONTAINS("contains"),
}

data class ScreenObservationResult(
    val capturedAtEpochMs: Long = System.currentTimeMillis(),
    val screenId: String?,
    val source: String,
    val projections: List<ScreenObservationProjection>,
) {
    init {
        require(projections.map(ScreenObservationProjection::queryId).distinct().size == projections.size) {
            "screen observation projections must have unique query ids"
        }
    }
}

data class ScreenObservationProjection(
    val queryId: String,
    val nodes: List<ScreenNode>,
)

internal fun ScreenObservationQueryEntry.matches(node: ScreenNode): Boolean {
    val actual =
        when (kind) {
            ScreenObservationKind.TEXT -> node.text
            ScreenObservationKind.CONTENT_DESCRIPTION -> node.contentDescription
            ScreenObservationKind.TEST_TAG -> node.testTag
            ScreenObservationKind.RESOURCE_ID -> null
            ScreenObservationKind.CLICKABLE -> node.clickable?.toString()
        } ?: return false
    val expectedValue = value.forObservationMatch(normalizeWhitespace)
    val actualValue = actual.forObservationMatch(normalizeWhitespace)
    return when (match) {
        ScreenObservationMatch.EXACT -> actualValue == expectedValue
        ScreenObservationMatch.CONTAINS -> actualValue.contains(expectedValue)
    }
}

sealed interface ScreenScrollCondition {
    data class Selector(
        val selector: ScreenSelector,
    ) : ScreenScrollCondition

    data class Texts(
        val texts: List<String>,
        val mode: ScreenTextConditionMode,
        val match: ScreenTextConditionMatch,
        val normalizeWhitespace: Boolean,
    ) : ScreenScrollCondition {
        init {
            require(texts.isNotEmpty()) { "texts must not be empty" }
            require(texts.distinct().size == texts.size) { "texts must be unique" }
        }
    }
}

enum class ScreenScrollTerminalVisibility {
    PRESENTED,
    FULL_INTERACTION_SAFE,
}

enum class ScreenTextConditionMode {
    ALL,
    ANY,
}

enum class ScreenTextConditionMatch {
    EXACT,
    CONTAINS,
}

enum class ScreenScrollDirection {
    UP,
    DOWN,
}

data class ScreenTraversalPolicy(
    val containerSelector: ScreenSelector?,
    val gestureCap: Int,
    val attemptTimeoutMs: Long,
) {
    init {
        BridgeScrollBudget.requireSupported(gestureCap)
        require(attemptTimeoutMs > 0) { "attemptTimeoutMs must be positive" }
    }
}

internal fun ScreenScrollCondition.matches(node: ScreenNode): Boolean =
    when (this) {
        is ScreenScrollCondition.Selector -> {
            selector.matches(node)
        }

        is ScreenScrollCondition.Texts -> {
            texts.any { expected ->
                node.matchesTextCondition(
                    expected = expected,
                    match = match,
                    normalizeWhitespace = normalizeWhitespace,
                )
            }
        }
    }

/** Evaluates one observation containing only nodes eligible under the condition's proof policy. */
internal fun ScreenScrollCondition.isSatisfiedByEligibleNodes(eligibleNodes: List<ScreenNode>): Boolean =
    when (this) {
        is ScreenScrollCondition.Selector -> {
            eligibleNodes.any(selector::matches)
        }

        is ScreenScrollCondition.Texts -> {
            val matchesExpected = { expected: String ->
                eligibleNodes.any { node ->
                    node.matchesTextCondition(
                        expected = expected,
                        match = match,
                        normalizeWhitespace = normalizeWhitespace,
                    )
                }
            }
            when (mode) {
                ScreenTextConditionMode.ALL -> texts.all(matchesExpected)
                ScreenTextConditionMode.ANY -> texts.any(matchesExpected)
            }
        }
    }

internal fun ScreenScrollCondition.Texts.matchesExpected(
    node: ScreenNode,
    expected: String,
): Boolean =
    node.matchesTextCondition(
        expected = expected,
        match = match,
        normalizeWhitespace = normalizeWhitespace,
    )

private fun ScreenNode.matchesTextCondition(
    expected: String,
    match: ScreenTextConditionMatch,
    normalizeWhitespace: Boolean,
): Boolean {
    val expectedValue = expected.forTextCondition(normalizeWhitespace)
    return listOfNotNull(text, contentDescription).any { actual ->
        val actualValue = actual.forTextCondition(normalizeWhitespace)
        when (match) {
            ScreenTextConditionMatch.EXACT -> actualValue == expectedValue
            ScreenTextConditionMatch.CONTAINS -> actualValue.contains(expectedValue)
        }
    }
}

private fun String.forTextCondition(normalizeWhitespace: Boolean): String = if (normalizeWhitespace) trim().replace(Regex("\\s+"), " ") else this

private fun String.forObservationMatch(normalizeWhitespace: Boolean): String = if (normalizeWhitespace) trim().replace(Regex("\\s+"), " ") else this

enum class ScreenSelectorKind(
    val wireValue: String,
) {
    STABLE_ID("stableId"),
    TEST_TAG("testTag"),
    ACCESSIBILITY_ID("accessibilityId"),
    TEXT("text"),
    CONTENT_DESCRIPTION("contentDescription"),
    ROLE("role"),
}

data class ScreenActionResult(
    val status: String,
    val stopReason: String,
    val attempts: Int,
    val model: ScreenModel,
    val matchedNodes: List<ScreenNode>,
    val scrollBudget: ScreenScrollBudgetEvidence? = null,
)

data class ScreenScrollBudgetEvidence(
    val requestedGestureCap: Int,
    val appliedGestureCap: Int,
    val performedSwipes: Int,
)

enum class ScreenModelCapability(
    val wireValue: String,
) {
    AWAIT_IDLE("awaitIdle"),
    OBSERVE_SELECTORS("observeSelectors"),
    SCREEN_MODEL_SNAPSHOT("screenModelSnapshot"),
    TAP_SELECTOR("tapSelector"),
    SCROLL_TO_SELECTOR("scrollToSelector"),
    SCROLL_TO_SELECTOR_GESTURE_CAP("scrollToSelectorGestureCap"),
    SEMANTIC_SCROLL_CONDITION("semanticScrollCondition"),
    SET_TEXT_SELECTOR("setTextSelector"),
    SET_FOCUSED_TEXT("setFocusedText"),
    ACTION_PROOF_SNAPSHOT("actionProofSnapshot"),
    SHUTDOWN("shutdown"),
}
