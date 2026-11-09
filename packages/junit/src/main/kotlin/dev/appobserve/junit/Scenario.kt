package dev.appobserve.junit

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.time.Instant

private val scenarioJson =
    Json {
        prettyPrint = true
    }

enum class ScenarioStage(
    val wireName: String,
) {
    PREPARE("prepare"),
    ACTION("action"),
    OBSERVE("observe"),
    NETWORK("network"),
    ASSERTION("assertion"),
    CLEANUP("cleanup"),
}

@Serializable
data class ScenarioArtifactReceipt(
    val id: String,
    val name: String,
    val mediaType: String,
    val byteLength: Int,
)

fun interface ScenarioArtifactStore {
    fun put(
        name: String,
        mediaType: String,
        bytes: ByteArray,
    ): ScenarioArtifactReceipt
}

class DirectoryArtifactStore(
    root: Path,
) : ScenarioArtifactStore {
    private val root = root.toAbsolutePath().normalize()
    private var sequence = 0

    override fun put(
        name: String,
        mediaType: String,
        bytes: ByteArray,
    ): ScenarioArtifactReceipt {
        val path = resolveSafePath(name)
        Files.createDirectories(path.parent)
        Files.write(path, bytes, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)
        sequence += 1
        return ScenarioArtifactReceipt(
            id = "file-$sequence",
            name = name,
            mediaType = mediaType,
            byteLength = bytes.size,
        )
    }

    private fun resolveSafePath(name: String): Path {
        require(name.isNotBlank()) { "artifact name must not be blank" }
        val path = root.resolve(name).normalize()
        require(path.startsWith(root) && path != root) { "artifact path escapes its root" }
        return path
    }
}

class ScenarioEvidence internal constructor(
    private val artifacts: ScenarioArtifactStore,
    private val runId: String,
) {
    private var sequence = 0

    fun captureText(
        name: String,
        value: String,
    ): ScenarioArtifactReceipt = capture(name, "text/plain", value.toByteArray(Charsets.UTF_8))

    fun captureJson(
        name: String,
        value: JsonElement,
    ): ScenarioArtifactReceipt =
        capture(
            name = name,
            mediaType = "application/json",
            bytes = scenarioJson.encodeToString(JsonElement.serializer(), value).toByteArray(Charsets.UTF_8),
        )

    fun captureBytes(
        name: String,
        mediaType: String,
        bytes: ByteArray,
    ): ScenarioArtifactReceipt = capture(name, mediaType, bytes)

    private fun capture(
        name: String,
        mediaType: String,
        bytes: ByteArray,
    ): ScenarioArtifactReceipt {
        require(SAFE_ARTIFACT_NAME.matches(name)) { "artifact name must be a safe relative name" }
        sequence += 1
        return artifacts.put(
            name = "$runId/${sequence.toString().padStart(3, '0')}-$name",
            mediaType = mediaType,
            bytes = bytes,
        )
    }

    private companion object {
        val SAFE_ARTIFACT_NAME = Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
    }
}

data class ScenarioContext(
    val runId: String,
    val evidence: ScenarioEvidence,
)

class ScenarioStep(
    val id: String,
    val description: String,
    val stage: ScenarioStage,
    val run: (ScenarioContext) -> Unit,
)

class ScenarioCleanupStep(
    val id: String,
    val description: String,
    val run: (ScenarioContext) -> Unit,
)

data class ScenarioDefinition(
    val id: String,
    val description: String? = null,
    val steps: List<ScenarioStep>,
    val cleanup: List<ScenarioCleanupStep> = emptyList(),
)

@Serializable
enum class ScenarioStatus {
    PASSED,
    FAILED,
}

@Serializable
data class ScenarioFailure(
    val name: String,
    val message: String,
    val code: String? = null,
)

@Serializable
data class ScenarioStepResult(
    val id: String,
    val description: String,
    val stage: ScenarioStage,
    val status: ScenarioStatus,
    val startedAt: String,
    val durationMs: Long,
    val failure: ScenarioFailure? = null,
)

@Serializable
data class ScenarioRunResult(
    val scenarioId: String,
    val runId: String,
    val status: ScenarioStatus,
    val startedAt: String,
    val durationMs: Long,
    val steps: List<ScenarioStepResult>,
    val summaryArtifact: ScenarioArtifactReceipt,
)

class ScenarioRunException(
    message: String,
    val result: ScenarioRunResult,
    cause: Throwable,
) : RuntimeException(message, cause)

fun scenarioStep(
    id: String,
    description: String,
    stage: ScenarioStage,
    run: (ScenarioContext) -> Unit,
): ScenarioStep = ScenarioStep(id, description, stage, run)

fun cleanupStep(
    id: String,
    description: String,
    run: (ScenarioContext) -> Unit,
): ScenarioCleanupStep = ScenarioCleanupStep(id, description, run)

fun runScenario(
    definition: ScenarioDefinition,
    artifacts: ScenarioArtifactStore,
    runId: String = "${definition.id}-${System.currentTimeMillis().toString(36)}",
): ScenarioRunResult {
    validateDefinition(definition)
    val startedAt = Instant.now()
    val context =
        ScenarioContext(
            runId = runId,
            evidence = ScenarioEvidence(artifacts, runId),
        )
    val results = mutableListOf<ScenarioStepResult>()
    var failure: Throwable? = null

    for (step in definition.steps) {
        val result = runStep(step, context)
        results += result
        if (result.status == ScenarioStatus.FAILED) {
            failure = ScenarioStepFailure(result)
            break
        }
    }

    val cleanupFailure = runCleanup(definition.cleanup, context, results)
    failure = failure ?: cleanupFailure
    val status = if (failure == null) ScenarioStatus.PASSED else ScenarioStatus.FAILED
    val resultWithoutSummary =
        ScenarioRunResult(
            scenarioId = definition.id,
            runId = runId,
            status = status,
            startedAt = startedAt.toString(),
            durationMs =
                java.time.Duration
                    .between(startedAt, Instant.now())
                    .toMillis(),
            steps = results.toList(),
            summaryArtifact = ScenarioArtifactReceipt("pending", "scenario-result.json", "application/json", 0),
        )
    val summary =
        context.evidence.captureJson(
            name = "scenario-result.json",
            value = scenarioJson.encodeToJsonElement(ScenarioRunResult.serializer(), resultWithoutSummary),
        )
    val result = resultWithoutSummary.copy(summaryArtifact = summary)
    if (failure != null) {
        throw ScenarioRunException(
            message = "scenario '${definition.id}' failed",
            result = result,
            cause = failure,
        )
    }
    return result
}

private fun runStep(
    step: ScenarioStep,
    context: ScenarioContext,
): ScenarioStepResult =
    runMeasured(
        id = step.id,
        description = step.description,
        stage = step.stage,
        action = { step.run(context) },
    )

private fun runCleanup(
    steps: List<ScenarioCleanupStep>,
    context: ScenarioContext,
    results: MutableList<ScenarioStepResult>,
): Throwable? {
    var firstFailure: Throwable? = null
    steps.asReversed().forEach { step ->
        val result =
            runMeasured(
                id = step.id,
                description = step.description,
                stage = ScenarioStage.CLEANUP,
                action = { step.run(context) },
            )
        results += result
        if (result.status == ScenarioStatus.FAILED && firstFailure == null) {
            firstFailure = ScenarioStepFailure(result)
        }
    }
    return firstFailure
}

private fun runMeasured(
    id: String,
    description: String,
    stage: ScenarioStage,
    action: () -> Unit,
): ScenarioStepResult {
    val startedAt = Instant.now()
    return try {
        action()
        scenarioStepResult(id, description, stage, ScenarioStatus.PASSED, startedAt, null)
    } catch (error: Throwable) {
        scenarioStepResult(id, description, stage, ScenarioStatus.FAILED, startedAt, failureOf(error))
    }
}

private fun scenarioStepResult(
    id: String,
    description: String,
    stage: ScenarioStage,
    status: ScenarioStatus,
    startedAt: Instant,
    failure: ScenarioFailure?,
): ScenarioStepResult =
    ScenarioStepResult(
        id = id,
        description = description,
        stage = stage,
        status = status,
        startedAt = startedAt.toString(),
        durationMs =
            java.time.Duration
                .between(startedAt, Instant.now())
                .toMillis(),
        failure = failure,
    )

private fun failureOf(error: Throwable): ScenarioFailure =
    ScenarioFailure(
        name = error::class.simpleName ?: "Throwable",
        message = error.message ?: error.toString(),
    )

private fun validateDefinition(definition: ScenarioDefinition) {
    require(SCENARIO_ID.matches(definition.id)) { "scenario id is invalid" }
    val ids = definition.steps.map(ScenarioStep::id) + definition.cleanup.map(ScenarioCleanupStep::id)
    require(ids.all(STEP_ID::matches)) { "scenario step id is invalid" }
    require(ids.size == ids.toSet().size) { "scenario step ids must be unique" }
    require(definition.steps.isNotEmpty()) { "scenario must contain at least one step" }
}

private class ScenarioStepFailure(
    result: ScenarioStepResult,
) : RuntimeException(result.failure?.message ?: "scenario step '${result.id}' failed")

private val SCENARIO_ID = Regex("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")
private val STEP_ID = Regex("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")
