package dev.appobserve.bridge.android

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ScreenModelJsonCodecTest {
    @Test
    fun `default bridge identity pins current protocol`() {
        val config = AppObserveBridgeServerConfig(port = 38185)

        assertEquals("0.1.0", config.bridgeVersion)
        assertEquals("18", config.protocolVersion)
    }

    @Test
    fun `query response contains only matched projections`() {
        val model = checkoutLikeModel()
        val response =
            ScreenModelJsonCodec.queryResponse(
                config = AppObserveBridgeServerConfig(port = 38185),
                result =
                    ScreenObservationResult(
                        capturedAtEpochMs = model.capturedAtEpochMs,
                        screenId = model.screenId,
                        source = model.source,
                        projections =
                            listOf(
                                ScreenObservationProjection(
                                    queryId = "payment",
                                    nodes = listOf(model.root.children[2]),
                                ),
                            ),
                    ),
            )

        assertEquals("app-observe-android-bridge", response.getString("backend"))
        assertEquals("composeSemantics", response.getString("modelLevel"))
        assertEquals("currentAppProcess", response.getString("scope"))
        val projection = response.getJSONArray("projections").getJSONObject(0)
        assertEquals("payment", projection.getString("queryId"))
        assertEquals(1, projection.getInt("matchedCount"))
        assertEquals(
            "payment-method-section",
            projection.getJSONArray("nodes").getJSONObject(0).getString("testTag"),
        )
        val matchedNode = projection.getJSONArray("nodes").getJSONObject(0)
        assertTrue(matchedNode.has("stableId"))
        assertTrue(matchedNode.has("accessibilityId"))
        assertTrue(matchedNode.has("contentDescription"))
        assertTrue(matchedNode.has("role"))
        assertFalse(matchedNode.has("interactionGeometry"))
        assertFalse(matchedNode.has("textSpans"))
        assertFalse(response.has("proofSnapshot"))
    }

    @Test
    fun `snapshot response owns the full structural tree`() {
        val response =
            ScreenModelJsonCodec.snapshotResponse(
                config = AppObserveBridgeServerConfig(port = 38185),
                model = checkoutLikeModel(),
            )

        val snapshot = response.getJSONObject("snapshot")
        val root = snapshot.getJSONObject("root")
        assertEquals(4, root.getJSONArray("children").length())
        assertTrue(root.has("bounds"))
        assertTrue(root.has("scrollable"))
        assertTrue(root.has("clickable"))
        assertTrue(root.has("source"))
        val span =
            root
                .getJSONArray("children")
                .getJSONObject(0)
                .getJSONArray("textSpans")
                .getJSONObject(0)
        assertEquals(8, span.getInt("start"))
        assertEquals(16, span.getInt("end"))
        assertEquals("доставки", span.getString("text"))
        assertEquals("#81BB3C", span.getString("colorHex"))
    }

    @Test
    fun `selector matches offscreen node without viewport dependency`() {
        val model = checkoutLikeModel()
        val selector =
            ScreenSelector(
                kind = ScreenSelectorKind.TEST_TAG,
                value = "payment-method-section",
            )

        val match = model.flatten().single(selector::matches)

        assertEquals(false, match.visible)
        assertEquals("Способ оплаты", match.text)
    }

    @Test
    fun `decode selector rejects blank value`() {
        val error =
            kotlin
                .runCatching {
                    ScreenModelJsonCodec.run {
                        JSONObject("""{"kind":"testTag","value":""}""").toScreenSelector()
                    }
                }.exceptionOrNull()

        assertTrue(error is IllegalArgumentException)
        assertEquals("selector value must not be blank", error.message)
    }

    @Test
    fun `health metadata advertises release safety failure category`() {
        val categories = ScreenModelJsonCodec.failureCategories().toString()
        val capabilities = ScreenModelJsonCodec.capabilities(FakeProvider()).toString()

        assertTrue(categories.contains("RELEASE_SAFETY_VIOLATION"))
        assertTrue(capabilities.contains("observeSelectors"))
        assertTrue(capabilities.contains("screenModelSnapshot"))
        assertFalse(capabilities.contains("scrollToSelector"))
        assertFalse(capabilities.contains("checkout"))
    }

    @Test
    fun `error response keeps internal exception diagnostics`() {
        val response =
            ScreenModelJsonCodec.errorResponse(
                config = AppObserveBridgeServerConfig(port = 38185),
                modelLevel = "composeSemantics",
                category = "BRIDGE_INTERNAL_ERROR",
                message = "java.lang.IllegalStateException",
                error = IllegalStateException("semantics tree crashed"),
            )

        val error = response.getJSONObject("error")

        assertEquals("BRIDGE_INTERNAL_ERROR", error.getString("category"))
        assertEquals("java.lang.IllegalStateException", error.getString("message"))
        assertEquals(0, error.getJSONObject("parameters").length())
        assertEquals("java.lang.IllegalStateException", error.getString("exceptionClass"))
        assertTrue(error.getString("stackTrace").contains("semantics tree crashed"))
    }

    @Test
    fun `capabilities are owned by provider`() {
        val capabilities = ScreenModelJsonCodec.capabilities(ScrollableFakeProvider()).toString()

        assertTrue(capabilities.contains("scrollToSelector"))
        assertTrue(capabilities.contains("scrollToSelectorGestureCap"))
        assertTrue(capabilities.contains("tapSelector"))
        assertTrue(capabilities.contains("setTextSelector"))
    }

    @Test
    fun `scroll response exposes requested applied and performed budget`() {
        val model = checkoutLikeModel()
        val response =
            ScreenModelJsonCodec.run {
                ScreenActionResult(
                    status = "success",
                    stopReason = "FOUND",
                    attempts = 15,
                    model = model,
                    matchedNodes = emptyList(),
                    scrollBudget =
                        ScreenScrollBudgetEvidence(
                            requestedGestureCap = 16,
                            appliedGestureCap = 16,
                            performedSwipes = 14,
                        ),
                ).toJson(AppObserveBridgeServerConfig(port = 38185))
            }

        val budget = response.getJSONObject("scrollBudget")
        assertEquals(16, budget.getInt("requestedGestureCap"))
        assertEquals(16, budget.getInt("appliedGestureCap"))
        assertEquals(14, budget.getInt("performedSwipes"))
    }

    @Test
    fun `deep screen model is rejected before recursive JSON projection`() {
        var node = ScreenNode(stableId = "leaf")
        repeat(BridgePayloadSizePolicy.maximumScreenModelDepth) { index ->
            node =
                ScreenNode(
                    stableId = "node-$index",
                    children = listOf(node),
                )
        }
        val model = ScreenModel(source = "android", root = node)

        val error =
            assertFailsWith<ScreenBridgeFailure> {
                ScreenModelJsonCodec.snapshotResponse(
                    config = AppObserveBridgeServerConfig(port = 38185),
                    model = model,
                )
            }

        assertEquals("BRIDGE_INTERNAL_ERROR", error.category)
        assertTrue(error.message.contains("screen model depth"))
    }

    @Test
    fun `screen model shape limits expose their generated v14 reason`() {
        val textSpanError =
            assertFailsWith<ScreenBridgeFailure> {
                ScreenModelJsonCodec.snapshotResponse(
                    config = AppObserveBridgeServerConfig(port = 38185),
                    model =
                        ScreenModel(
                            source = "android",
                            root =
                                ScreenNode(
                                    stableId = "text-span-overflow",
                                    textSpans =
                                        List(BridgePayloadSizePolicy.maximumTextSpansPerNode + 1) {
                                            ScreenTextSpan(start = 0, end = 1, text = "x", colorHex = "#fff")
                                        },
                                ),
                        ),
                )
            }
        assertEquals(
            AppObserveBridgePayloadPolicyReason.screenModelTextSpansPerNode,
            textSpanError.parameters["payloadPolicyReason"],
        )

        val stateError =
            assertFailsWith<ScreenBridgeFailure> {
                ScreenModelJsonCodec.snapshotResponse(
                    config = AppObserveBridgeServerConfig(port = 38185),
                    model =
                        ScreenModel(
                            source = "android",
                            root =
                                ScreenNode(
                                    stableId = "state-overflow",
                                    state =
                                        (0..BridgePayloadSizePolicy.maximumStateEntriesPerNode)
                                            .associate { index -> "key-$index" to "value" },
                                ),
                        ),
                )
            }
        assertEquals(
            AppObserveBridgePayloadPolicyReason.screenModelStateEntriesPerNode,
            stateError.parameters["payloadPolicyReason"],
        )
    }

    private fun checkoutLikeModel(): ScreenModel =
        ScreenModel(
            screenId = "checkout",
            source = "android-compose-debug-provider",
            root =
                ScreenNode(
                    stableId = "root",
                    testTag = "checkout-root",
                    visible = true,
                    children =
                        listOf(
                            ScreenNode(
                                stableId = "delivery",
                                testTag = "delivery-section",
                                text = "Условия доставки",
                                textSpans =
                                    listOf(
                                        ScreenTextSpan(
                                            start = 8,
                                            end = 16,
                                            text = "доставки",
                                            colorHex = "#81BB3C",
                                        ),
                                    ),
                                visible = true,
                            ),
                            ScreenNode(
                                stableId = "recipient",
                                testTag = "recipient-section",
                                text = "Получатель заказа",
                                visible = true,
                            ),
                            ScreenNode(
                                stableId = "payment",
                                testTag = "payment-method-section",
                                text = "Способ оплаты",
                                visible = false,
                                bounds = null,
                                interactionGeometry =
                                    ScreenInteractionGeometry(
                                        targetBounds =
                                            ScreenBounds(
                                                left = 24.0,
                                                top = 920.0,
                                                right = 336.0,
                                                bottom = 980.0,
                                            ),
                                        scrollViewport =
                                            ScreenBounds(
                                                left = 0.0,
                                                top = 120.0,
                                                right = 360.0,
                                                bottom = 840.0,
                                            ),
                                        interactionViewport =
                                            ScreenBounds(
                                                left = 0.0,
                                                top = 228.0,
                                                right = 360.0,
                                                bottom = 714.0,
                                            ),
                                    ),
                            ),
                            ScreenNode(
                                stableId = "submit",
                                testTag = "submit-order-button",
                                text = "Оформить заказ",
                                visible = false,
                            ),
                        ),
                ),
        )

    private open class FakeProvider : ScreenModelProvider {
        override fun currentScreenModel(timeoutMs: Long): ScreenModel =
            ScreenModel(
                screenId = "fake",
                source = "fake",
                root = ScreenNode(stableId = "root"),
            )

        override fun querySelectors(
            query: ScreenObservationQuery,
            timeoutMs: Long,
        ): ScreenObservationResult {
            val model = currentScreenModel(timeoutMs)
            return screenObservationResult(model, query) { emptyList() }
        }
    }

    private class ScrollableFakeProvider : FakeProvider() {
        override val capabilities: Set<ScreenModelCapability> =
            super.capabilities +
                setOf(
                    ScreenModelCapability.TAP_SELECTOR,
                    ScreenModelCapability.SCROLL_TO_SELECTOR,
                    ScreenModelCapability.SCROLL_TO_SELECTOR_GESTURE_CAP,
                    ScreenModelCapability.SET_TEXT_SELECTOR,
                )
    }
}
