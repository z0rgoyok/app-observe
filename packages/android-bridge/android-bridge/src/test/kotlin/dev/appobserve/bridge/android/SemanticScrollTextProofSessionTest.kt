package dev.appobserve.bridge.android

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

class SemanticScrollTextProofSessionTest {
    @Test
    fun `all mode accumulates each text across observations of one traversal surface`() {
        val scope = scope(traversalRoot = "container")
        val session = session("Условия доставки", "150 ₽")

        session.observe(listOf(candidate("price", "150 ₽", scope)))
        assertFalse(session.isSatisfied())
        assertEquals(listOf("Условия доставки"), session.remainingCondition().texts)

        assertIs<SemanticScrollProofBindingResult.Bound>(session.bind(scope))
        session.observe(listOf(candidate("terms", "Условия доставки", scope)))

        assertTrue(session.isSatisfied())
        assertEquals(listOf("terms", "price"), session.proofNodes().map(ScreenNode::stableId))
    }

    @Test
    fun `proof from a sibling scroll surface never completes the bound traversal`() {
        val delivery = scope(traversalRoot = "delivery")
        val recommendations = scope(traversalRoot = "recommendations")
        val session = session("Условия доставки", "150 ₽")

        session.observe(listOf(candidate("terms", "Условия доставки", delivery)))
        assertIs<SemanticScrollProofBindingResult.Bound>(session.bind(delivery))
        session.observe(listOf(candidate("price", "150 ₽", recommendations)))

        assertFalse(session.isSatisfied())
        assertEquals(listOf("150 ₽"), session.remainingCondition().texts)
        assertEquals(listOf("terms"), session.proofNodes().map(ScreenNode::stableId))
        assertIs<SemanticScrollProofBindingResult.Mismatch>(session.bind(recommendations))
    }

    @Test
    fun `proof without stable id remains valid and is deduplicated by observation entry`() {
        val scope = scope(traversalRoot = "container")
        val session = session("Условия доставки", "150 ₽")

        session.observe(
            listOf(
                candidate(stableId = null, text = "Условия доставки", scope = scope),
                candidate(stableId = null, text = "150 ₽", scope = scope),
            ),
        )

        assertTrue(session.isSatisfied())
        assertEquals(2, session.proofNodes().size)
    }

    @Test
    fun `root proof may combine with one selected surface in the same activity and compose root`() {
        val root = scope(traversalRoot = "composeRoot:1/root")
        val delivery = scope(traversalRoot = "delivery")
        val session = session("Оформление заказа", "Условия доставки")

        session.observe(listOf(candidate("title", "Оформление заказа", root)))
        assertIs<SemanticScrollProofBindingResult.Bound>(session.bind(delivery))
        session.observe(listOf(candidate("terms", "Условия доставки", delivery)))

        assertTrue(session.isSatisfied())
    }

    @Test
    fun `proof never crosses an activity or compose root boundary`() {
        val first = scope(activityInstanceId = 1, composeRootId = "composeRoot:1", traversalRoot = "delivery")
        val secondActivity = scope(activityInstanceId = 2, composeRootId = "composeRoot:1", traversalRoot = "delivery")
        val secondRoot = scope(activityInstanceId = 1, composeRootId = "composeRoot:2", traversalRoot = "delivery")
        val session = session("Условия доставки", "150 ₽")

        session.observe(listOf(candidate("terms", "Условия доставки", first)))
        assertIs<SemanticScrollProofBindingResult.Bound>(session.bind(first))
        session.observe(
            listOf(
                candidate("price-activity", "150 ₽", secondActivity),
                candidate("price-root", "150 ₽", secondRoot),
            ),
        )

        assertFalse(session.isSatisfied())
    }

    @Test
    fun `repeated polling stores only the first proof per expected text and surface`() {
        val scope = scope(traversalRoot = "container")
        val session = session("Условия доставки", "150 ₽")
        val candidates =
            listOf(
                candidate("terms", "Условия доставки", scope),
                candidate("price", "150 ₽", scope),
            )

        repeat(100) {
            session.observe(candidates)
        }

        assertTrue(session.isSatisfied())
        assertEquals(2, session.storedProofCount())
        assertEquals(100, session.observationCount())
    }

    private fun session(vararg texts: String): SemanticScrollTextProofSession =
        SemanticScrollTextProofSession(
            ScreenScrollCondition.Texts(
                texts = texts.toList(),
                mode = ScreenTextConditionMode.ALL,
                match = ScreenTextConditionMatch.EXACT,
                normalizeWhitespace = true,
            ),
        )

    private fun scope(
        activityInstanceId: Int = 1,
        composeRootId: String = "composeRoot:1",
        traversalRoot: String,
    ): SemanticScrollProofScopeIdentity =
        SemanticScrollProofScopeIdentity(
            activityInstanceId = activityInstanceId,
            composeRootId = composeRootId,
            traversalRootStableId = traversalRoot,
            explicitBoundaryStableId = null,
        )

    private fun candidate(
        stableId: String?,
        text: String,
        scope: SemanticScrollProofScopeIdentity,
    ): SemanticScrollTextProofCandidate =
        SemanticScrollTextProofCandidate(
            node =
                ScreenNode(
                    stableId = stableId,
                    text = text,
                    visible = true,
                    enabled = true,
                ),
            scopeIdentity = scope,
        )
}
