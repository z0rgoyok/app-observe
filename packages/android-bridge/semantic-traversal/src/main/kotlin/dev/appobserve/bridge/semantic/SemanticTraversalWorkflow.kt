package dev.appobserve.bridge.semantic

/**
 * Конечная политика одного обхода. Лимит наблюдений без прогресса подтверждает границу экрана,
 * а общий предел наблюдений не позволяет ошибке адаптера превратить обход в бесконечный цикл.
 */
data class SemanticTraversalWorkflowPolicy(
    val gestureCap: Int,
    val unchangedObservationLimit: Int,
) {
    init {
        require(gestureCap > 0) { "semantic traversal gestureCap must be positive" }
        require(unchangedObservationLimit > 0) {
            "semantic traversal unchangedObservationLimit must be positive"
        }
    }

    internal val observationLimit: Int =
        Math.addExact(
            1,
            Math.multiplyExact(gestureCap, unchangedObservationLimit),
        )
}

/** Результат чтения платформенного снимка до принятия следующего намерения. */
sealed interface SemanticTraversalObservationResult<out Observation, out AdapterReason> {
    data class Ready<out Observation>(
        val payload: Observation,
        val snapshot: SemanticTraversalSnapshot,
    ) : SemanticTraversalObservationResult<Observation, Nothing>

    data class Found<out Observation>(
        val payload: Observation,
    ) : SemanticTraversalObservationResult<Observation, Nothing>

    data class AdapterStopped<out AdapterReason>(
        val reason: AdapterReason,
    ) : SemanticTraversalObservationResult<Nothing, AdapterReason>
}

/** Команда платформенному адаптеру вместе с порядковым номером общего gesture budget. */
data class SemanticTraversalDispatch(
    val containerId: String,
    val direction: SemanticTraversalDirection,
    val number: Int,
    val gestureCap: Int,
)

/** Платформа подтверждает применение команды либо возвращает собственную конечную причину. */
sealed interface SemanticTraversalDispatchResult<out AdapterReason> {
    data object Applied : SemanticTraversalDispatchResult<Nothing>

    data class AdapterStopped<out AdapterReason>(
        val reason: AdapterReason,
    ) : SemanticTraversalDispatchResult<AdapterReason>
}

/**
 * SemanticTraversalWorkflowAdapter оставляет платформе чтение дерева и физическое перемещение.
 * Общий workflow получает только неизменяемый снимок и наблюдаемый результат команды.
 */
interface SemanticTraversalWorkflowAdapter<Observation, AdapterReason> {
    fun observe(): SemanticTraversalObservationResult<Observation, AdapterReason>

    fun dispatch(
        observation: Observation,
        command: SemanticTraversalDispatch,
    ): SemanticTraversalDispatchResult<AdapterReason>
}

/** Итог обхода сохраняет платформенный снимок и единые счётчики для evidence вызывающего слоя. */
sealed interface SemanticTraversalWorkflowResult<out Observation, out AdapterReason> {
    val performedGestures: Int
    val observations: Int

    data class Found<out Observation>(
        val observation: Observation,
        override val performedGestures: Int,
        override val observations: Int,
    ) : SemanticTraversalWorkflowResult<Observation, Nothing>

    data class Stopped<out Observation>(
        val reason: SemanticTraversalStopReason,
        val lastObservation: Observation?,
        override val performedGestures: Int,
        override val observations: Int,
    ) : SemanticTraversalWorkflowResult<Observation, Nothing>

    data class AdapterStopped<out Observation, out AdapterReason>(
        val reason: AdapterReason,
        val lastObservation: Observation?,
        override val performedGestures: Int,
        override val observations: Int,
    ) : SemanticTraversalWorkflowResult<Observation, AdapterReason>
}

/**
 * SemanticTraversalWorkflow владеет полным intent-циклом одного обхода: наблюдением, проверкой
 * прогресса, разворотом, учётом жестов, отправкой команды и выбором конечной причины.
 */
class SemanticTraversalWorkflow<Observation, AdapterReason>(
    private val policy: SemanticTraversalWorkflowPolicy,
) {
    fun execute(adapter: SemanticTraversalWorkflowAdapter<Observation, AdapterReason>): SemanticTraversalWorkflowResult<Observation, AdapterReason> {
        val traversal = SemanticTraversalStateMachine(policy.gestureCap)
        var lastObservation: Observation? = null
        var unchangedObservations = 0
        var appliedGestures = 0

        repeat(policy.observationLimit) { index ->
            val observationNumber = index + 1
            when (val observed = adapter.observe()) {
                is SemanticTraversalObservationResult.Found -> {
                    return SemanticTraversalWorkflowResult.Found(
                        observation = observed.payload,
                        performedGestures = appliedGestures,
                        observations = observationNumber,
                    )
                }

                is SemanticTraversalObservationResult.AdapterStopped -> {
                    return SemanticTraversalWorkflowResult.AdapterStopped(
                        reason = observed.reason,
                        lastObservation = lastObservation,
                        performedGestures = appliedGestures,
                        observations = observationNumber,
                    )
                }

                is SemanticTraversalObservationResult.Ready -> {
                    lastObservation = observed.payload
                    var decision = traversal.decide(observed.snapshot)
                    if (decision == SemanticTraversalDecision.AwaitProgress) {
                        unchangedObservations += 1
                        if (unchangedObservations < policy.unchangedObservationLimit) {
                            return@repeat
                        }
                        unchangedObservations = 0
                        decision = traversal.confirmNoProgress(observed.snapshot)
                            ?: traversal.decide(observed.snapshot)
                    } else {
                        unchangedObservations = 0
                    }

                    when (decision) {
                        SemanticTraversalDecision.Found -> {
                            return SemanticTraversalWorkflowResult.Found(
                                observation = observed.payload,
                                performedGestures = appliedGestures,
                                observations = observationNumber,
                            )
                        }

                        SemanticTraversalDecision.AwaitProgress -> {
                            error("Semantic traversal leaked an unconfirmed progress decision")
                        }

                        is SemanticTraversalDecision.Stop -> {
                            return SemanticTraversalWorkflowResult.Stopped(
                                reason = decision.reason,
                                lastObservation = observed.payload,
                                performedGestures = appliedGestures,
                                observations = observationNumber,
                            )
                        }

                        is SemanticTraversalDecision.Dispatch -> {
                            val command =
                                SemanticTraversalDispatch(
                                    containerId = decision.containerId,
                                    direction = decision.direction,
                                    number = traversal.performedGestures,
                                    gestureCap = policy.gestureCap,
                                )
                            when (val dispatched = adapter.dispatch(observed.payload, command)) {
                                SemanticTraversalDispatchResult.Applied -> {
                                    appliedGestures += 1
                                }

                                is SemanticTraversalDispatchResult.AdapterStopped -> {
                                    return SemanticTraversalWorkflowResult.AdapterStopped(
                                        reason = dispatched.reason,
                                        lastObservation = observed.payload,
                                        performedGestures = appliedGestures,
                                        observations = observationNumber,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        error(
            "Semantic traversal exhausted its finite observation policy without a terminal result: " +
                "gestureCap=${policy.gestureCap}, " +
                "unchangedObservationLimit=${policy.unchangedObservationLimit}",
        )
    }
}
