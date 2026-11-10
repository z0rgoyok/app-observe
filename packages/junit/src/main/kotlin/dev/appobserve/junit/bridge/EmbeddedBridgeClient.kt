package dev.appobserve.junit.bridge

import dev.appobserve.junit.Condition
import dev.appobserve.junit.ConditionTimeoutException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.time.Instant

@Serializable
data class UiNode(
    val stableId: String? = null,
    val testTag: String? = null,
    val accessibilityId: String? = null,
    val text: String? = null,
    val contentDescription: String? = null,
    val role: String? = null,
    val visible: Boolean? = null,
    val scrollable: Boolean? = null,
    val clickable: Boolean? = null,
    val enabled: Boolean? = null,
    val children: List<UiNode> = emptyList(),
)

@Serializable
data class ScreenModel(
    val screenId: String?,
    val source: String?,
    val capturedAtEpochMs: Long?,
    val root: UiNode?,
)

@Serializable
data class BridgeHealth(
    val bridgeInstanceId: String,
    val protocolVersion: String,
    val capabilities: List<String>,
)

@Serializable
data class TapResult(
    val status: String,
    val attempts: Int,
    val matchedCount: Int,
    val screenId: String?,
    val stopReason: String?,
)

@Serializable
data class ScrollBudget(
    val requestedGestureCap: Int,
    val appliedGestureCap: Int,
    val performedSwipes: Int,
)

@Serializable
data class ScrollResult(
    val action: TapResult,
    val scrollBudget: ScrollBudget,
)

enum class ObservationKind(
    val wireName: String,
) {
    TEXT("text"),
    CONTENT_DESCRIPTION("contentDescription"),
    TEST_TAG("testTag"),
}

enum class ObservationMatch(
    val wireName: String,
) {
    EXACT("exact"),
    CONTAINS("contains"),
}

data class Selector(
    val kind: String,
    val value: String,
) {
    companion object {
        fun testTag(value: String): Selector = Selector("testTag", value)

        fun text(value: String): Selector = Selector("text", value)
    }
}

data class ConditionOptions(
    val match: ObservationMatch = ObservationMatch.EXACT,
    val visible: Boolean? = null,
    val unique: Boolean = false,
)

data class ScrollOptions(
    val gestureCap: Int = 8,
    val visibility: String = "presented",
    val progressTimeoutMs: Long = 1_000,
)

data class QueryObservation(
    val description: String,
    val nodes: List<UiNode>,
)

data class AnyOfObservation(
    val branches: List<AnyOfBranch>,
)

data class AnyOfBranch(
    val name: String,
    val observation: QueryObservation,
)

typealias UiCondition = Condition<QueryObservation>

interface LiveAndroidUi {
    fun snapshot(): ScreenModel

    fun text(
        value: String,
        options: ConditionOptions = ConditionOptions(),
    ): UiCondition

    fun contentDescription(
        value: String,
        options: ConditionOptions = ConditionOptions(),
    ): UiCondition

    fun testTag(
        value: String,
        options: ConditionOptions = ConditionOptions(),
    ): UiCondition

    fun anyOf(entries: List<Pair<String, UiCondition>>): Condition<AnyOfObservation>

    fun tap(selector: Selector): TapResult

    fun scrollToSelector(
        selector: Selector,
        options: ScrollOptions = ScrollOptions(),
    ): ScrollResult
}

interface LiveAndroidBridge : LiveAndroidUi {
    fun waitHealth(timeout: Duration = Duration.ofSeconds(30)): BridgeHealth
}

class BridgeWireException(
    message: String,
    val status: Int,
) : RuntimeException(message)

class EmbeddedBridgeClient(
    baseUrl: String,
    private val requestTimeoutMs: Long = 30_000,
    private val expectedProtocolVersion: String = "18",
    private val httpClient: HttpClient =
        HttpClient
            .newBuilder()
            .connectTimeout(Duration.ofMillis(requestTimeoutMs))
            .build(),
) : LiveAndroidBridge {
    private val baseUrl = baseUrl.trimEnd('/')
    private var bridgeInstanceId: String? = null

    override fun waitHealth(timeout: Duration): BridgeHealth {
        val deadline = Instant.now().plus(timeout)
        var lastError: Throwable? = null
        while (Instant.now().isBefore(deadline)) {
            try {
                return health()
            } catch (error: Throwable) {
                lastError = error
                Thread.sleep(250)
            }
        }
        throw ConditionTimeoutException(
            "bridge health did not become ready within ${timeout.toMillis()} ms: ${lastError?.message}",
        )
    }

    fun health(): BridgeHealth {
        val body = post("/health", buildJsonObject {}, includeInstance = false)
        val instanceId = body.requiredString("bridgeInstanceId")
        val protocolVersion = body.requiredString("protocolVersion")
        check(protocolVersion == expectedProtocolVersion) {
            "bridge protocol version $protocolVersion != expected $expectedProtocolVersion"
        }
        bridgeInstanceId = instanceId
        return BridgeHealth(
            bridgeInstanceId = instanceId,
            protocolVersion = protocolVersion,
            capabilities =
                body["capabilities"]?.jsonArray.orEmpty().mapNotNull {
                    it.jsonPrimitive.contentOrNull
                },
        )
    }

    override fun snapshot(): ScreenModel {
        val body = post("/snapshot", buildJsonObject {})
        val snapshot = body["snapshot"]?.jsonObject ?: error("/snapshot response is missing snapshot")
        return ScreenModel(
            screenId = snapshot.stringOrNull("screenId"),
            source = snapshot.stringOrNull("source"),
            capturedAtEpochMs = snapshot["capturedAtEpochMs"]?.jsonPrimitive?.contentOrNull?.toLongOrNull(),
            root = snapshot["root"]?.jsonObject?.let(::parseUiNode),
        )
    }

    override fun text(
        value: String,
        options: ConditionOptions,
    ): UiCondition = condition(ObservationKind.TEXT, value, options)

    override fun contentDescription(
        value: String,
        options: ConditionOptions,
    ): UiCondition = condition(ObservationKind.CONTENT_DESCRIPTION, value, options)

    override fun testTag(
        value: String,
        options: ConditionOptions,
    ): UiCondition = condition(ObservationKind.TEST_TAG, value, options)

    override fun anyOf(entries: List<Pair<String, UiCondition>>): Condition<AnyOfObservation> {
        require(entries.isNotEmpty()) { "anyOf requires at least one entry" }
        return Condition(
            description = "anyOf(${entries.joinToString { (name, condition) -> "$name:${condition.description}" }})",
            read = {
                AnyOfObservation(
                    branches =
                        entries.map { (name, condition) ->
                            AnyOfBranch(name = name, observation = condition.read())
                        },
                )
            },
            satisfied = { observation ->
                observation.branches.any { branch ->
                    entries.first { it.first == branch.name }.second.satisfied(branch.observation)
                }
            },
        )
    }

    override fun tap(selector: Selector): TapResult {
        val body =
            post(
                "/tap-selector",
                buildJsonObject {
                    put(
                        "selector",
                        buildJsonObject {
                            put("kind", selector.kind)
                            put("value", selector.value)
                        },
                    )
                },
            )
        return parseAction(body, "tap")
    }

    override fun scrollToSelector(
        selector: Selector,
        options: ScrollOptions,
    ): ScrollResult {
        val body =
            post(
                "/scroll-to-selector",
                buildJsonObject {
                    put(
                        "selector",
                        buildJsonObject {
                            put("kind", selector.kind)
                            put("value", selector.value)
                        },
                    )
                    put("gestureCap", options.gestureCap)
                    put("visibility", buildJsonObject { put("kind", options.visibility) })
                    put("progressTimeoutMs", options.progressTimeoutMs)
                },
            )
        val budget =
            body["scrollBudget"]?.jsonObject
                ?: error("/scroll-to-selector response is missing scrollBudget")
        return ScrollResult(
            action = parseAction(body, "scrollToSelector"),
            scrollBudget =
                ScrollBudget(
                    requestedGestureCap = budget.requiredInt("requestedGestureCap"),
                    appliedGestureCap = budget.requiredInt("appliedGestureCap"),
                    performedSwipes = budget.requiredInt("performedSwipes"),
                ),
        )
    }

    private fun condition(
        kind: ObservationKind,
        value: String,
        options: ConditionOptions,
    ): UiCondition {
        require(value.isNotEmpty()) { "condition value must not be empty" }
        val description = "${kind.wireName} ${options.match.wireName} '$value'"
        return Condition(
            description = description,
            read = {
                QueryObservation(
                    description = description,
                    nodes = observe(listOf(ObservationQuery(kind, value, options.match))).single(),
                )
            },
            satisfied = { observation -> matchesObservation(observation.nodes, value, options) },
        )
    }

    private fun observe(queries: List<ObservationQuery>): List<List<UiNode>> {
        val body =
            post(
                "/observe",
                buildJsonObject {
                    put(
                        "queries",
                        buildJsonArray {
                            queries.forEachIndexed { index, query ->
                                add(
                                    buildJsonObject {
                                        put("id", "q$index")
                                        put("kind", query.kind.wireName)
                                        put("value", query.value)
                                        put("match", query.match.wireName)
                                        put("normalizeWhitespace", true)
                                    },
                                )
                            }
                        },
                    )
                },
            )
        val projections = body["projections"]?.jsonArray ?: error("/observe response is missing projections")
        return projections.map { projection ->
            projection.jsonObject["nodes"]?.jsonArray.orEmpty().map {
                parseUiNode(it.jsonObject)
            }
        }
    }

    private fun post(
        path: String,
        payload: JsonObject,
        includeInstance: Boolean = true,
    ): JsonObject {
        val body =
            buildJsonObject {
                payload.forEach { (key, value) -> put(key, value) }
                put("timeoutMs", requestTimeoutMs)
                if (includeInstance) {
                    bridgeInstanceId?.let { put("expectedBridgeInstanceId", it) }
                }
            }
        val request =
            HttpRequest
                .newBuilder(URI.create("$baseUrl$path"))
                .timeout(Duration.ofMillis(requestTimeoutMs))
                .header("Content-Type", "application/json")
                .POST(
                    HttpRequest.BodyPublishers.ofString(
                        BRIDGE_JSON.encodeToString(JsonObject.serializer(), body),
                    ),
                ).build()
        val response = httpClient.send(request, HttpResponse.BodyHandlers.ofString())
        val parsed =
            runCatching { BRIDGE_JSON.parseToJsonElement(response.body()).jsonObject }
                .getOrElse { error ->
                    throw BridgeWireException(
                        "bridge returned non-JSON response for $path: ${response.body().take(300)}",
                        response.statusCode(),
                    )
                }
        if (response.statusCode() >= 400) {
            val message =
                parsed["error"]?.jsonObject?.stringOrNull("message")
                    ?: "bridge HTTP ${response.statusCode()} for $path"
            throw BridgeWireException(message, response.statusCode())
        }
        return parsed
    }

    private data class ObservationQuery(
        val kind: ObservationKind,
        val value: String,
        val match: ObservationMatch,
    )

    private companion object {
        val BRIDGE_JSON =
            Json {
                ignoreUnknownKeys = true
            }
    }
}

private fun parseUiNode(value: JsonObject): UiNode =
    UiNode(
        stableId = value.stringOrNull("stableId"),
        testTag = value.stringOrNull("testTag"),
        accessibilityId = value.stringOrNull("accessibilityId"),
        text = value.stringOrNull("text"),
        contentDescription = value.stringOrNull("contentDescription"),
        role = value.stringOrNull("role"),
        visible = value["visible"]?.jsonPrimitive?.booleanOrNull,
        scrollable = value["scrollable"]?.jsonPrimitive?.booleanOrNull,
        clickable = value["clickable"]?.jsonPrimitive?.booleanOrNull,
        enabled = value["enabled"]?.jsonPrimitive?.booleanOrNull,
        children = value["children"]?.jsonArray.orEmpty().map { parseUiNode(it.jsonObject) },
    )

private fun matchesObservation(
    nodes: List<UiNode>,
    value: String,
    options: ConditionOptions,
): Boolean {
    val matched = nodes.filter { node -> matchesNode(node, value, options.match) }
    if (matched.isEmpty()) return false
    val visibleMatched = options.visible?.let { expected -> matched.filter { it.visible == expected } } ?: matched
    if (visibleMatched.isEmpty()) return false
    return if (options.unique) visibleMatched.size == 1 else true
}

private fun matchesNode(
    node: UiNode,
    value: String,
    match: ObservationMatch,
): Boolean =
    listOfNotNull(
        node.text,
        node.contentDescription,
        node.testTag,
        node.accessibilityId,
    ).any { candidate ->
        when (match) {
            ObservationMatch.EXACT -> candidate == value
            ObservationMatch.CONTAINS -> candidate.contains(value)
        }
    }

private fun parseAction(
    body: JsonObject,
    action: String,
): TapResult {
    val status = body.requiredString("status")
    if (status != "success") {
        error("$action failed: status=$status, stopReason=${body.stringOrNull("stopReason") ?: "unknown"}")
    }
    return TapResult(
        status = status,
        attempts = body["attempts"]?.jsonPrimitive?.intOrNull ?: 1,
        matchedCount = body["matchedCount"]?.jsonPrimitive?.intOrNull ?: 0,
        screenId = body.stringOrNull("screenId"),
        stopReason = body.stringOrNull("stopReason"),
    )
}

private fun JsonObject.stringOrNull(key: String): String? = this[key]?.jsonPrimitive?.contentOrNull

private fun JsonObject.requiredString(key: String): String =
    stringOrNull(key)
        ?: error("bridge response is missing string field '$key'")

private fun JsonObject.requiredInt(key: String): Int =
    this[key]?.jsonPrimitive?.intOrNull
        ?: error("bridge response is missing integer field '$key'")
