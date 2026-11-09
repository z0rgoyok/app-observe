package dev.appobserve.bridge.android

import dev.appobserve.bridge.semantic.SemanticTraversalContainer
import dev.appobserve.bridge.semantic.SemanticTraversalContainerResolution
import dev.appobserve.bridge.semantic.SemanticTraversalContainerResolver
import dev.appobserve.bridge.semantic.SemanticTraversalDirection
import dev.appobserve.bridge.semantic.SemanticTraversalDispatch
import dev.appobserve.bridge.semantic.SemanticTraversalDispatchResult
import dev.appobserve.bridge.semantic.SemanticTraversalObservationResult
import dev.appobserve.bridge.semantic.SemanticTraversalSnapshot
import dev.appobserve.bridge.semantic.SemanticTraversalTargetRelation
import dev.appobserve.bridge.semantic.SemanticTraversalWorkflow
import dev.appobserve.bridge.semantic.SemanticTraversalWorkflowAdapter
import dev.appobserve.bridge.semantic.SemanticTraversalWorkflowPolicy
import dev.appobserve.bridge.semantic.SemanticTraversalWorkflowResult
import kotlin.math.max

/**
 * Адаптирует неизменяемые Compose observations к общему конечному workflow. Materialization,
 * временной proof, polling под functional deadline и live `SemanticsNode` mutation остаются
 * платформенными обязанностями [AndroidComposeSemanticScrollRuntime].
 */
internal class AndroidComposeSemanticScrollEngine(
    private val runtime: AndroidComposeSemanticScrollRuntime,
) {
    fun execute(
        condition: ScreenScrollCondition,
        terminalVisibility: ScreenScrollTerminalVisibility,
        traversal: ScreenTraversalPolicy,
        timeoutMs: Long,
    ): ScreenActionResult {
        val workflowDeadline = MonotonicExecutionDeadline.start(timeoutMs)
        val textProofSession =
            (condition as? ScreenScrollCondition.Texts)
                ?.let(::SemanticScrollTextProofSession)
        val adapter =
            ComposeTraversalAdapter(
                condition = condition,
                terminalVisibility = terminalVisibility,
                traversal = traversal,
                workflowDeadline = workflowDeadline,
                textProofSession = textProofSession,
            )
        val result =
            SemanticTraversalWorkflow<ComposeTraversalObservation, SemanticScrollTerminal>(
                SemanticTraversalWorkflowPolicy(
                    gestureCap = traversal.gestureCap,
                    unchangedObservationLimit = 1,
                ),
            ).execute(adapter)
        return completeScroll(result, traversal.gestureCap)
    }

    private inner class ComposeTraversalAdapter(
        private val condition: ScreenScrollCondition,
        private val terminalVisibility: ScreenScrollTerminalVisibility,
        private val traversal: ScreenTraversalPolicy,
        private val workflowDeadline: MonotonicExecutionDeadline,
        private val textProofSession: SemanticScrollTextProofSession?,
    ) : SemanticTraversalWorkflowAdapter<ComposeTraversalObservation, SemanticScrollTerminal> {
        private var pendingProgress: SemanticScrollProgress? = null

        override fun observe(): SemanticTraversalObservationResult<ComposeTraversalObservation, SemanticScrollTerminal> {
            val pending = pendingProgress
            return if (pending == null) observeFresh() else observePending(pending)
        }

        override fun dispatch(
            observation: ComposeTraversalObservation,
            command: SemanticTraversalDispatch,
        ): SemanticTraversalDispatchResult<SemanticScrollTerminal> {
            val selected =
                observation.selected
                    ?: return stopped("NO_PROGRESS", observation.scope)
            if (selected.node.stableId != command.containerId) {
                return stopped("CONTAINER_LOST", observation.scope)
            }
            val platformCommand =
                selected.command(command.direction)
                    ?: return stopped("NO_PROGRESS", observation.scope)
            val beforeValue =
                selected.node.verticalScroll?.value
                    ?: return stopped("NO_PROGRESS", observation.scope)
            val dispatchDeadline =
                if (observation.requiresFreshDispatchDeadline) {
                    nextAttemptDeadline()
                } else {
                    observation.deadline
                }
            val dispatch =
                runCatching {
                    dispatchDeadline.ensureRemaining("dispatching Compose semantic scroll")
                    runtime.applyScroll(deadline = dispatchDeadline, command = platformCommand)
                }.getOrElse { error ->
                    if (error is ScreenBridgeFailure && error.category == "OPERATION_TIMEOUT") {
                        AndroidComposeSemanticScrollDispatch.DeadlineExpired
                    } else {
                        rethrowTraversalFailure(error)
                    }
                }
            return when (dispatch) {
                AndroidComposeSemanticScrollDispatch.Applied -> {
                    pendingProgress =
                        SemanticScrollProgress(
                            observation = observation,
                            containerStableId = selected.node.stableId,
                            poller =
                                SemanticScrollAttemptPoller(
                                    beforeValue = beforeValue,
                                    minimumProgress = AndroidComposeSemanticScrollRuntimePolicy.minimumProgress,
                                ),
                            deadline = dispatchDeadline,
                            traversalSnapshot = observation.snapshot,
                        )
                    SemanticTraversalDispatchResult.Applied
                }

                AndroidComposeSemanticScrollDispatch.ContainerLost -> {
                    stopped("CONTAINER_LOST", observation.scope)
                }

                AndroidComposeSemanticScrollDispatch.ActionUnavailable -> {
                    stopped("ACTION_UNAVAILABLE", observation.scope)
                }

                AndroidComposeSemanticScrollDispatch.DeadlineExpired -> {
                    stopped("TIMEOUT", observation.scope)
                }
            }
        }

        private fun observeFresh(): SemanticTraversalObservationResult<ComposeTraversalObservation, SemanticScrollTerminal> {
            val deadline = nextAttemptDeadline()
            return observeScope(deadline)
        }

        private fun observePending(pending: SemanticScrollProgress): SemanticTraversalObservationResult<ComposeTraversalObservation, SemanticScrollTerminal> {
            var lastScope: SemanticScrollScope? = null
            repeat(progressObservationLimit(pending.deadline.timeoutMs)) { pollIndex ->
                val scope =
                    runCatching {
                        currentScope(
                            deadline = pending.deadline,
                            condition = condition,
                            terminalVisibility = terminalVisibility,
                            traversal = traversal,
                            textProofSession = textProofSession,
                        )
                    }.getOrElse { error ->
                        if (error is ScreenBridgeFailure && error.category == "OPERATION_TIMEOUT") {
                            return confirmedNoProgress(pending, lastScope)
                        }
                        rethrowTraversalFailure(error)
                    }
                lastScope = scope
                when (
                    pending.poller.observe(
                        terminalFailure = scope is SemanticScrollScope.Failure,
                        conditionSatisfied = (scope as? SemanticScrollScope.Available)?.conditionSatisfied == true,
                        currentValue = currentRangeValue(scope, pending.containerStableId),
                        deadlineExpired = false,
                    )
                ) {
                    SemanticScrollProgressDecision.FOUND -> {
                        pendingProgress = null
                        return found(scope as SemanticScrollScope.Available, pending.deadline)
                    }

                    SemanticScrollProgressDecision.PROGRESSED -> {
                        pendingProgress = null
                        return observeScope(pending.deadline, scope as SemanticScrollScope.Available)
                    }

                    SemanticScrollProgressDecision.TERMINAL_FAILURE -> {
                        pendingProgress = null
                        return SemanticTraversalObservationResult.AdapterStopped(
                            terminal(scope as SemanticScrollScope.Failure),
                        )
                    }

                    SemanticScrollProgressDecision.NO_PROGRESS -> {
                        return confirmedNoProgress(pending, scope)
                    }

                    SemanticScrollProgressDecision.CONTINUE_POLLING -> {
                        if (pollIndex + 1 == progressObservationLimit(pending.deadline.timeoutMs)) {
                            return confirmedNoProgress(pending, scope)
                        }
                        val sleep =
                            runCatching {
                                pending.deadline.sleepAtMost(
                                    AndroidComposeSemanticScrollRuntimePolicy.progressPollMs,
                                    "waiting for Compose semantic scroll progress",
                                )
                            }
                        if (sleep.isFailure) {
                            val error = sleep.exceptionOrNull()
                            if (error is ScreenBridgeFailure && error.category == "OPERATION_TIMEOUT") {
                                return confirmedNoProgress(pending, scope)
                            }
                            rethrowTraversalFailure(requireNotNull(error))
                        }
                    }
                }
            }
            return confirmedNoProgress(pending, lastScope)
        }

        private fun confirmedNoProgress(
            pending: SemanticScrollProgress,
            lastScope: SemanticScrollScope?,
        ): SemanticTraversalObservationResult<ComposeTraversalObservation, SemanticScrollTerminal> {
            pendingProgress = null
            val available = lastScope as? SemanticScrollScope.Available ?: return observeFresh()
            return observeScope(
                deadline = pending.deadline,
                knownScope = available,
                progressSignatureOverride = pending.traversalSnapshot.progressSignature,
                requiresFreshDispatchDeadline = true,
            )
        }

        private fun observeScope(
            deadline: MonotonicExecutionDeadline,
            knownScope: SemanticScrollScope.Available? = null,
            progressSignatureOverride: String? = null,
            requiresFreshDispatchDeadline: Boolean = false,
        ): SemanticTraversalObservationResult<ComposeTraversalObservation, SemanticScrollTerminal> {
            val scope =
                knownScope ?: runCatching {
                    currentScope(
                        deadline = deadline,
                        condition = condition,
                        terminalVisibility = terminalVisibility,
                        traversal = traversal,
                        textProofSession = textProofSession,
                    )
                }.getOrElse(::rethrowTraversalFailure)
            if (scope is SemanticScrollScope.Failure) {
                return SemanticTraversalObservationResult.AdapterStopped(terminal(scope))
            }
            val available = scope as SemanticScrollScope.Available
            if (available.conditionSatisfied) return found(available, deadline)
            val selection =
                selectContainer(
                    nodes = available.observation.nodes,
                    scopedNodes = available.scopedNodes,
                    condition = available.effectiveCondition,
                    terminalVisibility = terminalVisibility,
                    traversal = traversal,
                    explicitContainer = available.explicitContainer,
                )
            if (selection is SemanticScrollContainerSelection.Failure) {
                return SemanticTraversalObservationResult.AdapterStopped(
                    terminal(selection.stopReason, available),
                )
            }
            val selected = (selection as SemanticScrollContainerSelection.Selected).container
            val bindingFailure = bindTextProof(selected, available)
            if (bindingFailure != null) {
                return SemanticTraversalObservationResult.AdapterStopped(bindingFailure)
            }
            val selectedSnapshot =
                selected.toTraversalSnapshot(
                    explicitScope = available.explicitContainer != null,
                )
            val snapshot =
                progressSignatureOverride?.let { signature ->
                    selectedSnapshot.copy(progressSignature = signature)
                }
                    ?: selectedSnapshot
            val observation =
                ComposeTraversalObservation(
                    scope = available,
                    selected = selected,
                    deadline = deadline,
                    snapshot = snapshot,
                    requiresFreshDispatchDeadline = requiresFreshDispatchDeadline,
                )
            return SemanticTraversalObservationResult.Ready(observation, snapshot)
        }

        private fun bindTextProof(
            selected: SemanticScrollContainer,
            available: SemanticScrollScope.Available,
        ): SemanticScrollTerminal? {
            val proof = textProofSession ?: return null
            val selectedScope =
                selected.proofScopeIdentity(
                    proofContext = available.observation.proofContext,
                    explicitBoundaryStableId = available.explicitContainer?.stableId,
                )
            return when (val binding = proof.bind(selectedScope)) {
                SemanticScrollProofBindingResult.Bound -> {
                    null
                }

                is SemanticScrollProofBindingResult.Mismatch -> {
                    SemanticScrollTerminal(
                        status = "failed",
                        stopReason = "TARGET_CONTAINER_MISMATCH",
                        model =
                            actionProofModel(
                                proofContext = available.observation.proofContext,
                                matchedNodes = available.currentMatchedNodes,
                                proofState =
                                    proofScopeDiagnostics(
                                        expected = binding.expected,
                                        observed = binding.observed,
                                    ),
                            ),
                        matchedNodes = available.currentMatchedNodes,
                    )
                }
            }
        }

        private fun found(
            scope: SemanticScrollScope.Available,
            deadline: MonotonicExecutionDeadline,
        ): SemanticTraversalObservationResult.Found<ComposeTraversalObservation> =
            SemanticTraversalObservationResult.Found(
                ComposeTraversalObservation(
                    scope = scope,
                    selected = null,
                    deadline = deadline,
                    snapshot =
                        SemanticTraversalSnapshot(
                            relation = SemanticTraversalTargetRelation.SatisfiedWithinContainer,
                            container = null,
                            progressSignature = "found",
                            explicitScope = scope.explicitContainer != null,
                        ),
                    requiresFreshDispatchDeadline = false,
                ),
            )

        private fun stopped(
            stopReason: String,
            scope: SemanticScrollScope.Available,
        ): SemanticTraversalDispatchResult.AdapterStopped<SemanticScrollTerminal> = SemanticTraversalDispatchResult.AdapterStopped(terminal(stopReason, scope))

        private fun nextAttemptDeadline(): MonotonicExecutionDeadline =
            MonotonicExecutionDeadline.start(
                minOf(
                    traversal.attemptTimeoutMs,
                    workflowDeadline.remainingMillis("starting semantic scroll attempt"),
                ),
            )
    }

    private fun currentScope(
        deadline: MonotonicExecutionDeadline,
        condition: ScreenScrollCondition,
        terminalVisibility: ScreenScrollTerminalVisibility,
        traversal: ScreenTraversalPolicy,
        textProofSession: SemanticScrollTextProofSession?,
    ): SemanticScrollScope {
        val observation = runtime.observe(deadline)
        val boundScope = textProofSession?.boundScopeIdentity()
        val scopeLoss =
            boundScope?.let { expected ->
                detectScopeLoss(
                    expected = expected,
                    observation = observation,
                )
            }
        if (scopeLoss != null) {
            val currentMatchedNodes =
                observation.nodes
                    .filter { node -> condition.matches(node.screenNode) }
                    .map(AndroidComposeSemanticNodeSnapshot::screenNode)
            return SemanticScrollScope.Failure(
                stopReason = "CONTAINER_LOST",
                matchedNodes = currentMatchedNodes,
                model =
                    actionProofModel(
                        proofContext = observation.proofContext,
                        matchedNodes = currentMatchedNodes,
                        proofState =
                            proofScopeDiagnostics(
                                expected = requireNotNull(boundScope),
                                observed = scopeLoss,
                            ),
                    ),
            )
        }
        return when (
            val resolution =
                resolveSemanticScrollScope(
                    nodes = observation.nodes,
                    condition = condition,
                    containerSelector = traversal.containerSelector,
                    toScreenNode = AndroidComposeSemanticNodeSnapshot::screenNode,
                    contains = AndroidComposeSemanticNodeSnapshot::contains,
                    isEligibleProofNode = { node -> node.satisfiesTerminalProof(terminalVisibility) },
                )
        ) {
            is SemanticScrollScopeResolution.Failure -> {
                SemanticScrollScope.Failure(
                    stopReason = resolution.stopReason,
                    matchedNodes = emptyList(),
                    model =
                        actionProofModel(
                            proofContext = observation.proofContext,
                            matchedNodes = emptyList(),
                        ),
                )
            }

            is SemanticScrollScopeResolution.Available -> {
                val explicitBoundaryStableId = resolution.explicitContainer?.stableId
                val contextNodes =
                    resolution.explicitContainer
                        ?.screenNode
                        ?.let(::listOf)
                        .orEmpty()
                val currentMatchedNodes = resolution.matchedNodes.map(AndroidComposeSemanticNodeSnapshot::screenNode)
                if (textProofSession == null) {
                    return SemanticScrollScope.Available(
                        observation = observation,
                        scopedNodes = resolution.scopedNodes,
                        explicitContainer = resolution.explicitContainer,
                        currentMatchedNodes = currentMatchedNodes,
                        matchedNodes = currentMatchedNodes,
                        model =
                            actionProofModel(
                                proofContext = observation.proofContext,
                                matchedNodes = currentMatchedNodes,
                                contextNodes = contextNodes,
                            ),
                        conditionSatisfied = resolution.conditionSatisfied,
                        effectiveCondition = condition,
                    )
                }

                textProofSession.observe(
                    resolution.eligibleMatchedNodes.map { node ->
                        SemanticScrollTextProofCandidate(
                            node = node.screenNode,
                            scopeIdentity =
                                node.proofScopeIdentity(
                                    proofContext = observation.proofContext,
                                    explicitBoundaryStableId = explicitBoundaryStableId,
                                ),
                        )
                    },
                )
                val activeScope = textProofSession.activeScopeIdentity()
                val scopedNodes =
                    activeScope?.let { scope ->
                        resolution.scopedNodes.filter { node ->
                            node
                                .proofScopeIdentity(
                                    proofContext = observation.proofContext,
                                    explicitBoundaryStableId = explicitBoundaryStableId,
                                ).isCompatibleProofScope(scope)
                        }
                    } ?: resolution.scopedNodes
                val effectiveCondition = textProofSession.remainingCondition()
                val remainingMatchesInside =
                    scopedNodes.any { node ->
                        effectiveCondition.matches(node.screenNode)
                    }
                val remainingMatchesOutside =
                    activeScope != null &&
                        !remainingMatchesInside &&
                        observation.nodes.any { node ->
                            effectiveCondition.matches(node.screenNode)
                        }
                if (!textProofSession.isSatisfied() && remainingMatchesOutside) {
                    val observedScope =
                        observation.nodes
                            .first { node -> effectiveCondition.matches(node.screenNode) }
                            .proofScopeIdentity(
                                proofContext = observation.proofContext,
                                explicitBoundaryStableId = explicitBoundaryStableId,
                            )
                    return SemanticScrollScope.Failure(
                        stopReason =
                            if (resolution.explicitContainer != null) {
                                "TARGET_OUTSIDE_SCOPE"
                            } else {
                                "TARGET_CONTAINER_MISMATCH"
                            },
                        matchedNodes = currentMatchedNodes,
                        model =
                            actionProofModel(
                                proofContext = observation.proofContext,
                                matchedNodes = currentMatchedNodes,
                                contextNodes = contextNodes,
                                proofState =
                                    proofScopeDiagnostics(
                                        expected = activeScope,
                                        observed = observedScope,
                                    ),
                            ),
                    )
                }

                val proofNodes = textProofSession.proofNodes()
                val proofState =
                    mapOf(
                        "proofSemantics" to "eventually-each-within-traversal",
                        "proofObservationCount" to textProofSession.observationCount().toString(),
                    ) +
                        activeScope
                            ?.let { scope ->
                                mapOf("proofScope" to scope.diagnosticValue())
                            }.orEmpty()
                SemanticScrollScope.Available(
                    observation = observation,
                    scopedNodes = scopedNodes,
                    explicitContainer = resolution.explicitContainer,
                    currentMatchedNodes = currentMatchedNodes,
                    matchedNodes = proofNodes,
                    model =
                        actionProofModel(
                            proofContext = observation.proofContext,
                            matchedNodes = proofNodes,
                            contextNodes = contextNodes,
                            proofState = proofState,
                        ),
                    conditionSatisfied = textProofSession.isSatisfied(),
                    effectiveCondition = effectiveCondition,
                )
            }
        }
    }

    private fun selectContainer(
        nodes: List<AndroidComposeSemanticNodeSnapshot>,
        scopedNodes: List<AndroidComposeSemanticNodeSnapshot>,
        condition: ScreenScrollCondition,
        terminalVisibility: ScreenScrollTerminalVisibility,
        traversal: ScreenTraversalPolicy,
        explicitContainer: AndroidComposeSemanticNodeSnapshot?,
    ): SemanticScrollContainerSelection {
        val targets =
            condition.unfulfilledTargets(
                nodes = scopedNodes,
                terminalVisibility = terminalVisibility,
            )
        if (targets.isNotEmpty()) {
            if (targets.any { target -> target.screenNode.interactionGeometry?.targetPlacement() == null }) {
                return SemanticScrollContainerSelection.Failure("PROOF_FAILED")
            }
            val selectedPair =
                resolveViableSemanticScrollPair(
                    targets = targets,
                    ancestorsOf = { target -> target.scrollableAncestors(nodes) },
                    mutationFor = AndroidComposeSemanticNodeSnapshot::requiredMutationToward,
                    isViable = { container, mutation ->
                        container.isVerticalScrollContainer() && container.canScroll(mutation.direction)
                    },
                    targetDistance = AndroidComposeSemanticNodeSnapshot::distanceToContainerViewport,
                    targetId = AndroidComposeSemanticNodeSnapshot::stableId,
                    containerId = AndroidComposeSemanticNodeSnapshot::stableId,
                )
            if (selectedPair != null) {
                return SemanticScrollContainerSelection.Selected(
                    SemanticScrollContainer(
                        node = selectedPair.container,
                        traversalContainer = selectedPair.container.toTraversalContainer(),
                        target = selectedPair.target,
                        mutation = selectedPair.mutation,
                    ),
                )
            }
            return SemanticScrollContainerSelection.Failure("TARGET_CORRECTION_BLOCKED")
        }
        if (explicitContainer != null) {
            if (!explicitContainer.isVerticalScrollContainer()) {
                return SemanticScrollContainerSelection.Failure("ACTION_UNAVAILABLE")
            }
            return SemanticScrollContainerSelection.Selected(
                SemanticScrollContainer(
                    node = explicitContainer,
                    traversalContainer = explicitContainer.toTraversalContainer(),
                    target = null,
                    mutation = null,
                ),
            )
        }
        val candidates =
            nodes
                .filter(AndroidComposeSemanticNodeSnapshot::isVerticalScrollContainer)
                .map { node -> node to node.toTraversalContainer() }
        return when (val resolution = SemanticTraversalContainerResolver.resolve(candidates.map { it.second })) {
            SemanticTraversalContainerResolution.Unresolved -> {
                SemanticScrollContainerSelection.Failure("TARGET_CONTAINER_UNRESOLVED")
            }

            SemanticTraversalContainerResolution.Ambiguous -> {
                SemanticScrollContainerSelection.Failure("TARGET_CONTAINER_AMBIGUOUS")
            }

            is SemanticTraversalContainerResolution.Resolved -> {
                val selected = candidates.single { (_, candidate) -> candidate.id == resolution.container.id }.first
                SemanticScrollContainerSelection.Selected(
                    SemanticScrollContainer(
                        node = selected,
                        traversalContainer = resolution.container,
                        target = null,
                        mutation = null,
                    ),
                )
            }
        }
    }

    private fun completeScroll(
        result: SemanticTraversalWorkflowResult<ComposeTraversalObservation, SemanticScrollTerminal>,
        gestureCap: Int,
    ): ScreenActionResult {
        val terminal =
            when (result) {
                is SemanticTraversalWorkflowResult.Found -> {
                    SemanticScrollTerminal(
                        status = "success",
                        stopReason = "FOUND",
                        model = result.observation.scope.model,
                        matchedNodes = result.observation.scope.matchedNodes,
                    )
                }

                is SemanticTraversalWorkflowResult.Stopped -> {
                    terminal(
                        stopReason = result.reason.name,
                        scope = requireNotNull(result.lastObservation).scope,
                    )
                }

                is SemanticTraversalWorkflowResult.AdapterStopped -> {
                    result.reason
                }
            }
        return ScreenActionResult(
            status = terminal.status,
            stopReason = terminal.stopReason,
            attempts = result.observations,
            model = terminal.model,
            matchedNodes = terminal.matchedNodes,
            scrollBudget =
                ScreenScrollBudgetEvidence(
                    requestedGestureCap = gestureCap,
                    appliedGestureCap = gestureCap,
                    performedSwipes = result.performedGestures,
                ),
        )
    }

    private fun detectScopeLoss(
        expected: SemanticScrollProofScopeIdentity,
        observation: AndroidComposeSemanticObservation,
    ): SemanticScrollProofScopeIdentity? {
        val activityMatches = observation.proofContext.activityInstanceId == expected.activityInstanceId
        val composeRootPresent = observation.nodes.any { node -> node.composeRootId == expected.composeRootId }
        val traversalRootPresent =
            expected.isRootLevel ||
                observation.nodes.any { node ->
                    node.stableId == expected.traversalRootStableId
                }
        val explicitBoundaryPresent =
            expected.explicitBoundaryStableId == null ||
                observation.nodes.any { node -> node.stableId == expected.explicitBoundaryStableId }
        if (activityMatches && composeRootPresent && traversalRootPresent && explicitBoundaryPresent) {
            return null
        }
        return SemanticScrollProofScopeIdentity(
            activityInstanceId = observation.proofContext.activityInstanceId,
            composeRootId = observation.nodes.firstOrNull()?.composeRootId ?: "absent",
            traversalRootStableId =
                observation.nodes
                    .firstOrNull()
                    ?.proofScopeIdentity(
                        proofContext = observation.proofContext,
                        explicitBoundaryStableId = expected.explicitBoundaryStableId,
                    )?.traversalRootStableId
                    ?: "absent",
            explicitBoundaryStableId =
                expected.explicitBoundaryStableId?.takeIf { boundaryId ->
                    observation.nodes.any { node -> node.stableId == boundaryId }
                },
        )
    }

    private fun actionProofModel(
        proofContext: AndroidComposeActionProofContext,
        matchedNodes: List<ScreenNode>,
        contextNodes: List<ScreenNode> = emptyList(),
        proofState: Map<String, String> = emptyMap(),
    ): ScreenModel =
        androidComposeActionProofModel(
            proofContext = proofContext,
            matchedNodes = matchedNodes,
            contextNodes = contextNodes,
            proofState = proofState,
        )

    private fun proofScopeDiagnostics(
        expected: SemanticScrollProofScopeIdentity,
        observed: SemanticScrollProofScopeIdentity,
    ): Map<String, String> =
        mapOf(
            "proofScopeExpected" to expected.diagnosticValue(),
            "proofScopeObserved" to observed.diagnosticValue(),
        )

    private fun terminal(scope: SemanticScrollScope.Failure): SemanticScrollTerminal =
        SemanticScrollTerminal(
            status = "failed",
            stopReason = scope.stopReason,
            model = scope.model,
            matchedNodes = scope.matchedNodes,
        )

    private fun terminal(
        stopReason: String,
        scope: SemanticScrollScope.Available,
    ): SemanticScrollTerminal =
        SemanticScrollTerminal(
            status = "failed",
            stopReason = stopReason,
            model = scope.model,
            matchedNodes = scope.matchedNodes,
        )

    private fun currentRangeValue(
        scope: SemanticScrollScope,
        containerStableId: String,
    ): Float? =
        (scope as? SemanticScrollScope.Available)
            ?.observation
            ?.nodes
            ?.singleOrNull { node -> node.stableId == containerStableId }
            ?.verticalScroll
            ?.value

    private fun progressObservationLimit(timeoutMs: Long): Int {
        val pollMs = AndroidComposeSemanticScrollRuntimePolicy.progressPollMs
        val intervals = Math.floorDiv(Math.addExact(timeoutMs, pollMs - 1), pollMs)
        return Math.toIntExact(Math.addExact(intervals, 1L))
    }

    private fun rethrowTraversalFailure(error: Throwable): Nothing {
        if (error is InterruptedException) Thread.currentThread().interrupt()
        throw error
    }

    private sealed interface SemanticScrollContainerSelection {
        data class Selected(
            val container: SemanticScrollContainer,
        ) : SemanticScrollContainerSelection

        data class Failure(
            val stopReason: String,
        ) : SemanticScrollContainerSelection
    }

    private data class SemanticScrollContainer(
        val node: AndroidComposeSemanticNodeSnapshot,
        val traversalContainer: SemanticTraversalContainer,
        val target: AndroidComposeSemanticNodeSnapshot?,
        val mutation: RequiredScrollMutation?,
    ) {
        fun command(direction: SemanticTraversalDirection): AndroidComposeSemanticScrollCommand? {
            val targetDelta =
                if (
                    target != null &&
                    mutation != null &&
                    mutation.direction == direction.toScreenScrollDirection()
                ) {
                    mutation.delta
                } else {
                    val viewport = node.effectiveViewportBounds ?: return null
                    val distance =
                        max(
                            (viewport.bottom - viewport.top).toFloat() *
                                AndroidComposeSemanticScrollRuntimePolicy.viewportFraction,
                            AndroidComposeSemanticScrollRuntimePolicy.minimumDelta,
                        )
                    ScrollTargetDelta(
                        x = 0.0,
                        y =
                            if (direction == SemanticTraversalDirection.UP) {
                                distance.toDouble()
                            } else {
                                -distance.toDouble()
                            },
                    )
                }
            return AndroidComposeSemanticScrollCommand(
                composeRootId = node.composeRootId,
                containerStableId = node.stableId,
                targetStableId = target?.stableId,
                direction = direction.toScreenScrollDirection(),
                targetDelta = targetDelta,
            )
        }

        fun proofScopeIdentity(
            proofContext: AndroidComposeActionProofContext,
            explicitBoundaryStableId: String?,
        ): SemanticScrollProofScopeIdentity =
            target?.proofScopeIdentity(
                proofContext = proofContext,
                explicitBoundaryStableId = explicitBoundaryStableId,
            ) ?: SemanticScrollProofScopeIdentity(
                activityInstanceId = proofContext.activityInstanceId,
                composeRootId = node.composeRootId,
                traversalRootStableId = node.stableId,
                explicitBoundaryStableId = explicitBoundaryStableId,
            )

        fun toTraversalSnapshot(explicitScope: Boolean): SemanticTraversalSnapshot {
            val rangeSignature = node.verticalScroll?.value?.toString() ?: "missing-range"
            val relation =
                mutation?.let { required ->
                    SemanticTraversalTargetRelation.MaterializedWithinContainer(
                        correctionDirection = required.direction.toSemanticTraversalDirection(),
                    )
                } ?: SemanticTraversalTargetRelation.Absent
            return SemanticTraversalSnapshot(
                relation = relation,
                container = traversalContainer,
                progressSignature = "${node.stableId}:$rangeSignature",
                explicitScope = explicitScope,
            )
        }
    }

    private data class SemanticScrollProgress(
        val observation: ComposeTraversalObservation,
        val containerStableId: String,
        val poller: SemanticScrollAttemptPoller,
        val deadline: MonotonicExecutionDeadline,
        val traversalSnapshot: SemanticTraversalSnapshot,
    )

    private data class ComposeTraversalObservation(
        val scope: SemanticScrollScope.Available,
        val selected: SemanticScrollContainer?,
        val deadline: MonotonicExecutionDeadline,
        val snapshot: SemanticTraversalSnapshot,
        val requiresFreshDispatchDeadline: Boolean,
    )

    private data class SemanticScrollTerminal(
        val status: String,
        val stopReason: String,
        val model: ScreenModel,
        val matchedNodes: List<ScreenNode>,
    )

    private sealed interface SemanticScrollScope {
        data class Available(
            val observation: AndroidComposeSemanticObservation,
            val scopedNodes: List<AndroidComposeSemanticNodeSnapshot>,
            val explicitContainer: AndroidComposeSemanticNodeSnapshot?,
            val currentMatchedNodes: List<ScreenNode>,
            val matchedNodes: List<ScreenNode>,
            val model: ScreenModel,
            val conditionSatisfied: Boolean,
            val effectiveCondition: ScreenScrollCondition,
        ) : SemanticScrollScope

        data class Failure(
            val stopReason: String,
            val matchedNodes: List<ScreenNode>,
            val model: ScreenModel,
        ) : SemanticScrollScope
    }
}

private fun AndroidComposeSemanticNodeSnapshot.contains(other: AndroidComposeSemanticNodeSnapshot): Boolean {
    if (composeRootId != other.composeRootId) return false
    return stableId == other.stableId || stableId in other.screenNode.ancestorStableIds
}

private fun AndroidComposeSemanticNodeSnapshot.isInteractionSafelyVisible(): Boolean {
    if (screenNode.visible != true || screenNode.enabled == false) return false
    return screenNode.interactionGeometry?.targetPlacement()?.satisfied == true
}

private fun AndroidComposeSemanticNodeSnapshot.satisfiesTerminalProof(terminalVisibility: ScreenScrollTerminalVisibility): Boolean =
    when (terminalVisibility) {
        ScreenScrollTerminalVisibility.PRESENTED -> screenNode.visible == true
        ScreenScrollTerminalVisibility.FULL_INTERACTION_SAFE -> isInteractionSafelyVisible()
    }

private fun AndroidComposeSemanticNodeSnapshot.isVerticalScrollContainer(): Boolean = verticalScroll?.actionAvailable == true

private fun AndroidComposeSemanticNodeSnapshot.canScroll(direction: ScreenScrollDirection): Boolean {
    val range = verticalScroll ?: return false
    return when (direction) {
        ScreenScrollDirection.UP -> range.canMoveTargetUp
        ScreenScrollDirection.DOWN -> range.canMoveTargetDown
    }
}

private fun AndroidComposeSemanticNodeSnapshot.toTraversalContainer(): SemanticTraversalContainer {
    val range = requireNotNull(verticalScroll)
    return SemanticTraversalContainer(
        id = stableId,
        canMoveUp = canScroll(ScreenScrollDirection.UP),
        canMoveDown = canScroll(ScreenScrollDirection.DOWN),
        distanceToUpBoundary = range.distanceToTargetUpBoundary.toDouble(),
        distanceToDownBoundary = range.distanceToTargetDownBoundary.toDouble(),
    )
}

private fun AndroidComposeSemanticNodeSnapshot.scrollableAncestors(
    nodes: List<AndroidComposeSemanticNodeSnapshot>,
): Sequence<Pair<AndroidComposeSemanticNodeSnapshot, Int>> {
    val byStableId = nodes.associateBy(AndroidComposeSemanticNodeSnapshot::stableId)
    val identities = listOf(stableId) + screenNode.ancestorStableIds.asReversed()
    return identities.asSequence().mapIndexedNotNull { distance, identity ->
        byStableId[identity]?.let { node -> node to distance }
    }
}

private fun AndroidComposeSemanticNodeSnapshot.distanceToContainerViewport(container: AndroidComposeSemanticNodeSnapshot): Float {
    val targetBounds = screenNode.interactionGeometry?.targetBounds ?: return Float.POSITIVE_INFINITY
    val viewport = container.effectiveViewportBounds ?: return Float.POSITIVE_INFINITY
    val dx =
        when {
            targetBounds.right < viewport.left -> viewport.left - targetBounds.right
            targetBounds.left > viewport.right -> targetBounds.left - viewport.right
            else -> 0.0
        }
    val dy =
        when {
            targetBounds.bottom < viewport.top -> viewport.top - targetBounds.bottom
            targetBounds.top > viewport.bottom -> targetBounds.top - viewport.bottom
            else -> 0.0
        }
    return (dx + dy).toFloat()
}

private fun AndroidComposeSemanticNodeSnapshot.requiredMutationToward(container: AndroidComposeSemanticNodeSnapshot): RequiredScrollMutation? {
    val correction =
        screenNode.interactionGeometry
            ?.targetPlacement()
            ?.nextCorrection()
            ?: return null
    if (correction.ownerId != container.stableId) return null
    return ScrollTargetDelta(
        x = correction.delta.x,
        y = correction.delta.y,
    ).requiredVerticalScrollMutation(AndroidComposeSemanticScrollRuntimePolicy.minimumDelta)
}

private fun AndroidComposeSemanticNodeSnapshot.proofScopeIdentity(
    proofContext: AndroidComposeActionProofContext,
    explicitBoundaryStableId: String?,
): SemanticScrollProofScopeIdentity {
    val traversalRoot =
        screenNode.interactionGeometry
            ?.viewportChain
            ?.firstOrNull { viewport -> viewport.kind == ScreenInteractionViewportKind.SCROLL_OWNER }
            ?.ownerId
            ?: "$composeRootId/root"
    return SemanticScrollProofScopeIdentity(
        activityInstanceId = proofContext.activityInstanceId,
        composeRootId = composeRootId,
        traversalRootStableId = traversalRoot,
        explicitBoundaryStableId = explicitBoundaryStableId,
    )
}

private fun ScreenScrollCondition.unfulfilledTargets(
    nodes: List<AndroidComposeSemanticNodeSnapshot>,
    terminalVisibility: ScreenScrollTerminalVisibility,
): List<AndroidComposeSemanticNodeSnapshot> =
    when (this) {
        is ScreenScrollCondition.Selector -> {
            nodes
                .filter { node -> matches(node.screenNode) }
                .filterNot { node -> node.satisfiesTerminalProof(terminalVisibility) }
        }

        is ScreenScrollCondition.Texts -> {
            val unfulfilledTexts =
                when (mode) {
                    ScreenTextConditionMode.ALL -> {
                        texts.filter { expected ->
                            nodes.none { node ->
                                node.satisfiesTerminalProof(terminalVisibility) &&
                                    matchesExpected(node.screenNode, expected)
                            }
                        }
                    }

                    ScreenTextConditionMode.ANY -> {
                        texts
                    }
                }
            nodes.filter { node ->
                !node.satisfiesTerminalProof(terminalVisibility) &&
                    unfulfilledTexts.any { expected -> matchesExpected(node.screenNode, expected) }
            }
        }
    }

private fun ScreenScrollDirection.toSemanticTraversalDirection(): SemanticTraversalDirection =
    when (this) {
        ScreenScrollDirection.UP -> SemanticTraversalDirection.UP
        ScreenScrollDirection.DOWN -> SemanticTraversalDirection.DOWN
    }

private fun SemanticTraversalDirection.toScreenScrollDirection(): ScreenScrollDirection =
    when (this) {
        SemanticTraversalDirection.UP -> ScreenScrollDirection.UP
        SemanticTraversalDirection.DOWN -> ScreenScrollDirection.DOWN
    }
