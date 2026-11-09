package dev.appobserve.bridge.android

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class AndroidComposeSemanticScrollEngineTest {
    @Test
    fun `tc18 presented text proof accepts viewport edge and ignores offscreen duplicate`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 50f),
                            textNode("delivery-terms", "Условия доставки", top = 10.0, visible = true),
                            textNode("courier", "Курьерская доставка", top = 250.0, visible = true),
                            textNode("date", "Пт, 01.05", top = 350.0, visible = true),
                            textNode("visible-price", "150 ₽", top = 450.0, visible = true),
                            textNode("offscreen-price", "150 ₽", top = 1_300.0, visible = false),
                        ),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition =
                    textCondition(
                        "Условия доставки",
                        "Курьерская доставка",
                        "Пт, 01.05",
                        "150 ₽",
                    ),
                traversal = traversal(gestureCap = 6),
                timeoutMs = 3_000L,
            )

        assertEquals("success", result.status)
        assertEquals("FOUND", result.stopReason)
        assertTrue(runtime.commands.isEmpty())
        assertEquals(
            setOf("delivery-terms", "courier", "date", "visible-price"),
            result.matchedNodes.mapNotNull(ScreenNode::stableId).toSet(),
        )
    }

    @Test
    fun `interaction safe text proof corrects the same viewport edge`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 50f),
                            textNode("delivery-terms", "Условия доставки", top = 10.0, visible = true),
                        ),
                    ),
                dispatch = AndroidComposeSemanticScrollDispatch.ActionUnavailable,
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition =
                    textCondition(
                        "Условия доставки",
                    ),
                terminalVisibility = ScreenScrollTerminalVisibility.FULL_INTERACTION_SAFE,
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("ACTION_UNAVAILABLE", result.stopReason)
        assertEquals(1, runtime.commands.size)
    }

    @Test
    fun `selector presented proof accepts a target already exposed at viewport edge`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 50f),
                            taggedNode("results", "resultsBlock", top = 10.0, visible = true),
                        ),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition =
                    ScreenScrollCondition.Selector(
                        ScreenSelector(ScreenSelectorKind.TEST_TAG, "resultsBlock"),
                    ),
                terminalVisibility = ScreenScrollTerminalVisibility.PRESENTED,
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("success", result.status)
        assertEquals("FOUND", result.stopReason)
        assertTrue(runtime.commands.isEmpty())
    }

    @Test
    fun `interaction safe selector proof corrects a target merely presented at viewport edge`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 50f),
                            taggedNode("delivery-terms", "deliveryTermsBlock", top = 10.0, visible = true),
                        ),
                    ),
                dispatch = AndroidComposeSemanticScrollDispatch.ActionUnavailable,
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition =
                    ScreenScrollCondition.Selector(
                        ScreenSelector(ScreenSelectorKind.TEST_TAG, "deliveryTermsBlock"),
                    ),
                terminalVisibility = ScreenScrollTerminalVisibility.FULL_INTERACTION_SAFE,
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("ACTION_UNAVAILABLE", result.stopReason)
        assertEquals(1, runtime.commands.size)
    }

    @Test
    fun `tc18 keeps lower price proof while scrolling to delivery terms and never reverses`() {
        val containerId = "composeRoot:1/node:checkout"
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 100f),
                            textNode("delivery-terms", "Условия доставки", top = -1_540.0, visible = false),
                            textNode("courier", "Курьерская доставка", top = -1_369.0, visible = false),
                            textNode("date", "Пт, 01.05", top = -1_230.0, visible = false),
                            textNode("upper-price", "150 ₽", top = -1_171.0, visible = false),
                            textNode("lower-price", "150 ₽", top = 700.0, visible = true),
                        ),
                        observation(
                            container(value = 50f),
                            textNode("delivery-terms", "Условия доставки", top = 200.0, visible = true),
                            textNode("courier", "Курьерская доставка", top = 300.0, visible = true),
                            textNode("date", "Пт, 01.05", top = 400.0, visible = true),
                            textNode("upper-price", "150 ₽", top = 500.0, visible = true),
                            textNode("lower-price", "150 ₽", top = 1_988.0, visible = false),
                        ),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition =
                    textCondition(
                        "Условия доставки",
                        "Курьерская доставка",
                        "Пт, 01.05",
                        "150 ₽",
                    ),
                traversal = traversal(gestureCap = 6),
                timeoutMs = 3_000L,
            )

        assertEquals("success", result.status)
        assertEquals("FOUND", result.stopReason)
        assertEquals(1, result.scrollBudget?.performedSwipes)
        assertEquals(1, runtime.commands.size)
        assertEquals(containerId, runtime.commands.single().containerStableId)
        assertEquals("composeRoot:1", runtime.commands.single().composeRootId)
        assertTrue(
            runtime.commands
                .single()
                .targetDelta.y < 0.0,
        )
        assertEquals(
            setOf("delivery-terms", "courier", "date", "lower-price"),
            result.matchedNodes.mapNotNull(ScreenNode::stableId).toSet(),
        )
        assertEquals(
            "eventually-each-within-traversal",
            result.model.root.state["proofSemantics"],
        )
    }

    @Test
    fun `terminal text proof wins while range progress is still being polled`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 100f),
                            textNode("target", "Условия доставки", top = -200.0, visible = false),
                        ),
                        observation(
                            container(value = 100f),
                            textNode("target", "Условия доставки", top = 200.0, visible = true),
                        ),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Условия доставки"),
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("success", result.status)
        assertEquals("FOUND", result.stopReason)
        assertEquals(1, runtime.commands.size)
    }

    @Test
    fun `selector action keeps terminal proof in the current observation`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 0f),
                            taggedNode("delivery-terms", "deliveryTermsBlock", top = 200.0, visible = true),
                        ),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition =
                    ScreenScrollCondition.Selector(
                        ScreenSelector(ScreenSelectorKind.TEST_TAG, "deliveryTermsBlock"),
                    ),
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("success", result.status)
        assertEquals("FOUND", result.stopReason)
        assertTrue(runtime.commands.isEmpty())
        assertEquals(listOf("delivery-terms"), result.matchedNodes.map(ScreenNode::stableId))
    }

    @Test
    fun `runtime container loss is reported without another command`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 100f),
                            textNode("target", "Условия доставки", top = -200.0, visible = false),
                        ),
                    ),
                dispatch = AndroidComposeSemanticScrollDispatch.ContainerLost,
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Условия доставки"),
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("CONTAINER_LOST", result.stopReason)
        assertEquals(1, runtime.commands.size)
    }

    @Test
    fun `command carries identities and geometry from the decision observation`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 100f),
                            textNode("target", "Условия доставки", top = -120.0, visible = false),
                        ),
                    ),
                dispatch = AndroidComposeSemanticScrollDispatch.ActionUnavailable,
            )

        AndroidComposeSemanticScrollEngine(runtime).execute(
            condition = textCondition("Условия доставки"),
            traversal = traversal(gestureCap = 3),
            timeoutMs = 3_000L,
        )

        val command = assertNotNull(runtime.commands.singleOrNull())
        assertEquals("composeRoot:1", command.composeRootId)
        assertEquals("composeRoot:1/node:checkout", command.containerStableId)
        assertEquals("target", command.targetStableId)
        assertEquals(ScreenScrollDirection.DOWN, command.direction)
        assertTrue(command.targetDelta.y < 0.0)
    }

    @Test
    fun `gesture cap terminates exploration after exactly the configured mutations`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(container(value = 50f)),
                        observation(container(value = 70f)),
                        observation(container(value = 70f)),
                        observation(container(value = 90f)),
                        observation(container(value = 90f)),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Отсутствующий текст"),
                traversal = traversal(gestureCap = 2),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("GESTURE_CAP_EXHAUSTED", result.stopReason)
        assertEquals(2, runtime.commands.size)
        assertEquals(2, result.scrollBudget?.performedSwipes)
    }

    @Test
    fun `post-swipe timeout requires a fresh observation before another mutation`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(container(value = 40f)),
                        observation(
                            container(value = 60f),
                            textNode("target", "Условия доставки", top = 100.0, visible = true),
                        ),
                    ),
                timeoutObservationCalls = setOf(2),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Условия доставки"),
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("success", result.status)
        assertEquals("FOUND", result.stopReason)
        assertEquals(listOf(ScreenScrollDirection.DOWN), runtime.commands.map { it.direction })
        assertEquals(1, result.scrollBudget?.performedSwipes)
    }

    @Test
    fun `confirmed no progress reverses exploration exactly once`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations = listOf(observation(container(value = 40f))),
                timeoutObservationCalls = setOf(3, 5),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Отсутствующий текст"),
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("EXPLORATION_EXHAUSTED", result.stopReason)
        assertEquals(
            listOf(ScreenScrollDirection.DOWN, ScreenScrollDirection.UP),
            runtime.commands.map(AndroidComposeSemanticScrollCommand::direction),
        )
        assertEquals(3, result.attempts)
        assertEquals(2, result.scrollBudget?.performedSwipes)
    }

    @Test
    fun `cancellation during progress observation escapes without another mutation`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations = listOf(observation(container(value = 40f))),
                cancelledObservationCalls = setOf(2),
            )

        assertFailsWith<InterruptedException> {
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Отсутствующий текст"),
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )
        }
        assertTrue(Thread.interrupted())
        assertEquals(1, runtime.commands.size)
    }

    @Test
    fun `bound traversal reports container loss when its compose owner disappears`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 100f),
                            textNode("target", "Условия доставки", top = -200.0, visible = false),
                        ),
                        observation(),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Условия доставки"),
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("CONTAINER_LOST", result.stopReason)
        assertEquals(1, runtime.commands.size)
    }

    @Test
    fun `expired runtime dispatch preserves the functional timeout reason`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 100f),
                            textNode("target", "Условия доставки", top = -200.0, visible = false),
                        ),
                    ),
                dispatch = AndroidComposeSemanticScrollDispatch.DeadlineExpired,
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Условия доставки"),
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("TIMEOUT", result.stopReason)
        assertEquals(1, runtime.commands.size)
    }

    @Test
    fun `bound explicit container disappearance is reported as container loss`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 50f),
                            textNode("terms", "Условия доставки", top = 200.0, visible = true),
                        ),
                        observation(),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Условия доставки", "150 ₽"),
                traversal =
                    traversal(
                        gestureCap = 3,
                        containerTestTag = "checkout",
                    ),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("CONTAINER_LOST", result.stopReason)
        assertTrue(
            result.model.root.state
                .containsKey("proofScopeExpected"),
        )
        assertTrue(
            result.model.root.state
                .containsKey("proofScopeObserved"),
        )
    }

    @Test
    fun `remaining text outside explicit boundary fails after partial temporal proof`() {
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 50f),
                            textNode("terms", "Условия доставки", top = 200.0, visible = true),
                        ),
                        observation(
                            container(value = 70f),
                            textNode("terms", "Условия доставки", top = 200.0, visible = true),
                            textNode(
                                stableId = "outside-price",
                                text = "150 ₽",
                                top = 300.0,
                                visible = true,
                                containerStableId = null,
                            ),
                        ),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Условия доставки", "150 ₽"),
                traversal =
                    traversal(
                        gestureCap = 3,
                        containerTestTag = "checkout",
                    ),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("TARGET_OUTSIDE_SCOPE", result.stopReason)
        assertEquals(1, runtime.commands.size)
    }

    @Test
    fun `remaining text in sibling surface never completes implicit traversal`() {
        val firstContainer = "composeRoot:1/node:checkout"
        val siblingContainer = "composeRoot:1/node:recommendations"
        val runtime =
            FakeSemanticScrollRuntime(
                observations =
                    listOf(
                        observation(
                            container(value = 50f, stableId = firstContainer),
                            textNode(
                                stableId = "terms",
                                text = "Условия доставки",
                                top = 200.0,
                                visible = true,
                                containerStableId = firstContainer,
                            ),
                        ),
                        observation(
                            container(value = 70f, stableId = firstContainer),
                            container(value = 50f, stableId = siblingContainer, testTag = "recommendations"),
                            textNode(
                                stableId = "terms",
                                text = "Условия доставки",
                                top = 200.0,
                                visible = true,
                                containerStableId = firstContainer,
                            ),
                            textNode(
                                stableId = "sibling-price",
                                text = "150 ₽",
                                top = 300.0,
                                visible = true,
                                containerStableId = siblingContainer,
                            ),
                        ),
                    ),
            )

        val result =
            AndroidComposeSemanticScrollEngine(runtime).execute(
                condition = textCondition("Условия доставки", "150 ₽"),
                traversal = traversal(gestureCap = 3),
                timeoutMs = 3_000L,
            )

        assertEquals("failed", result.status)
        assertEquals("TARGET_CONTAINER_MISMATCH", result.stopReason)
        assertEquals(1, runtime.commands.size)
    }

    private fun textCondition(vararg texts: String): ScreenScrollCondition.Texts =
        ScreenScrollCondition.Texts(
            texts = texts.toList(),
            mode = ScreenTextConditionMode.ALL,
            match = ScreenTextConditionMatch.EXACT,
            normalizeWhitespace = true,
        )

    private fun AndroidComposeSemanticScrollEngine.execute(
        condition: ScreenScrollCondition,
        traversal: ScreenTraversalPolicy,
        timeoutMs: Long,
    ): ScreenActionResult =
        execute(
            condition = condition,
            terminalVisibility = ScreenScrollTerminalVisibility.PRESENTED,
            traversal = traversal,
            timeoutMs = timeoutMs,
        )

    private fun traversal(
        gestureCap: Int,
        containerTestTag: String? = null,
    ): ScreenTraversalPolicy =
        ScreenTraversalPolicy(
            containerSelector =
                containerTestTag?.let { testTag ->
                    ScreenSelector(ScreenSelectorKind.TEST_TAG, testTag)
                },
            gestureCap = gestureCap,
            attemptTimeoutMs = 3_000L,
        )

    private fun observation(vararg nodes: AndroidComposeSemanticNodeSnapshot): AndroidComposeSemanticObservation =
        AndroidComposeSemanticObservation(
            proofContext =
                AndroidComposeActionProofContext(
                    screenId = "CheckoutActivity",
                    activityInstanceId = 1,
                    activityState = "resumed",
                    packageName = "dev.appobserve.fixture.debug",
                ),
            nodes = nodes.toList(),
        )

    private fun container(
        value: Float,
        stableId: String = "composeRoot:1/node:checkout",
        testTag: String = "checkout",
    ): AndroidComposeSemanticNodeSnapshot {
        val bounds = viewportBounds()
        val range =
            AndroidComposeVerticalScrollRange(
                value = value,
                maxValue = 100f,
                reverseScrolling = false,
            )
        return AndroidComposeSemanticNodeSnapshot(
            stableId = stableId,
            composeRootId = "composeRoot:1",
            screenNode =
                ScreenNode(
                    stableId = stableId,
                    testTag = testTag,
                    role = "scrollContainer",
                    bounds = bounds,
                    visible = true,
                    enabled = true,
                    scrollable = true,
                ),
            verticalScroll =
                AndroidComposeVerticalScrollSnapshot(
                    value = range.value,
                    maxValue = range.maxValue,
                    canMoveTargetUp = range.canMoveTarget(ScreenScrollDirection.UP),
                    canMoveTargetDown = range.canMoveTarget(ScreenScrollDirection.DOWN),
                    distanceToTargetUpBoundary = range.distanceToTargetBoundary(ScreenScrollDirection.UP),
                    distanceToTargetDownBoundary = range.distanceToTargetBoundary(ScreenScrollDirection.DOWN),
                    actionAvailable = true,
                ),
            effectiveViewportBounds = bounds,
        )
    }

    private fun textNode(
        stableId: String,
        text: String,
        top: Double,
        visible: Boolean,
        containerStableId: String? = "composeRoot:1/node:checkout",
    ): AndroidComposeSemanticNodeSnapshot =
        semanticNode(
            stableId = stableId,
            text = text,
            testTag = null,
            top = top,
            visible = visible,
            containerStableId = containerStableId,
        )

    private fun taggedNode(
        stableId: String,
        testTag: String,
        top: Double,
        visible: Boolean,
        containerStableId: String? = "composeRoot:1/node:checkout",
    ): AndroidComposeSemanticNodeSnapshot =
        semanticNode(
            stableId = stableId,
            text = null,
            testTag = testTag,
            top = top,
            visible = visible,
            containerStableId = containerStableId,
        )

    private fun semanticNode(
        stableId: String,
        text: String?,
        testTag: String?,
        top: Double,
        visible: Boolean,
        containerStableId: String?,
    ): AndroidComposeSemanticNodeSnapshot {
        val targetBounds =
            ScreenBounds(
                left = 20.0,
                top = top,
                right = 500.0,
                bottom = top + 48.0,
            )
        val viewport = viewportBounds()
        return AndroidComposeSemanticNodeSnapshot(
            stableId = stableId,
            composeRootId = "composeRoot:1",
            screenNode =
                ScreenNode(
                    stableId = stableId,
                    ancestorStableIds = listOfNotNull(containerStableId),
                    testTag = testTag,
                    text = text,
                    bounds = targetBounds,
                    interactionGeometry =
                        ScreenInteractionGeometry(
                            targetBounds = targetBounds,
                            scrollViewport = viewport,
                            interactionViewport = viewport,
                            viewportChain =
                                listOf(
                                    ScreenInteractionViewport(
                                        ownerId = "composeRoot:1/root",
                                        kind = ScreenInteractionViewportKind.ROOT,
                                        bounds = viewport,
                                        axes = verticalAxes(),
                                    ),
                                ) +
                                    containerStableId
                                        ?.let { ownerId ->
                                            ScreenInteractionViewport(
                                                ownerId = ownerId,
                                                kind = ScreenInteractionViewportKind.SCROLL_OWNER,
                                                bounds = viewport,
                                                axes = verticalAxes(),
                                            )
                                        }.let(::listOfNotNull),
                        ),
                    visible = visible,
                    enabled = true,
                ),
            verticalScroll = null,
            effectiveViewportBounds = null,
        )
    }

    private fun viewportBounds(): ScreenBounds =
        ScreenBounds(
            left = 0.0,
            top = 0.0,
            right = 540.0,
            bottom = 1_000.0,
        )

    private fun verticalAxes(): ScrollTargetAxes = ScrollTargetAxes(horizontal = false, vertical = true)

    private class FakeSemanticScrollRuntime(
        observations: List<AndroidComposeSemanticObservation>,
        private val dispatch: AndroidComposeSemanticScrollDispatch =
            AndroidComposeSemanticScrollDispatch.Applied,
        private val timeoutObservationCalls: Set<Int> = emptySet(),
        private val cancelledObservationCalls: Set<Int> = emptySet(),
    ) : AndroidComposeSemanticScrollRuntime {
        private val observations = observations.toList()
        private var observationIndex = 0
        private var observationCalls = 0
        val commands = mutableListOf<AndroidComposeSemanticScrollCommand>()

        override fun observe(deadline: MonotonicExecutionDeadline): AndroidComposeSemanticObservation {
            observationCalls += 1
            if (observationCalls in cancelledObservationCalls) {
                throw InterruptedException("fake semantic traversal cancellation")
            }
            if (observationCalls in timeoutObservationCalls) {
                throw deadline.timeoutFailure("observing fake Compose semantics")
            }
            deadline.ensureRemaining("observing fake Compose semantics")
            val observation = observations[observationIndex.coerceAtMost(observations.lastIndex)]
            observationIndex += 1
            return observation
        }

        override fun applyScroll(
            deadline: MonotonicExecutionDeadline,
            command: AndroidComposeSemanticScrollCommand,
        ): AndroidComposeSemanticScrollDispatch {
            deadline.ensureRemaining("applying fake Compose semantic scroll")
            commands += command
            return dispatch
        }
    }
}
