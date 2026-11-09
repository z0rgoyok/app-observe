package dev.appobserve.bridge.android

import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AndroidComposeScreenModelProviderTest {
    @Test
    fun `ui readiness requires resumed activity and laid out compose root`() {
        assertTrue(
            isAndroidComposeUiReady(
                activityPresent = true,
                activityState = "resumed",
                activityDecorReady = true,
                readyWindowRootCount = 1,
                readyComposeRootCount = 1,
            ),
        )
    }

    @Test
    fun `ui readiness rejects absent paused and unlaid out application states`() {
        assertFalse(isAndroidComposeUiReady(false, "resumed", true, 1, 1))
        assertFalse(isAndroidComposeUiReady(true, "paused", true, 1, 1))
        assertFalse(isAndroidComposeUiReady(true, "resumed", false, 1, 1))
        assertFalse(isAndroidComposeUiReady(true, "resumed", true, 0, 1))
        assertFalse(isAndroidComposeUiReady(true, "resumed", true, 1, 0))
    }

    @Test
    fun `late stop from previous activity keeps latest resumed activity current`() {
        val tracker = LatestResumedActivityTracker<String>()

        tracker.update("A", ActivityLifecycleState.RESUMED)
        tracker.update("B", ActivityLifecycleState.RESUMED)
        tracker.update("A", ActivityLifecycleState.STOPPED)

        assertEquals(
            TrackedActivity(activity = "B", state = ActivityLifecycleState.RESUMED),
            tracker.current(),
        )
    }

    @Test
    fun `roots keep current activity decor and only its attributable overlays`() {
        val tracker = LatestResumedActivityTracker<String>()
        tracker.update("A", ActivityLifecycleState.RESUMED)
        tracker.update("B", ActivityLifecycleState.RESUMED)
        tracker.update("A", ActivityLifecycleState.STOPPED)

        val roots =
            selectRootsForTrackedResumedActivity(
                trackedActivity = tracker.current(),
                activityDecorRoot = "B.decor",
                candidateRoots = listOf("A.decor", "A.dialog", "B.dialog", "application.toast"),
                isReliablyOwnedBy = { root, activity -> root.startsWith("$activity.") },
            )

        assertEquals(listOf("B.decor", "B.dialog"), roots)
    }

    @Test
    fun `roots are absent when tracked activity is no longer resumed`() {
        val tracked = TrackedActivity(activity = "B", state = ActivityLifecycleState.PAUSED)

        val roots =
            selectRootsForTrackedResumedActivity(
                trackedActivity = tracked,
                activityDecorRoot = "B.decor",
                candidateRoots = listOf("B.dialog"),
                isReliablyOwnedBy = { root, activity -> root.startsWith("$activity.") },
            )

        assertEquals(emptyList(), roots)
    }

    @Test
    fun `physical mutation does not start once deadline is exhausted`() {
        var nowNanos = 0L
        val deadline = MonotonicExecutionDeadline.start(timeoutMs = 100) { nowNanos }
        nowNanos = TimeUnit.MILLISECONDS.toNanos(100)
        var invoked = false

        val error =
            assertFailsWith<ScreenBridgeFailure> {
                invokeMutationBeforeDeadline(deadline, "test mutation") {
                    invoked = true
                }
            }

        assertEquals("OPERATION_TIMEOUT", error.category)
        assertFalse(invoked)
    }

    @Test
    fun `destroying latest resumed activity reveals remaining lifecycle state`() {
        val tracker = LatestResumedActivityTracker<String>()
        tracker.update("A", ActivityLifecycleState.STOPPED)
        tracker.update("B", ActivityLifecycleState.RESUMED)

        tracker.destroy("B")

        assertEquals(
            TrackedActivity(activity = "A", state = ActivityLifecycleState.STOPPED),
            tracker.current(),
        )
    }

    @Test
    fun `expired main thread guard cannot start queued callback`() {
        // Отменённая UI-операция не должна ожить в очереди main thread и выполнить действие после ответа timeout.
        val guard = MainThreadDeadlineGuard(deadlineNanos = 100)

        assertTrue(guard.cancel())
        assertGuardRemainsStopped(guard, firstAttemptNanos = 50)
    }

    @Test
    fun `main thread guard rejects callback that reaches queue at deadline`() {
        // Достижение deadline закрывает guard навсегда, чтобы позднее чтение более раннего времени не запустило действие.
        val guard = MainThreadDeadlineGuard(deadlineNanos = 100)

        assertGuardRemainsStopped(guard, firstAttemptNanos = 100)
    }

    private fun assertGuardRemainsStopped(
        guard: MainThreadDeadlineGuard,
        firstAttemptNanos: Long,
    ) {
        assertFalse(guard.tryStart(nowNanos = firstAttemptNanos))
        assertFalse(guard.tryStart(nowNanos = 99))
    }

    @Test
    fun `compose semantics data change changes idle stability signature`() {
        val before = listOf(ScreenNode(stableId = "price", text = "100 ₽"))
        val after = listOf(ScreenNode(stableId = "price", text = "120 ₽"))

        assertFalse(
            composeSemanticsSnapshotSignature(before) == composeSemanticsSnapshotSignature(after),
        )
        assertEquals(
            composeSemanticsSnapshotSignature(before),
            composeSemanticsSnapshotSignature(before.map { it.copy() }),
        )
    }

    @Test
    fun `compose root identities belong to views rather than screen order`() {
        val roots = ComposeRootIdentityRegistry<Any>()
        val first = Any()
        val second = Any()

        val firstIdentity = roots.identityFor(first)
        val secondIdentity = roots.identityFor(second)

        assertEquals("composeRoot:1", firstIdentity)
        assertEquals("composeRoot:2", secondIdentity)
        assertEquals(listOf(secondIdentity, firstIdentity), listOf(second, first).map(roots::identityFor))

        val replacement = Any()
        assertEquals("composeRoot:3", roots.identityFor(replacement))
    }

    @Test
    fun `actionable match resolves to itself`() {
        val button = Node(id = "button", parentId = null, actionable = true)

        val candidates = resolve(matches = listOf(button), nodes = listOf(button))

        assertEquals(
            listOf(ActionableAncestorCandidate(target = button, distance = 0)),
            candidates,
        )
    }

    @Test
    fun `text match resolves to nearest actionable ancestor`() {
        val dialog = Node(id = "dialog", parentId = null, actionable = true)
        val button = Node(id = "button", parentId = "dialog", actionable = true)
        val text = Node(id = "text", parentId = "button", actionable = false)

        val candidates =
            resolve(
                matches = listOf(text),
                nodes = listOf(dialog, button, text),
            )

        assertEquals(
            listOf(ActionableAncestorCandidate(target = button, distance = 1)),
            candidates,
        )
    }

    @Test
    fun `unrelated actionable node is not selected`() {
        val unrelatedButton = Node(id = "unrelated", parentId = null, actionable = true)
        val container = Node(id = "container", parentId = null, actionable = false)
        val text = Node(id = "text", parentId = "container", actionable = false)

        val candidates =
            resolve(
                matches = listOf(text),
                nodes = listOf(unrelatedButton, container, text),
            )

        assertEquals(emptyList(), candidates)
    }

    @Test
    fun `provider accepts oversized target at maximum achievable visibility`() {
        val viewport = ScreenBounds(left = 0.0, top = 100.0, right = 400.0, bottom = 700.0)
        val oversizedTarget = ScreenBounds(left = 20.0, top = 50.0, right = 380.0, bottom = 750.0)

        assertTrue(
            isComposeScrollTargetInteractionSafelyVisible(
                geometry =
                    ScreenInteractionGeometry(
                        targetBounds = oversizedTarget,
                        scrollViewport = viewport,
                        interactionViewport = viewport,
                    ),
                axes = ScrollTargetAxes(horizontal = false, vertical = true),
            ),
        )
    }

    private fun resolve(
        matches: List<Node>,
        nodes: List<Node>,
    ): List<ActionableAncestorCandidate<Node>> {
        val nodesById = nodes.associateBy(Node::id)
        return nearestActionableAncestorCandidates(
            matches = matches,
            parentOf = { node -> node.parentId?.let(nodesById::get) },
            isActionable = Node::actionable,
        )
    }

    private data class Node(
        val id: String,
        val parentId: String?,
        val actionable: Boolean,
    )
}
