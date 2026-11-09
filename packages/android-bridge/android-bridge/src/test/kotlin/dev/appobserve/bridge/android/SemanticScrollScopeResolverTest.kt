package dev.appobserve.bridge.android

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class SemanticScrollScopeResolverTest {
    @Test
    fun `explicit container rejects a target that belongs outside its semantic scope`() {
        val container = node(id = "container", testTag = "deliveryTerms")
        val targetOutside = node(id = "outside", text = "Стоимость доставки")
        val targetInside = node(id = "inside", text = "Другой текст", ancestors = setOf("container"))

        val resolution =
            resolve(
                nodes = listOf(container, targetOutside, targetInside),
                containerSelector = ScreenSelector(ScreenSelectorKind.TEST_TAG, "deliveryTerms"),
                condition = textsCondition("Стоимость доставки"),
            )

        val failure = assertIs<SemanticScrollScopeResolution.Failure<TestNode>>(resolution)
        assertEquals("TARGET_OUTSIDE_SCOPE", failure.stopReason)
    }

    @Test
    fun `nested explicit container includes only its own descendants`() {
        val outer = node(id = "outer", testTag = "outer")
        val inner = node(id = "inner", testTag = "inner", ancestors = setOf("outer"))
        val targetInOuterOnly =
            node(
                id = "outer-target",
                text = "Стоимость доставки",
                ancestors = setOf("outer"),
            )
        val targetInInner =
            node(
                id = "inner-target",
                text = "Стоимость доставки",
                ancestors = setOf("outer", "inner"),
            )

        val resolution =
            resolve(
                nodes = listOf(outer, inner, targetInOuterOnly, targetInInner),
                containerSelector = ScreenSelector(ScreenSelectorKind.TEST_TAG, "inner"),
                condition = textsCondition("Стоимость доставки"),
            )

        val available = assertIs<SemanticScrollScopeResolution.Available<TestNode>>(resolution)
        assertEquals(listOf("inner", "inner-target"), available.scopedNodes.map(TestNode::id))
        assertEquals(listOf("inner-target"), available.matchedNodes.map(TestNode::id))
        assertTrue(available.conditionSatisfied)
    }

    @Test
    fun `missing explicit container fails without exposing global target as terminal proof`() {
        val globalTarget = node(id = "global-target", text = "Стоимость доставки")

        val resolution =
            resolve(
                nodes = listOf(globalTarget),
                containerSelector = ScreenSelector(ScreenSelectorKind.TEST_TAG, "deliveryTerms"),
                condition = textsCondition("Стоимость доставки"),
            )

        val failure = assertIs<SemanticScrollScopeResolution.Failure<TestNode>>(resolution)
        assertEquals("CONTAINER_NOT_FOUND", failure.stopReason)
    }

    @Test
    fun `ambiguous explicit container fails before mutation`() {
        val first = node(id = "first", testTag = "deliveryTerms")
        val second = node(id = "second", testTag = "deliveryTerms")

        val resolution =
            resolve(
                nodes = listOf(first, second),
                containerSelector = ScreenSelector(ScreenSelectorKind.TEST_TAG, "deliveryTerms"),
                condition = textsCondition("Стоимость доставки"),
            )

        val failure = assertIs<SemanticScrollScopeResolution.Failure<TestNode>>(resolution)
        assertEquals("ACTION_UNAVAILABLE", failure.stopReason)
    }

    @Test
    fun `resolution exposes only interaction safe matches as proof candidates`() {
        val visible = node(id = "visible", text = "150 ₽", eligible = true)
        val offscreen = node(id = "offscreen", text = "150 ₽", eligible = false)

        val resolution =
            resolve(
                nodes = listOf(visible, offscreen),
                containerSelector = null,
                condition = textsCondition("150 ₽"),
            )

        val available = assertIs<SemanticScrollScopeResolution.Available<TestNode>>(resolution)
        assertEquals(listOf("visible", "offscreen"), available.matchedNodes.map(TestNode::id))
        assertEquals(listOf("visible"), available.eligibleMatchedNodes.map(TestNode::id))
        assertTrue(available.conditionSatisfied)
    }

    private fun resolve(
        nodes: List<TestNode>,
        containerSelector: ScreenSelector?,
        condition: ScreenScrollCondition,
    ): SemanticScrollScopeResolution<TestNode> =
        resolveSemanticScrollScope(
            nodes = nodes,
            condition = condition,
            containerSelector = containerSelector,
            toScreenNode = TestNode::screenNode,
            contains = { container, candidate ->
                container.id == candidate.id || container.id in candidate.ancestors
            },
            isEligibleProofNode = TestNode::eligible,
        )

    private fun textsCondition(expected: String): ScreenScrollCondition.Texts =
        ScreenScrollCondition.Texts(
            texts = listOf(expected),
            mode = ScreenTextConditionMode.ALL,
            match = ScreenTextConditionMatch.EXACT,
            normalizeWhitespace = false,
        )

    private fun node(
        id: String,
        testTag: String? = null,
        text: String? = null,
        ancestors: Set<String> = emptySet(),
        eligible: Boolean = true,
    ): TestNode =
        TestNode(
            id = id,
            screenNode = ScreenNode(stableId = id, testTag = testTag, text = text),
            ancestors = ancestors,
            eligible = eligible,
        )

    private data class TestNode(
        val id: String,
        val screenNode: ScreenNode,
        val ancestors: Set<String> = emptySet(),
        val eligible: Boolean = true,
    )
}
