package dev.appobserve.bridge.android

import kotlin.test.Test
import kotlin.test.assertEquals

class AndroidComposeActionProofModelFactoryTest {
    @Test
    fun `all Compose action owners publish one exact proof envelope`() {
        // Единый envelope позволяет Runner одинаково доказать обычное действие и семантический скролл;
        // потеря identity, дополнительного proof state или порядка уникальных nodes сделает evidence неоднозначным.
        val matched = ScreenNode(stableId = "matched")
        val context = ScreenNode(stableId = "context")

        val model =
            androidComposeActionProofModel(
                proofContext =
                    AndroidComposeActionProofContext(
                        screenId = "CheckoutActivity",
                        activityInstanceId = 17,
                        activityState = "resumed",
                        packageName = "dev.appobserve.fixture",
                    ),
                matchedNodes = listOf(matched),
                contextNodes = listOf(context, matched),
                proofState = mapOf("terminalVisibility" to "FULL_INTERACTION_SAFE"),
            )

        assertEquals("CheckoutActivity", model.screenId)
        assertEquals("android-compose-semantics-action-proof", model.source)
        assertEquals("actionProof", model.root.stableId)
        assertEquals("actionProof", model.root.role)
        assertEquals(true, model.root.visible)
        assertEquals(true, model.root.enabled)
        assertEquals("qa-contour", model.root.source)
        assertEquals(
            mapOf(
                "activityState" to "resumed",
                "packageName" to "dev.appobserve.fixture",
                "matchedNodeCount" to "1",
                "terminalVisibility" to "FULL_INTERACTION_SAFE",
            ),
            model.root.state,
        )
        assertEquals(listOf(matched, context), model.root.children)
    }
}
