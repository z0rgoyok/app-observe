package dev.appobserve.bridge.android

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsConfiguration
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsOwner
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.toSize
import java.util.Locale
import java.util.WeakHashMap
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

@Suppress("unused")
class AndroidComposeScreenModelProvider(
    application: Application,
) : ScreenModelProvider {
    private val scrollTargetVisibilityStrategy: ScrollTargetVisibilityStrategy =
        InteractionSafeScrollTargetVisibilityStrategy

    override val capabilities: Set<ScreenModelCapability> =
        setOf(
            ScreenModelCapability.AWAIT_IDLE,
            ScreenModelCapability.OBSERVE_SELECTORS,
            ScreenModelCapability.SCREEN_MODEL_SNAPSHOT,
            ScreenModelCapability.TAP_SELECTOR,
            ScreenModelCapability.SCROLL_TO_SELECTOR,
            ScreenModelCapability.SCROLL_TO_SELECTOR_GESTURE_CAP,
            ScreenModelCapability.SEMANTIC_SCROLL_CONDITION,
            ScreenModelCapability.SET_TEXT_SELECTOR,
            ScreenModelCapability.ACTION_PROOF_SNAPSHOT,
            ScreenModelCapability.SHUTDOWN,
        )

    private val mainThread = AndroidMainThreadExecutor()
    private val activityTracker = LatestResumedActivityTracker<Activity>()

    /**
     * Semantics ids are unique only inside one Compose owner. Selector actions need an opaque
     * identity that survives observe -> action for the same live view and cannot collide with
     * a second Compose root in a dialog or overlay.
     *
     * Access is confined to the main thread by the callers that construct screen models.
     */
    private val composeRootIds = ComposeRootIdentityRegistry<View>()
    private val semanticScrollEngine by lazy {
        AndroidComposeSemanticScrollEngine(
            runtime =
                object : AndroidComposeSemanticScrollRuntime {
                    override fun observe(deadline: MonotonicExecutionDeadline): AndroidComposeSemanticObservation = currentSemanticObservation(deadline)

                    override fun applyScroll(
                        deadline: MonotonicExecutionDeadline,
                        command: AndroidComposeSemanticScrollCommand,
                    ): AndroidComposeSemanticScrollDispatch =
                        applySemanticScroll(
                            deadline = deadline,
                            command = command,
                        )
                },
        )
    }

    init {
        application.registerActivityLifecycleCallbacks(
            object : Application.ActivityLifecycleCallbacks {
                override fun onActivityCreated(
                    activity: Activity,
                    savedInstanceState: Bundle?,
                ) {
                    activityTracker.update(activity, ActivityLifecycleState.CREATED)
                }

                override fun onActivityStarted(activity: Activity) {
                    activityTracker.update(activity, ActivityLifecycleState.STARTED)
                }

                override fun onActivityResumed(activity: Activity) {
                    activityTracker.update(activity, ActivityLifecycleState.RESUMED)
                }

                override fun onActivityPaused(activity: Activity) {
                    activityTracker.update(activity, ActivityLifecycleState.PAUSED)
                }

                override fun onActivityStopped(activity: Activity) {
                    activityTracker.update(activity, ActivityLifecycleState.STOPPED)
                }

                override fun onActivitySaveInstanceState(
                    activity: Activity,
                    outState: Bundle,
                ) = Unit

                override fun onActivityDestroyed(activity: Activity) {
                    activityTracker.destroy(activity)
                }
            },
        )
    }

    override fun awaitIdle(timeoutMs: Long) {
        val deadline = MonotonicExecutionDeadline.start(timeoutMs)
        var stableSignature: String? = null
        var stableSinceNanos = 0L
        var lastSnapshot = AndroidComposeUiReadinessSnapshot.absent(activityTracker.current().state.wireValue)
        while (true) {
            val remainingNanos =
                runCatching {
                    deadline.remainingNanos("awaiting stable Compose semantics")
                }.getOrElse {
                    throw ScreenBridgeFailure(
                        category = "APP_NOT_IDLE",
                        message = "Android Compose UI was not ready within ${timeoutMs}ms: ${lastSnapshot.describe()}",
                    )
                }
            lastSnapshot =
                runOnMain(deadline = deadline) {
                    currentUiReadinessSnapshot()
                }
            val nowNanos = System.nanoTime()
            if (lastSnapshot.ready) {
                if (stableSignature != lastSnapshot.signature) {
                    stableSignature = lastSnapshot.signature
                    stableSinceNanos = nowNanos
                } else if (
                    nowNanos - stableSinceNanos >= TimeUnit.MILLISECONDS.toNanos(UI_IDLE_STABLE_WINDOW_MS)
                ) {
                    return
                }
            } else {
                stableSignature = null
                stableSinceNanos = 0L
            }
            val sleepMillis =
                min(
                    UI_IDLE_POLL_INTERVAL_MS,
                    TimeUnit.NANOSECONDS.toMillis(remainingNanos).coerceAtLeast(0),
                )
            if (sleepMillis > 0) {
                runCatching {
                    deadline.sleepAtMost(sleepMillis, "polling Compose readiness")
                }.getOrElse {
                    throw ScreenBridgeFailure(
                        category = "APP_NOT_IDLE",
                        message = "Android Compose UI was not ready within ${timeoutMs}ms: ${lastSnapshot.describe()}",
                    )
                }
            }
        }
    }

    private fun currentUiReadinessSnapshot(): AndroidComposeUiReadinessSnapshot {
        val trackedActivity = activityTracker.current()
        val activity = trackedActivity.activity
        val activityState = trackedActivity.state.wireValue
        val activityDecorRoot = activity?.window?.decorView?.rootView
        val roots = currentWindowRootViews(trackedActivity)
        val readyRoots = roots.filter { root -> root.isUiReadyRoot() }
        val composeRoots =
            readyRoots
                .flatMap { root -> root.findComposeViews() }
                .filter { root -> root.isUiReadyRoot() }
        val composeSemantics =
            composeRoots.map { root ->
                root.toComposeRootNode(composeRootId = composeRootIdFor(root))
            }
        val ready =
            isAndroidComposeUiReady(
                activityPresent = activity != null,
                activityState = activityState,
                activityDecorReady = activityDecorRoot?.isUiReadyRoot() == true,
                readyWindowRootCount = readyRoots.size,
                readyComposeRootCount = composeRoots.size,
            )
        return AndroidComposeUiReadinessSnapshot(
            ready = ready,
            activityState = activityState,
            windowRootCount = roots.size,
            readyWindowRootCount = readyRoots.size,
            readyComposeRootCount = composeRoots.size,
            signature =
                buildString {
                    append(activity?.let(System::identityHashCode) ?: 0)
                    readyRoots.forEach { root ->
                        append(':')
                        append(System.identityHashCode(root))
                        append('@')
                        append(root.width)
                        append('x')
                        append(root.height)
                    }
                    composeRoots.forEach { root ->
                        append(':')
                        append(System.identityHashCode(root))
                        append('@')
                        append(root.width)
                        append('x')
                        append(root.height)
                    }
                    append(":semantics@")
                    append(composeSemanticsSnapshotSignature(composeSemantics))
                },
        )
    }

    private fun View.isUiReadyRoot(): Boolean = isAttachedToWindow && isLaidOut && isShown && width > 0 && height > 0

    override fun currentScreenModel(timeoutMs: Long): ScreenModel {
        val deadline = MonotonicExecutionDeadline.start(timeoutMs)
        return runOnMain(deadline = deadline) {
            val trackedActivity = activityTracker.current()
            val activity = trackedActivity.activity
            val activityState = trackedActivity.state.wireValue
            val windowRootViews = currentWindowRootViews(trackedActivity)
            val composeNodes =
                windowRootViews
                    .flatMap { root -> root.findComposeViews() }
                    .map { view -> view.toComposeRootNode(composeRootId = composeRootIdFor(view)) }

            ScreenModel(
                screenId = activity?.javaClass?.name ?: "application",
                source = "android-compose-semantics",
                root =
                    ScreenNode(
                        stableId = "application",
                        role = "application",
                        visible = true,
                        enabled = true,
                        source = "qa-contour",
                        state =
                            mapOf(
                                "activityState" to activityState,
                                "packageName" to (activity?.packageName ?: "unknown"),
                                "windowRootCount" to windowRootViews.size.toString(),
                                "composeRootCount" to composeNodes.size.toString(),
                            ),
                        children =
                            listOf(
                                ScreenNode(
                                    stableId = activity?.javaClass?.name ?: "activity.absent",
                                    role = "activity",
                                    visible = activity != null,
                                    enabled = activity != null,
                                    source = "qa-contour",
                                ),
                            ) + composeNodes,
                    ),
            )
        }
    }

    override fun querySelectors(
        query: ScreenObservationQuery,
        timeoutMs: Long,
    ): ScreenObservationResult {
        val unsupported =
            query.entries.firstOrNull { entry ->
                entry.kind == ScreenObservationKind.RESOURCE_ID
            }
        if (unsupported != null) {
            throw ScreenBridgeFailure(
                category = "SELECTOR_UNSUPPORTED",
                message = "Android Compose provider cannot match ${unsupported.kind.wireValue}",
            )
        }
        val deadline = MonotonicExecutionDeadline.start(timeoutMs)
        return runOnMain(deadline = deadline) {
            val trackedActivity = activityTracker.current()
            val matched = query.entries.associate { entry -> entry.id to mutableListOf<ScreenNode>() }
            currentSemanticsNodeRefs().forEach { ref ->
                deadline.ensureRemaining("matching Compose selector query")
                val matchView = ref.semanticsNode.toObservationMatchNode()
                val matchingEntries = query.entries.filter { entry -> entry.matches(matchView) }
                if (matchingEntries.isNotEmpty()) {
                    val projection = ref.toScreenNode()
                    matchingEntries.forEach { entry -> matched.getValue(entry.id).add(projection) }
                }
            }
            ScreenObservationResult(
                screenId = trackedActivity.activity?.javaClass?.name ?: "application",
                source = "android-compose-semantics-query",
                projections =
                    query.entries.map { entry ->
                        ScreenObservationProjection(
                            queryId = entry.id,
                            nodes = matched.getValue(entry.id),
                        )
                    },
            )
        }
    }

    override fun tap(
        selector: ScreenSelector,
        timeoutMs: Long,
    ): ScreenActionResult {
        val deadline = MonotonicExecutionDeadline.start(timeoutMs)
        return runOnMain(deadline = deadline) {
            val allSemanticsNodes = currentSemanticsNodeRefs()
            val matchedSemanticsNodes = allSemanticsNodes.filter { node -> selector.matches(node.toScreenNode()) }
            val matchedNodes = matchedSemanticsNodes.map(ComposeSemanticsNodeRef::toScreenNode)
            val model = actionProofModel(matchedNodes = matchedNodes)
            val uniqueMatch = matchedSemanticsNodes.singleOrNull()
            if (uniqueMatch == null) {
                return@runOnMain ScreenActionResult(
                    status = "failed",
                    stopReason = if (matchedNodes.isEmpty()) "TARGET_ABSENT" else "MULTIPLE_MATCHES",
                    attempts = 1,
                    model = model,
                    matchedNodes = matchedNodes,
                )
            }
            val targetNode =
                nearestActionableAncestorCandidates(
                    matches = listOf(uniqueMatch),
                    parentOf = { node ->
                        node.semanticsNode.parent?.let { parent -> node.withSemanticsNode(parent) }
                    },
                    isActionable = { node ->
                        node.semanticsNode.config
                            .getOrNull(SemanticsActions.OnClick)
                            ?.action != null
                    },
                ).distinctBy { candidate -> candidate.target.stableId }
                    .sortedWith(
                        compareBy<ActionableAncestorCandidate<ComposeSemanticsNodeRef>> { candidate ->
                            !candidate.target.toScreenNode().isVisibleAndEnabled()
                        }.thenBy { candidate -> candidate.distance }
                            .thenBy { candidate ->
                                candidate.target.semanticsNode.size.width * candidate.target.semanticsNode.size.height
                            }.thenBy { candidate -> candidate.target.stableId },
                    ).firstOrNull()
                    ?.target
            if (targetNode == null) {
                return@runOnMain ScreenActionResult(
                    status = "failed",
                    stopReason = if (matchedNodes.isEmpty()) "TARGET_ABSENT" else "ACTION_UNAVAILABLE",
                    attempts = 1,
                    model = model,
                    matchedNodes = matchedNodes,
                )
            }
            val action =
                targetNode.semanticsNode.config
                    .getOrNull(SemanticsActions.OnClick)
                    ?.action
            val applied =
                action?.let { mutation ->
                    invokeMutationBeforeDeadline(
                        deadline = deadline,
                        phase = "invoking Compose tap action",
                        mutation = mutation,
                    )
                } == true
            ScreenActionResult(
                status = if (applied) "success" else "failed",
                stopReason = if (applied) "APPLIED" else "ACTION_UNAVAILABLE",
                attempts = 1,
                model = model,
                matchedNodes = matchedNodes,
            )
        }
    }

    override fun scrollTo(
        selector: ScreenSelector,
        terminalVisibility: ScreenScrollTerminalVisibility,
        gestureCap: Int,
        timeoutMs: Long,
    ): ScreenActionResult =
        semanticScroll(
            condition =
                ScreenScrollCondition.Selector(
                    selector = selector,
                ),
            terminalVisibility = terminalVisibility,
            traversal =
                ScreenTraversalPolicy(
                    containerSelector = null,
                    gestureCap = gestureCap,
                    attemptTimeoutMs =
                        minOf(
                            timeoutMs,
                            AndroidComposeSemanticScrollRuntimePolicy.attemptTimeoutMs,
                        ),
                ),
            timeoutMs = timeoutMs,
        )

    override fun semanticScroll(
        condition: ScreenScrollCondition,
        terminalVisibility: ScreenScrollTerminalVisibility,
        traversal: ScreenTraversalPolicy,
        timeoutMs: Long,
    ): ScreenActionResult =
        semanticScrollEngine.execute(
            condition = condition,
            terminalVisibility = terminalVisibility,
            traversal = traversal,
            timeoutMs = timeoutMs,
        )

    override fun setText(
        selector: ScreenSelector,
        text: String,
        timeoutMs: Long,
    ): ScreenActionResult {
        val deadline = MonotonicExecutionDeadline.start(timeoutMs)
        return runOnMain(deadline = deadline) {
            val allSemanticsNodes = currentSemanticsNodeRefs()
            val matchedSemanticsNodes = allSemanticsNodes.filter { node -> selector.matches(node.toScreenNode()) }
            val matchedNodes = matchedSemanticsNodes.map(ComposeSemanticsNodeRef::toScreenNode)
            val model = actionProofModel(matchedNodes = matchedNodes)
            val uniqueMatch = matchedSemanticsNodes.singleOrNull()
            if (uniqueMatch == null) {
                return@runOnMain ScreenActionResult(
                    status = "failed",
                    stopReason = if (matchedNodes.isEmpty()) "TARGET_ABSENT" else "MULTIPLE_MATCHES",
                    attempts = 1,
                    model = model,
                    matchedNodes = matchedNodes,
                )
            }
            val targetNode =
                allSemanticsNodes
                    .filter { node -> node.semanticsNode.config.getOrNull(SemanticsActions.SetText) != null }
                    .filter { node -> node.isSameNodeOrRelatedTo(uniqueMatch) }
                    .sortedWith(
                        compareBy<ComposeSemanticsNodeRef> { node ->
                            !node.toScreenNode().isVisibleAndEnabled()
                        }.thenBy { node -> node.semanticsNode.size.width * node.semanticsNode.size.height },
                    ).firstOrNull()
            if (targetNode == null) {
                return@runOnMain ScreenActionResult(
                    status = "failed",
                    stopReason = if (matchedNodes.isEmpty()) "TARGET_ABSENT" else "ACTION_UNAVAILABLE",
                    attempts = 1,
                    model = model,
                    matchedNodes = matchedNodes,
                )
            }
            val action =
                targetNode.semanticsNode.config
                    .getOrNull(SemanticsActions.SetText)
                    ?.action
            val applied =
                action?.let { mutation ->
                    invokeMutationBeforeDeadline(
                        deadline = deadline,
                        phase = "invoking Compose set-text action",
                    ) {
                        mutation.invoke(AnnotatedString(text))
                    }
                } == true
            ScreenActionResult(
                status = if (applied) "success" else "failed",
                stopReason = if (applied) "APPLIED" else "ACTION_UNAVAILABLE",
                attempts = 1,
                model = model,
                matchedNodes = matchedNodes,
            )
        }
    }

    private fun actionProofModel(
        matchedNodes: List<ScreenNode>,
        contextNodes: List<ScreenNode> = emptyList(),
    ): ScreenModel {
        val trackedActivity = activityTracker.current()
        val activity = trackedActivity.activity
        return androidComposeActionProofModel(
            proofContext =
                AndroidComposeActionProofContext(
                    screenId = activity?.javaClass?.name ?: "application",
                    activityInstanceId = activity?.let(System::identityHashCode) ?: 0,
                    activityState = trackedActivity.state.wireValue,
                    packageName = activity?.packageName ?: "unknown",
                ),
            matchedNodes = matchedNodes,
            contextNodes = contextNodes,
        )
    }

    private fun currentSemanticObservation(deadline: MonotonicExecutionDeadline): AndroidComposeSemanticObservation =
        runOnMain(deadline = deadline) {
            val trackedActivity = activityTracker.current()
            val activity = trackedActivity.activity
            val refs = currentSemanticsNodeRefs()
            AndroidComposeSemanticObservation(
                proofContext =
                    AndroidComposeActionProofContext(
                        screenId = activity?.javaClass?.name ?: "application",
                        activityInstanceId = activity?.let(System::identityHashCode) ?: 0,
                        activityState = trackedActivity.state.wireValue,
                        packageName = activity?.packageName ?: "unknown",
                    ),
                nodes =
                    refs.map { ref ->
                        val verticalRange =
                            ref.semanticsNode.config
                                .getOrNull(SemanticsProperties.VerticalScrollAxisRange)
                        AndroidComposeSemanticNodeSnapshot(
                            stableId = ref.stableId,
                            composeRootId = ref.composeRootId,
                            screenNode = ref.toScreenNode(),
                            verticalScroll =
                                verticalRange?.let { range ->
                                    val snapshot =
                                        AndroidComposeVerticalScrollRange(
                                            value = range.value(),
                                            maxValue = range.maxValue(),
                                            reverseScrolling = range.reverseScrolling,
                                        )
                                    AndroidComposeVerticalScrollSnapshot(
                                        value = snapshot.value,
                                        maxValue = snapshot.maxValue,
                                        canMoveTargetUp = snapshot.canMoveTarget(ScreenScrollDirection.UP),
                                        canMoveTargetDown = snapshot.canMoveTarget(ScreenScrollDirection.DOWN),
                                        distanceToTargetUpBoundary =
                                            snapshot.distanceToTargetBoundary(
                                                ScreenScrollDirection.UP,
                                            ),
                                        distanceToTargetDownBoundary =
                                            snapshot.distanceToTargetBoundary(
                                                ScreenScrollDirection.DOWN,
                                            ),
                                        actionAvailable =
                                            ref.semanticsNode.config
                                                .getOrNull(SemanticsActions.ScrollBy)
                                                ?.action != null,
                                    )
                                },
                            effectiveViewportBounds =
                                if (verticalRange != null) {
                                    ref.semanticsNode.effectiveViewportInRoot(ref.viewportBounds)
                                } else {
                                    null
                                },
                        )
                    },
            )
        }

    private fun applySemanticScroll(
        deadline: MonotonicExecutionDeadline,
        command: AndroidComposeSemanticScrollCommand,
    ): AndroidComposeSemanticScrollDispatch {
        return runCatching {
            runOnMain(deadline = deadline) {
                val matches =
                    currentSemanticsNodeRefs().filter { ref ->
                        ref.composeRootId == command.composeRootId && ref.stableId == command.containerStableId
                    }
                val container =
                    matches.singleOrNull()
                        ?: return@runOnMain AndroidComposeSemanticScrollDispatch.ContainerLost
                val action =
                    container.semanticsNode.config
                        .getOrNull(SemanticsActions.ScrollBy)
                        ?.action
                        ?: return@runOnMain AndroidComposeSemanticScrollDispatch.ActionUnavailable
                val horizontalRange =
                    container.semanticsNode.config
                        .getOrNull(SemanticsProperties.HorizontalScrollAxisRange)
                val verticalRange =
                    container.semanticsNode.config
                        .getOrNull(SemanticsProperties.VerticalScrollAxisRange)
                        ?: return@runOnMain AndroidComposeSemanticScrollDispatch.ActionUnavailable
                val currentRange =
                    AndroidComposeVerticalScrollRange(
                        value = verticalRange.value(),
                        maxValue = verticalRange.maxValue(),
                        reverseScrolling = verticalRange.reverseScrolling,
                    )
                if (!currentRange.canMoveTarget(command.direction)) {
                    return@runOnMain AndroidComposeSemanticScrollDispatch.ActionUnavailable
                }
                val dx =
                    (
                        if (horizontalRange?.reverseScrolling == true) {
                            -command.targetDelta.x
                        } else {
                            command.targetDelta.x
                        }
                    ).toFloat()
                val dy =
                    (
                        if (currentRange.reverseScrolling) {
                            -command.targetDelta.y
                        } else {
                            command.targetDelta.y
                        }
                    ).toFloat()
                if (
                    abs(dx) < AndroidComposeSemanticScrollRuntimePolicy.minimumDelta &&
                    abs(dy) < AndroidComposeSemanticScrollRuntimePolicy.minimumDelta
                ) {
                    return@runOnMain AndroidComposeSemanticScrollDispatch.ActionUnavailable
                }
                val applied =
                    invokeMutationBeforeDeadline(
                        deadline = deadline,
                        phase = "invoking Compose semantic scroll action",
                    ) {
                        action.invoke(dx, dy)
                    }
                if (applied) {
                    AndroidComposeSemanticScrollDispatch.Applied
                } else {
                    AndroidComposeSemanticScrollDispatch.ActionUnavailable
                }
            }
        }.getOrElse { error ->
            if (error is ScreenBridgeFailure && error.category == "OPERATION_TIMEOUT") {
                AndroidComposeSemanticScrollDispatch.DeadlineExpired
            } else {
                throw error
            }
        }
    }

    private fun View.findComposeViews(): List<View> {
        val result = mutableListOf<View>()

        fun collect(view: View) {
            if (view.javaClass.name == ANDROID_COMPOSE_VIEW_CLASS_NAME) {
                result += view
            }
            if (view is ViewGroup) {
                for (index in 0 until view.childCount) {
                    collect(view.getChildAt(index))
                }
            }
        }

        collect(this)
        return result
    }

    private fun View.toComposeRootNode(composeRootId: String): ScreenNode {
        val semanticsOwner = readSemanticsOwner()
        val viewportBounds =
            ScreenBounds(
                left = 0.0,
                top = 0.0,
                right = width.toDouble(),
                bottom = height.toDouble(),
            )
        val nodes =
            semanticsOwner.getAllSemanticsNodes(
                mergingEnabled = false,
                skipDeactivatedNodes = true,
            )
        return ScreenNode(
            stableId = composeRootId,
            role = "composeRoot",
            visible = isShown,
            enabled = isEnabled,
            bounds = viewportBounds,
            source = "compose-semantics",
            state =
                mapOf(
                    "viewClass" to javaClass.name,
                    "viewportWidth" to width.toString(),
                    "viewportHeight" to height.toString(),
                    "semanticsNodeCount" to nodes.size.toString(),
                ),
            children = nodes.map { node -> node.toScreenNode(viewportBounds = viewportBounds, composeRootId = composeRootId) },
        )
    }

    private fun currentSemanticsNodeRefs(): List<ComposeSemanticsNodeRef> =
        currentWindowRootViews(activityTracker.current())
            .flatMap { root -> root.findComposeViews() }
            .flatMap { view ->
                val composeRootId = composeRootIdFor(view)
                val viewportBounds =
                    ScreenBounds(
                        left = 0.0,
                        top = 0.0,
                        right = view.width.toDouble(),
                        bottom = view.height.toDouble(),
                    )
                view
                    .readSemanticsOwner()
                    .getAllSemanticsNodes(
                        mergingEnabled = false,
                        skipDeactivatedNodes = true,
                    ).map { node ->
                        ComposeSemanticsNodeRef(
                            composeRootId = composeRootId,
                            semanticsNode = node,
                            viewportBounds = viewportBounds,
                        )
                    }
            }

    private fun currentWindowRootViews(trackedActivity: TrackedActivity<Activity>): List<View> {
        val activity = trackedActivity.activity ?: return emptyList()
        val activityDecorRoot = activity.window.decorView.rootView
        if (!activityDecorRoot.isAttachedToWindow) return emptyList()
        val candidateRoots = windowManagerGlobalViews().map(View::getRootView)
        return selectRootsForTrackedResumedActivity(
            trackedActivity = trackedActivity,
            activityDecorRoot = activityDecorRoot,
            candidateRoots = candidateRoots,
            isReliablyOwnedBy = { candidate, owner ->
                candidate.isReliablyOwnedBy(owner, activityDecorRoot)
            },
        ).distinctBy(System::identityHashCode)
            .filter { view -> view.isAttachedToWindow }
    }

    private fun windowManagerGlobalViews(): List<View> =
        runCatching {
            val globalClass = Class.forName(WINDOW_MANAGER_GLOBAL_CLASS_NAME)
            val instance = globalClass.getMethod(WINDOW_MANAGER_GLOBAL_GET_INSTANCE_METHOD).invoke(null)
            val viewsField =
                globalClass.getDeclaredField(WINDOW_MANAGER_GLOBAL_VIEWS_FIELD).apply {
                    isAccessible = true
                }
            @Suppress("UNCHECKED_CAST")
            (viewsField.get(instance) as? List<View>).orEmpty()
        }.getOrElse {
            emptyList()
        }

    private fun View.readSemanticsOwner(): SemanticsOwner {
        val method =
            javaClass.methods.firstOrNull { method ->
                method.name == "getSemanticsOwner" && method.parameterTypes.isEmpty()
            } ?: throw ScreenBridgeFailure(
                category = "COMPOSE_SEMANTICS_UNAVAILABLE",
                message = "Compose view does not expose semantics owner: ${javaClass.name}",
            )
        return method.invoke(this) as? SemanticsOwner ?: throw ScreenBridgeFailure(
            category = "COMPOSE_SEMANTICS_UNAVAILABLE",
            message = "Compose view returned unexpected semantics owner: ${javaClass.name}",
        )
    }

    private fun SemanticsNode.toScreenNode(
        viewportBounds: ScreenBounds,
        composeRootId: String,
    ): ScreenNode {
        val config = config
        val unclippedBounds = unclippedBoundsInRoot()
        val visibleBounds = visibleBoundsInRoot(viewportBounds)
        val reportedBounds = (visibleBounds ?: unclippedBounds).toScreenBounds()
        val interactionGeometry =
            interactionGeometryInRoot(
                rootViewport = viewportBounds,
                targetBounds = unclippedBounds.toScreenBounds(),
                composeRootId = composeRootId,
            )
        return ScreenNode(
            stableId = "$composeRootId/node:$id",
            ancestorStableIds = ancestorStableIds(composeRootId),
            testTag = config.getOrNull(SemanticsProperties.TestTag),
            accessibilityId = config.getOrNull(SemanticsProperties.TestTag),
            text = config.textOrNull(),
            textSpans = config.textSpansOrEmpty(),
            contentDescription = config.contentDescriptionOrNull(),
            role = config.getOrNull(SemanticsProperties.Role)?.toString(),
            state =
                buildMap {
                    put("semanticsId", id.toString())
                    put("boundsSource", "visibleBoundsInRoot")
                    put("unclippedBounds", unclippedBounds.toStateValue())
                    put("visibleBounds", visibleBounds?.toStateValue().orEmpty())
                    put("offscreen", (visibleBounds == null).toString())
                    put("enabled", (!config.contains(SemanticsProperties.Disabled)).toString())
                    if (config.contains(SemanticsProperties.VerticalScrollAxisRange)) {
                        put("verticalScroll", "true")
                    }
                    if (config.contains(SemanticsProperties.HorizontalScrollAxisRange)) {
                        put("horizontalScroll", "true")
                        put("horizontalScrollMax", config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange)?.maxValue().toString())
                    }
                    if (config.contains(SemanticsActions.ScrollBy)) {
                        put("scrollByAction", "true")
                    }
                    if (config.contains(SemanticsActions.ScrollToIndex)) {
                        put("scrollToIndexAction", "true")
                    }
                },
            bounds = reportedBounds,
            interactionGeometry = interactionGeometry,
            visible = visibleBounds != null,
            scrollable =
                config.contains(SemanticsProperties.VerticalScrollAxisRange) ||
                    config.contains(SemanticsProperties.HorizontalScrollAxisRange) ||
                    config.contains(SemanticsActions.ScrollBy) ||
                    config.contains(SemanticsActions.ScrollToIndex),
            clickable = config.getOrNull(SemanticsActions.OnClick) != null,
            enabled = !config.contains(SemanticsProperties.Disabled),
            source = "compose-semantics",
        )
    }

    private fun SemanticsNode.toObservationMatchNode(): ScreenNode {
        val semantics = config
        return ScreenNode(
            testTag = semantics.getOrNull(SemanticsProperties.TestTag),
            text = semantics.textOrNull(),
            contentDescription = semantics.contentDescriptionOrNull(),
            clickable = semantics.getOrNull(SemanticsActions.OnClick) != null,
        )
    }

    private fun ScreenNode.isVisibleAndEnabled(): Boolean = visible == true && enabled != false

    private fun SemanticsNode.ancestorStableIds(composeRootId: String): List<String> {
        val ancestors = mutableListOf<String>()
        var ancestor = parent
        while (ancestor != null) {
            ancestors += "$composeRootId/node:${ancestor.id}"
            ancestor = ancestor.parent
        }
        return ancestors.asReversed()
    }

    private fun SemanticsNode.viewportInRoot(): Rect = boundsInRoot

    private fun SemanticsNode.unclippedBoundsInRoot(): Rect = Rect(positionInRoot, size.toSize())

    private fun SemanticsNode.visibleBoundsInRoot(viewportBounds: ScreenBounds): Rect? {
        var visibleBounds = unclippedBoundsInRoot().intersectionOrNull(viewportBounds.toRect()) ?: return null
        var node = parent
        while (node != null) {
            if (node.isScrollableViewport()) {
                visibleBounds = visibleBounds.intersectionOrNull(node.boundsInRoot) ?: return null
            }
            node = node.parent
        }
        return visibleBounds
    }

    private fun SemanticsNode.isScrollableViewport(): Boolean {
        val config = config
        return config.contains(SemanticsProperties.VerticalScrollAxisRange) ||
            config.contains(SemanticsProperties.HorizontalScrollAxisRange)
    }

    private fun SemanticsNode.interactionGeometryInRoot(
        rootViewport: ScreenBounds,
        targetBounds: ScreenBounds,
        composeRootId: String,
    ): ScreenInteractionGeometry? {
        if (!rootViewport.hasPositiveSize() || !targetBounds.hasPositiveSize()) return null
        val scrollContainers = scrollableAncestorsOrSelf()
        val targetAxes =
            scrollContainers.firstOrNull()?.scrollAxes() ?: ScrollTargetAxes(
                horizontal = false,
                vertical = false,
            )
        val rootAxes =
            ScrollTargetAxes(
                horizontal = scrollContainers.any { it.scrollAxes().horizontal },
                vertical = scrollContainers.any { it.scrollAxes().vertical },
            )
        val viewportChain =
            buildList {
                add(
                    ScreenInteractionViewport(
                        ownerId = "$composeRootId/root",
                        kind = ScreenInteractionViewportKind.ROOT,
                        bounds = rootViewport,
                        axes = rootAxes,
                    ),
                )
                scrollContainers.asReversed().forEach { container ->
                    val bounds = container.viewportInRoot().toScreenBounds()
                    if (bounds.hasPositiveSize()) {
                        add(
                            ScreenInteractionViewport(
                                ownerId = "$composeRootId/node:${container.id}",
                                kind = ScreenInteractionViewportKind.SCROLL_OWNER,
                                bounds = bounds,
                                axes = container.scrollAxes(),
                            ),
                        )
                    }
                }
            }
        val innermostViewport = viewportChain.lastOrNull()?.bounds ?: rootViewport
        return ScreenInteractionGeometry(
            targetBounds = targetBounds,
            scrollViewport = innermostViewport,
            interactionViewport =
                scrollTargetVisibilityStrategy.interactionViewport(
                    viewport = innermostViewport,
                    target = targetBounds,
                    axes = targetAxes,
                ),
            viewportChain = viewportChain,
        )
    }

    private fun SemanticsNode.scrollableAncestorsOrSelf(): List<SemanticsNode> {
        val result = mutableListOf<SemanticsNode>()
        var node: SemanticsNode? = this
        while (node != null) {
            if (node.isScrollableViewport()) {
                result += node
            }
            node = node.parent
        }
        return result
    }

    private fun SemanticsNode.effectiveViewportInRoot(rootViewport: ScreenBounds): ScreenBounds? {
        var effectiveViewport =
            viewportInRoot()
                .intersectionOrNull(rootViewport.toRect())
                ?: return null
        var ancestor = parent
        while (ancestor != null) {
            if (ancestor.isScrollableViewport()) {
                effectiveViewport = effectiveViewport.intersectionOrNull(ancestor.viewportInRoot())
                    ?: return null
            }
            ancestor = ancestor.parent
        }
        return effectiveViewport
            .toScreenBounds()
            .takeIf { viewport -> viewport.hasPositiveSize() }
    }

    private fun SemanticsNode.scrollAxes(): ScrollTargetAxes = config.interactionScrollAxes()

    private fun ComposeSemanticsNodeRef.isInteractionSafelyVisible(): Boolean {
        val node = toScreenNode()
        if (!node.isVisibleAndEnabled()) return false
        val geometry = node.interactionGeometry ?: return false
        return geometry.targetPlacement()?.satisfied == true
    }

    private fun ComposeSemanticsNodeRef.isSameNodeOrRelatedTo(other: ComposeSemanticsNodeRef): Boolean {
        if (composeRootId != other.composeRootId) return false
        return semanticsNode.isSameNodeOrDescendantOf(other.semanticsNode) ||
            other.semanticsNode.isSameNodeOrDescendantOf(semanticsNode)
    }

    private fun SemanticsNode.isSameNodeOrDescendantOf(ancestor: SemanticsNode): Boolean {
        var node: SemanticsNode? = this
        while (node != null) {
            if (node.id == ancestor.id) {
                return true
            }
            node = node.parent
        }
        return false
    }

    private inner class ComposeSemanticsNodeRef(
        val composeRootId: String,
        val semanticsNode: SemanticsNode,
        val viewportBounds: ScreenBounds,
    ) {
        val stableId: String
            get() = "$composeRootId/node:${semanticsNode.id}"

        fun toScreenNode(): ScreenNode =
            semanticsNode.toScreenNode(
                viewportBounds = viewportBounds,
                composeRootId = composeRootId,
            )

        fun withSemanticsNode(value: SemanticsNode): ComposeSemanticsNodeRef =
            ComposeSemanticsNodeRef(
                composeRootId = composeRootId,
                semanticsNode = value,
                viewportBounds = viewportBounds,
            )
    }

    private fun composeRootIdFor(view: View): String = composeRootIds.identityFor(view)

    private fun SemanticsConfiguration.textOrNull(): String? =
        getOrNull(SemanticsProperties.Text)
            ?.joinToString(separator = TEXT_JOIN_SEPARATOR) { value -> value.text }

    private fun SemanticsConfiguration.textSpansOrEmpty(): List<ScreenTextSpan> {
        val texts = getOrNull(SemanticsProperties.Text).orEmpty()
        var textOffset = 0
        return texts.flatMapIndexed { index, value ->
            if (index > 0) {
                textOffset += TEXT_JOIN_SEPARATOR.length
            }
            val spanOffset = textOffset
            textOffset += value.text.length
            value.spanStyles.mapNotNull { range ->
                val colorHex =
                    range.item.color
                        .takeIf { color -> color.isSpecified }
                        ?.toArgb()
                        ?.toColorHex()
                if (colorHex == null) return@mapNotNull null
                ScreenTextSpan(
                    start = spanOffset + range.start,
                    end = spanOffset + range.end,
                    text = value.text.substring(range.start, range.end),
                    colorHex = colorHex,
                )
            }
        }
    }

    private fun SemanticsConfiguration.contentDescriptionOrNull(): String? = getOrNull(SemanticsProperties.ContentDescription)?.joinToString(separator = " ")

    private fun Int.toColorHex(): String {
        val alpha = this ushr 24 and FULL_ALPHA
        val format = if (alpha == FULL_ALPHA) "#%06X" else "#%08X"
        val value = if (alpha == FULL_ALPHA) this and RGB_MASK else this
        return String.format(Locale.US, format, value)
    }

    private fun Rect.toStateValue(): String = "${left.toInt()},${top.toInt()},${right.toInt()},${bottom.toInt()}"

    private fun Rect.toScreenBounds(): ScreenBounds =
        ScreenBounds(
            left = left.toDouble(),
            top = top.toDouble(),
            right = right.toDouble(),
            bottom = bottom.toDouble(),
        )

    private fun Rect.intersectionOrNull(other: Rect): Rect? {
        val intersectionLeft = max(left, other.left)
        val intersectionTop = max(top, other.top)
        val intersectionRight = min(right, other.right)
        val intersectionBottom = min(bottom, other.bottom)
        if (intersectionRight <= intersectionLeft || intersectionBottom <= intersectionTop) {
            return null
        }
        return Rect(intersectionLeft, intersectionTop, intersectionRight, intersectionBottom)
    }

    private fun ScreenBounds.toRect(): Rect =
        Rect(
            left = left.toFloat(),
            top = top.toFloat(),
            right = right.toFloat(),
            bottom = bottom.toFloat(),
        )

    private fun ScreenBounds.hasPositiveSize(): Boolean = right > left && bottom > top

    private fun <T> runOnMain(
        deadline: MonotonicExecutionDeadline,
        action: () -> T,
    ): T = mainThread.execute(deadline = deadline, action = action)

    private companion object {
        const val TEXT_JOIN_SEPARATOR = " "
        const val FULL_ALPHA = 0xFF
        const val RGB_MASK = 0xFFFFFF
        const val UI_IDLE_STABLE_WINDOW_MS = 250L
        const val UI_IDLE_POLL_INTERVAL_MS = 50L
        const val ANDROID_COMPOSE_VIEW_CLASS_NAME = "androidx.compose.ui.platform.AndroidComposeView"
        const val WINDOW_MANAGER_GLOBAL_CLASS_NAME = "android.view.WindowManagerGlobal"
        const val WINDOW_MANAGER_GLOBAL_GET_INSTANCE_METHOD = "getInstance"
        const val WINDOW_MANAGER_GLOBAL_VIEWS_FIELD = "mViews"
    }
}

internal class ComposeRootIdentityRegistry<Key : Any> {
    private val identities = WeakHashMap<Key, String>()
    private var nextIdentity = 1L

    fun identityFor(root: Key): String =
        identities.getOrPut(root) {
            "composeRoot:${nextIdentity++}"
        }
}

internal fun isComposeScrollTargetInteractionSafelyVisible(
    geometry: ScreenInteractionGeometry,
    axes: ScrollTargetAxes,
    strategy: ScrollTargetVisibilityStrategy = InteractionSafeScrollTargetVisibilityStrategy,
): Boolean =
    strategy.isSatisfied(
        viewport = geometry.scrollViewport,
        target = geometry.targetBounds,
        axes = axes,
    )

internal data class ActionableAncestorCandidate<T>(
    val target: T,
    val distance: Int,
)

internal fun <T> nearestActionableAncestorCandidates(
    matches: List<T>,
    parentOf: (T) -> T?,
    isActionable: (T) -> Boolean,
): List<ActionableAncestorCandidate<T>> {
    return matches.mapNotNull { match ->
        var current: T? = match
        var distance = 0
        while (current != null) {
            val candidate = current
            if (isActionable(candidate)) {
                return@mapNotNull ActionableAncestorCandidate(
                    target = candidate,
                    distance = distance,
                )
            }
            current = parentOf(candidate)
            distance += 1
        }
        null
    }
}
