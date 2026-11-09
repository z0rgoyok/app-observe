package dev.appobserve.bridge.android

import android.content.Context
import android.content.pm.ApplicationInfo
import android.util.Log
import org.json.JSONException
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.net.SocketTimeoutException
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.locks.ReentrantReadWriteLock

@Suppress("unused")
class AppObserveBridgeServer private constructor(
    private val config: AppObserveBridgeServerConfig,
    private val provider: ScreenModelProvider,
    private val isDebuggableBuild: () -> Boolean,
    private val nanoTime: () -> Long,
    private val clientExecutor: ExecutorService,
    private val providerExecutor: DeadlineBoundProviderExecutor,
) : Closeable {
    private val closed = AtomicBoolean(false)
    private val bridgeInstanceId: String = UUID.randomUUID().toString().replace("-", "")
    private val lifecycle = AtomicReference(BridgeLifecycle.OPEN)
    private val requestGate = ReentrantReadWriteLock(true)
    private var serverSocket: ServerSocket? = null
    private var serverThread: Thread? = null
    private val responseTransmitter = DeadlineBoundHttpResponseTransmitter()
    private val activeClients = ConcurrentHashMap.newKeySet<Socket>()

    constructor(
        context: Context,
        config: AppObserveBridgeServerConfig,
        provider: ScreenModelProvider,
    ) : this(
        config = config,
        provider = provider,
        isDebuggableBuild = {
            context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        },
        nanoTime = System::nanoTime,
        clientExecutor = BridgeBoundedExecutorPolicy.clientExecutor(),
        providerExecutor = DeadlineBoundProviderExecutor(),
    )

    internal constructor(
        config: AppObserveBridgeServerConfig,
        provider: ScreenModelProvider,
        nanoTime: () -> Long = System::nanoTime,
        clientExecutor: ExecutorService = BridgeBoundedExecutorPolicy.clientExecutor(),
        providerExecutor: DeadlineBoundProviderExecutor = DeadlineBoundProviderExecutor(),
    ) : this(
        config = config,
        provider = provider,
        isDebuggableBuild = { true },
        nanoTime = nanoTime,
        clientExecutor = clientExecutor,
        providerExecutor = providerExecutor,
    )

    fun start(): AppObserveBridgeServer {
        check(serverSocket == null) { "App Observe Bridge already started" }
        ensureReleaseSafety()
        val socket = ServerSocket()
        socket.reuseAddress = true
        socket.bind(InetSocketAddress(config.host, config.port))
        serverSocket = socket
        serverThread =
            Thread({ acceptLoop(socket) }, "tich-bridge-server").apply {
                isDaemon = true
                start()
            }
        return this
    }

    /** Exposed only to same-module contract tests that emulate a process-bound Runner lease. */
    internal val bridgeInstanceIdForTest: String
        get() = bridgeInstanceId

    override fun close() {
        if (lifecycle.getAndSet(BridgeLifecycle.CLOSED) == BridgeLifecycle.CLOSED) {
            return
        }
        closed.set(true)
        serverSocket?.close()
        serverSocket = null
        serverThread = null
        activeClients.forEach { client -> runCatching { client.close() } }
        responseTransmitter.close()
        providerExecutor.close()
        clientExecutor.shutdownNow()
    }

    private fun ensureReleaseSafety() {
        check(isDebuggableBuild()) {
            "App Observe Bridge can start only in debuggable app builds"
        }
    }

    private fun acceptLoop(socket: ServerSocket) {
        while (!closed.get()) {
            try {
                val client = socket.accept()
                val admissionDeadline =
                    MonotonicExecutionDeadline.start(
                        timeoutMs = BridgeExecutionTimingPolicy.requestAdmissionDefaultMillis,
                        nanoTime = nanoTime,
                    )
                activeClients += client
                try {
                    clientExecutor.execute {
                        try {
                            client.use {
                                runCatching {
                                    handleClient(
                                        client = client,
                                        admissionDeadline = admissionDeadline,
                                    )
                                }.onFailure { error -> logClientFailure(error) }
                            }
                        } finally {
                            activeClients -= client
                        }
                    }
                } catch (error: RejectedExecutionException) {
                    activeClients -= client
                    runCatching { client.close() }
                    logClientFailure(error)
                }
            } catch (error: SocketException) {
                if (!closed.get()) {
                    throw error
                }
            }
        }
    }

    private fun logClientFailure(error: Throwable) {
        if (closed.get()) {
            return
        }
        Log.w(TAG, "App Observe Bridge client failed: ${error.message}", error)
    }

    private fun handleClient(
        client: Socket,
        admissionDeadline: MonotonicExecutionDeadline,
    ) {
        val processingDeadline =
            admissionDeadline.narrowedTo(
                timeoutMs = BridgeExecutionTimingPolicy.requestProcessingMillis,
            )
        val request =
            try {
                readRequest(client, processingDeadline)
            } catch (error: Throwable) {
                transmit(
                    client = client,
                    response = failureResponse(error, admissionDeadline),
                )
                return
            }
        val gate =
            if (request.path == "/shutdown") {
                requestGate.writeLock()
            } else {
                requestGate.readLock()
            }
        gate.lock()
        try {
            val response =
                if (lifecycle.get() != BridgeLifecycle.OPEN) {
                    errorResponse(
                        statusCode = 503,
                        category = "BRIDGE_UNAVAILABLE",
                        message = "App Observe Bridge is closing",
                        deadline = admissionDeadline,
                    )
                } else {
                    try {
                        handleRequest(
                            request = request,
                            admissionDeadline = admissionDeadline,
                            processingDeadline = processingDeadline,
                        )
                    } catch (error: Throwable) {
                        failureResponse(error, admissionDeadline)
                    }
                }
            val closesAfterWrite = response.closeBridgeAfterTransmission && response.statusCode == 200
            if (closesAfterWrite && !lifecycle.compareAndSet(BridgeLifecycle.OPEN, BridgeLifecycle.CLOSING)) {
                transmit(
                    client = client,
                    response =
                        errorResponse(
                            statusCode = 503,
                            category = "BRIDGE_UNAVAILABLE",
                            message = "App Observe Bridge is closing",
                            deadline = admissionDeadline,
                        ),
                )
                return
            }
            try {
                transmit(client, response)
            } catch (error: Throwable) {
                if (closesAfterWrite) {
                    lifecycle.compareAndSet(BridgeLifecycle.CLOSING, BridgeLifecycle.OPEN)
                }
                throw error
            }
            if (closesAfterWrite) {
                close()
            }
        } finally {
            gate.unlock()
        }
    }

    private fun transmit(
        client: Socket,
        response: HttpResponse,
    ) {
        responseTransmitter.transmit(
            socket = client,
            statusCode = response.statusCode,
            body = response.body,
            deadline = response.deadline,
        )
    }

    private fun failureResponse(
        error: Throwable,
        deadline: MonotonicExecutionDeadline,
    ): HttpResponse =
        when (error) {
            is ScreenBridgeFailure -> {
                errorResponse(
                    statusCode = error.statusCode,
                    category = error.category,
                    message = error.message,
                    parameters = error.parameters,
                    deadline = deadline,
                )
            }

            is IllegalArgumentException -> {
                errorResponse(
                    statusCode = 400,
                    category = "PROTOCOL_ERROR",
                    message = error.message.orEmpty(),
                    deadline = deadline,
                )
            }

            is JSONException -> {
                errorResponse(
                    statusCode = 400,
                    category = "PROTOCOL_ERROR",
                    message = error.message.orEmpty(),
                    deadline = deadline,
                )
            }

            else -> {
                errorResponse(
                    statusCode = 500,
                    category = "BRIDGE_INTERNAL_ERROR",
                    message = error.message ?: error::class.java.name,
                    error = error,
                    deadline = deadline,
                )
            }
        }

    private fun handleRequest(
        request: HttpRequest,
        admissionDeadline: MonotonicExecutionDeadline,
        processingDeadline: MonotonicExecutionDeadline,
    ): HttpResponse {
        var responseDeadline = admissionDeadline
        if (request.method != "POST") {
            return errorResponse(
                statusCode = 405,
                category = "PROTOCOL_ERROR",
                message = "Only POST requests are supported",
                deadline = admissionDeadline,
            )
        }
        return try {
            processingDeadline.ensureRemaining("parsing request body")
            val body = if (request.body.isBlank()) JSONObject() else JSONObject(request.body)
            val requestedMillis = body.timeoutMs(request.path)
            responseDeadline =
                MonotonicExecutionDeadline.start(
                    timeoutMs = requestedMillis,
                    nanoTime = nanoTime,
                )
            val operationDeadline =
                responseDeadline.narrowedTo(
                    timeoutMs = BridgeExecutionTimingPolicy.handlerTimeoutMillis(requestedMillis),
                )
            operationDeadline.ensureRemaining("admitting ${request.path}")
            if (request.path != "/health") {
                body.requireExpectedBridgeInstanceId()
            }
            val payload =
                when (request.path) {
                    "/health" -> {
                        health(operationDeadline)
                    }

                    "/await-idle" -> {
                        awaitIdle(body, operationDeadline)
                    }

                    "/observe" -> {
                        observeSelectors(body, operationDeadline)
                    }

                    "/snapshot" -> {
                        snapshot(operationDeadline)
                    }

                    "/tap-selector" -> {
                        tapSelector(body, operationDeadline)
                    }

                    "/scroll-to-selector" -> {
                        scrollToSelector(body, operationDeadline)
                    }

                    "/semantic-scroll" -> {
                        semanticScroll(body, operationDeadline)
                    }

                    "/set-text-selector" -> {
                        setTextSelector(body, operationDeadline)
                    }

                    "/set-focused-text" -> {
                        setFocusedText(body, operationDeadline)
                    }

                    "/runtime-start-barrier/status" -> {
                        requireStartBarrier().status(body, operationDeadline.remainingMillis("start barrier status"))
                    }

                    "/runtime-start-barrier/activate" -> {
                        requireStartBarrier().activate(body, operationDeadline.remainingMillis("start barrier activate"))
                    }

                    "/runtime-network/status" -> {
                        requireNetworkBinding().status(body, operationDeadline.remainingMillis("network status"))
                    }

                    "/runtime-network/register" -> {
                        requireNetworkBinding().register(body, operationDeadline.remainingMillis("network register"))
                    }

                    "/runtime-network/renew" -> {
                        requireNetworkBinding().renew(body, operationDeadline.remainingMillis("network renew"))
                    }

                    "/runtime-network/quiesce" -> {
                        requireNetworkBinding().quiesce(body, operationDeadline.remainingMillis("network quiesce"))
                    }

                    "/runtime-network/bind" -> {
                        requireNetworkBinding().bind(body, operationDeadline.remainingMillis("network bind"))
                    }

                    "/runtime-network/terminal-quiesce" -> {
                        requireNetworkBinding().terminalQuiesce(
                            body,
                            operationDeadline.remainingMillis("network terminal quiesce"),
                        )
                    }

                    "/runtime-network/restore" -> {
                        requireNetworkBinding().restore(body, operationDeadline.remainingMillis("network restore"))
                    }

                    "/shutdown" -> {
                        operationDeadline.ensureRemaining("requesting bridge shutdown")
                        JSONObject().put("status", "shutdownRequested")
                    }

                    else -> {
                        throw ScreenBridgeFailure(
                            statusCode = 404,
                            category = "PROTOCOL_ERROR",
                            message = "Unsupported endpoint: ${request.path}",
                        )
                    }
                }
            HttpResponse(
                statusCode = 200,
                body = responseEnvelope(payload),
                deadline = responseDeadline,
                closeBridgeAfterTransmission = request.path == "/shutdown",
            )
        } catch (error: ScreenBridgeFailure) {
            errorResponse(
                statusCode = error.statusCode,
                category = error.category,
                message = error.message,
                deadline = responseDeadline,
            )
        } catch (error: IllegalArgumentException) {
            errorResponse(
                statusCode = 400,
                category = "PROTOCOL_ERROR",
                message = error.message.orEmpty(),
                deadline = responseDeadline,
            )
        } catch (error: JSONException) {
            errorResponse(
                statusCode = 400,
                category = "PROTOCOL_ERROR",
                message = error.message.orEmpty(),
                deadline = responseDeadline,
            )
        } catch (error: Throwable) {
            errorResponse(
                statusCode = 500,
                category = "BRIDGE_INTERNAL_ERROR",
                message = error.message ?: error::class.java.name,
                error = error,
                deadline = responseDeadline,
            )
        }
    }

    private fun awaitIdle(
        request: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ): JSONObject {
        providerExecutor.invoke(deadline, "awaiting application idle") {
            provider.awaitIdle(deadline.remainingMillis("awaiting application idle provider"))
        }
        val response =
            JSONObject()
                .put("status", "idle")
        deadline.ensureRemaining("encoding idle response")
        return response
    }

    private fun observeSelectors(
        request: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ): JSONObject {
        val query = ScreenModelJsonCodec.run { request.toScreenObservationQuery() }
        val result =
            providerExecutor.invoke(deadline, "querying screen selectors") {
                provider.querySelectors(
                    query = query,
                    timeoutMs = deadline.remainingMillis("querying screen selectors provider"),
                )
            }
        val response =
            ScreenModelJsonCodec.queryResponse(
                config = config,
                result = result,
            )
        deadline.ensureRemaining("encoding observation response")
        return response
    }

    private fun snapshot(deadline: MonotonicExecutionDeadline): JSONObject {
        val model =
            providerExecutor.invoke(deadline, "capturing screen model snapshot") {
                provider.currentScreenModel(
                    deadline.remainingMillis("capturing screen model snapshot provider"),
                )
            }
        val response = ScreenModelJsonCodec.snapshotResponse(config, model)
        deadline.ensureRemaining("encoding screen model snapshot response")
        return response
    }

    private fun tapSelector(
        request: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ): JSONObject {
        val selector = ScreenModelJsonCodec.run { request.requiredSelector() }
        val result =
            providerExecutor.invoke(deadline, "tapping selector") {
                provider.tap(
                    selector = selector,
                    timeoutMs = deadline.remainingMillis("tapping selector provider"),
                )
            }
        val response =
            ScreenModelJsonCodec.run {
                result.toJson(config)
            }
        deadline.ensureRemaining("encoding tap response")
        return response
    }

    private fun scrollToSelector(
        request: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ): JSONObject {
        val selector = ScreenModelJsonCodec.run { request.requiredSelector() }
        val terminalVisibility = request.requiredTerminalVisibility()
        val gestureCap = request.gestureCap()
        if (
            ScreenModelCapability.SCROLL_TO_SELECTOR_GESTURE_CAP !in
            providerExecutor.invoke(deadline, "reading provider capabilities") {
                provider.capabilities
            }
        ) {
            throw ScreenBridgeFailure(
                category = "ACTION_UNAVAILABLE",
                message = "Current screen model provider does not advertise scrollToSelectorGestureCap",
            )
        }
        val result =
            providerExecutor.invoke(deadline, "scrolling to selector") {
                provider.scrollTo(
                    selector = selector,
                    terminalVisibility = terminalVisibility,
                    gestureCap = gestureCap,
                    timeoutMs = deadline.remainingMillis("scrolling to selector provider"),
                )
            }
        val response =
            ScreenModelJsonCodec.run {
                result.toJson(config)
            }
        deadline.ensureRemaining("encoding scroll response")
        return response
    }

    private fun semanticScroll(
        request: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ): JSONObject {
        if (
            ScreenModelCapability.SEMANTIC_SCROLL_CONDITION !in
            providerExecutor.invoke(deadline, "reading provider capabilities") {
                provider.capabilities
            }
        ) {
            throw ScreenBridgeFailure(
                category = "ACTION_UNAVAILABLE",
                message = "Current screen model provider does not advertise semanticScrollCondition",
            )
        }
        val condition = request.semanticScrollCondition()
        val terminalVisibility = request.requiredTerminalVisibility()
        val traversal = request.semanticTraversalPolicy()
        val result =
            providerExecutor.invoke(deadline, "performing semantic scroll") {
                provider.semanticScroll(
                    condition = condition,
                    terminalVisibility = terminalVisibility,
                    traversal = traversal,
                    timeoutMs = deadline.remainingMillis("performing semantic scroll provider"),
                )
            }
        val response =
            ScreenModelJsonCodec.run {
                result.toJson(config)
            }
        deadline.ensureRemaining("encoding semantic scroll response")
        return response
    }

    private fun JSONObject.gestureCap(): Int {
        require(!has("maxSwipes")) { "maxSwipes is not part of bridge protocol v9" }
        require(has("gestureCap")) { "gestureCap is required" }
        val value = get("gestureCap")
        if (value !is Int) {
            throw IllegalArgumentException("gestureCap must be integer")
        }
        return BridgeScrollBudget.requireSupported(value)
    }

    private fun JSONObject.semanticScrollCondition(): ScreenScrollCondition {
        val condition =
            optJSONObject("condition")
                ?: throw IllegalArgumentException("condition object is required")
        return when (condition.optString("kind")) {
            "selector" -> {
                ScreenScrollCondition.Selector(
                    selector = ScreenModelJsonCodec.run { condition.requiredSelector() },
                )
            }

            "texts" -> {
                val texts =
                    condition
                        .optJSONArray("texts")
                        ?.let { array -> List(array.length()) { index -> array.getString(index) } }
                        ?.filter(String::isNotBlank)
                        .orEmpty()
                val mode =
                    when (condition.optString("mode")) {
                        "all" -> ScreenTextConditionMode.ALL
                        "any" -> ScreenTextConditionMode.ANY
                        else -> throw IllegalArgumentException("condition mode must be all or any")
                    }
                val match =
                    when (condition.optString("match")) {
                        "exact" -> ScreenTextConditionMatch.EXACT
                        "contains" -> ScreenTextConditionMatch.CONTAINS
                        else -> throw IllegalArgumentException("condition match must be exact or contains")
                    }
                if (!condition.has("normalizeWhitespace")) {
                    throw IllegalArgumentException("condition normalizeWhitespace is required")
                }
                ScreenScrollCondition.Texts(
                    texts = texts,
                    mode = mode,
                    match = match,
                    normalizeWhitespace = condition.getBoolean("normalizeWhitespace"),
                )
            }

            else -> {
                throw IllegalArgumentException("condition kind must be selector or texts")
            }
        }
    }

    private fun JSONObject.requiredTerminalVisibility(): ScreenScrollTerminalVisibility {
        val visibility =
            optJSONObject("visibility")
                ?: throw IllegalArgumentException("visibility object is required")
        return when (visibility.optString("kind")) {
            "presented" -> ScreenScrollTerminalVisibility.PRESENTED

            "fullInteractionSafe" -> ScreenScrollTerminalVisibility.FULL_INTERACTION_SAFE

            else -> throw IllegalArgumentException(
                "visibility kind must be presented or fullInteractionSafe",
            )
        }
    }

    private fun JSONObject.semanticTraversalPolicy(): ScreenTraversalPolicy {
        val attemptTimeoutMs = positiveLong("attemptTimeoutMs")
        val containerSelector =
            optJSONObject("containerSelector")?.let { selector ->
                ScreenModelJsonCodec.run { selector.toScreenSelector() }
            }
        return ScreenTraversalPolicy(
            containerSelector = containerSelector,
            gestureCap = gestureCap(),
            attemptTimeoutMs = attemptTimeoutMs,
        )
    }

    private fun JSONObject.positiveLong(name: String): Long {
        val value = get(name)
        if (value !is Int && value !is Long) {
            throw IllegalArgumentException("$name must be integer")
        }
        return value.toLong().also { candidate ->
            require(candidate > 0) { "$name must be positive" }
        }
    }

    private fun setTextSelector(
        request: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ): JSONObject {
        val selector = ScreenModelJsonCodec.run { request.requiredSelector() }
        val text =
            request.opt("text") as? String
                ?: throw IllegalArgumentException("text must be string")
        val result =
            providerExecutor.invoke(deadline, "setting selector text") {
                provider.setText(
                    selector = selector,
                    text = text,
                    timeoutMs = deadline.remainingMillis("setting selector text provider"),
                )
            }
        val response =
            ScreenModelJsonCodec.run {
                result.toJson(config)
            }
        deadline.ensureRemaining("encoding set-text response")
        return response
    }

    private fun setFocusedText(
        request: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ): JSONObject {
        val text =
            request.opt("text") as? String
                ?: throw IllegalArgumentException("text must be string")
        val result =
            providerExecutor.invoke(deadline, "setting focused text") {
                provider.setFocusedText(
                    text = text,
                    timeoutMs = deadline.remainingMillis("setting focused text provider"),
                )
            }
        return ScreenModelJsonCodec.run { result.toJson(config) }
    }

    private fun requireNetworkBinding(): AppObserveNetworkBinding =
        config.networkBinding
            ?: throw ScreenBridgeFailure(
                category = "ACTION_UNAVAILABLE",
                message = "Application network binding adapter is not provided",
            )

    private fun requireStartBarrier(): AppObserveStartBarrier =
        config.startBarrier
            ?: throw ScreenBridgeFailure(
                category = "ACTION_UNAVAILABLE",
                message = "Application start barrier adapter is not provided",
            )

    private fun health(deadline: MonotonicExecutionDeadline): JSONObject {
        val capabilities =
            providerExecutor.invoke(deadline, "reading provider capabilities") {
                ScreenModelJsonCodec.capabilities(provider).apply {
                    if (config.networkBinding != null) put(NETWORK_BINDING_CAPABILITY)
                    if (config.startBarrier != null) put(START_BARRIER_CAPABILITY)
                }
            }
        val networkBinding =
            providerExecutor.invoke(deadline, "reading network binding health") {
                config.networkBinding?.health()
                    ?: JSONObject()
                        .put("ready", false)
                        .put("protocol", NETWORK_BINDING_CAPABILITY)
                        .put("maxSerializedMutationMs", JSONObject.NULL)
            }
        val startBarrier =
            providerExecutor.invoke(deadline, "reading start barrier health") {
                config.startBarrier?.health()
                    ?: JSONObject()
                        .put("ready", false)
                        .put("protocol", START_BARRIER_CAPABILITY)
                        .put("state", "closed")
            }
        return JSONObject()
            .put("bridgeVersion", config.bridgeVersion)
            .put("protocolVersion", config.protocolVersion)
            .put("backend", config.backendName)
            .put("modelLevel", MODEL_LEVEL)
            .put("scope", SCOPE_CURRENT_APP_PROCESS)
            .put("capabilities", capabilities)
            .put("failureCategories", ScreenModelJsonCodec.failureCategories())
            .put("processHealth", "healthy")
            .put("networkBinding", networkBinding)
            .put("startBarrier", startBarrier)
            .also { deadline.ensureRemaining("encoding health response") }
    }

    private fun JSONObject.timeoutMs(path: String): Long {
        if (!has("timeoutMs")) return BridgeExecutionTimingPolicy.defaultFor(path)
        val value = get("timeoutMs")
        if (value !is Int && value !is Long) {
            throw IllegalArgumentException("timeoutMs must be integer")
        }
        return (value as Number).toLong().also { timeout ->
            require(timeout in 1..BridgeExecutionTimingPolicy.timerCapacityMillis) {
                "timeoutMs must fit timer capacity"
            }
        }
    }

    private fun errorResponse(
        statusCode: Int,
        category: String,
        message: String,
        error: Throwable? = null,
        parameters: Map<String, String> = emptyMap(),
        deadline: MonotonicExecutionDeadline,
    ): HttpResponse =
        HttpResponse(
            statusCode = statusCode,
            body =
                responseEnvelope(
                    ScreenModelJsonCodec.errorResponse(
                        config = config,
                        modelLevel = MODEL_LEVEL,
                        category = category,
                        message = message,
                        error = error,
                        parameters = parameters,
                    ),
                ),
            deadline = deadline,
        )

    private fun readRequest(
        client: Socket,
        deadline: MonotonicExecutionDeadline,
    ): HttpRequest {
        val input = client.getInputStream()
        val headerBytes = readHeaderBytes(client, input, deadline)
        deadline.ensureRemaining("parsing HTTP headers")
        val headerText = String(headerBytes, StandardCharsets.UTF_8)
        val headerLines =
            headerText
                .replace("\r\n", "\n")
                .split("\n")
                .filter(String::isNotEmpty)
        val requestLine = headerLines.firstOrNull().orEmpty()
        val requestParts = requestLine.split(" ")
        require(requestParts.size >= 2) { "Malformed HTTP request line" }
        val headers = mutableMapOf<String, String>()
        headerLines.drop(1).forEach { line ->
            val separatorIndex = line.indexOf(":")
            if (separatorIndex > 0) {
                headers[line.substring(0, separatorIndex).trim().lowercase(Locale.US)] =
                    line.substring(separatorIndex + 1).trim()
            }
        }
        val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
        val body =
            if (contentLength > 0) {
                String(readExactBytes(client, input, contentLength, deadline), StandardCharsets.UTF_8)
            } else {
                ""
            }
        deadline.ensureRemaining("decoding HTTP body")
        return HttpRequest(
            method = requestParts[0],
            path = requestParts[1],
            body = body,
        )
    }

    private fun readHeaderBytes(
        client: Socket,
        input: InputStream,
        deadline: MonotonicExecutionDeadline,
    ): ByteArray {
        val bytes = ByteArrayOutputStream()
        var previous3 = -1
        var previous2 = -1
        var previous1 = -1
        while (true) {
            client.soTimeout =
                deadline
                    .remainingMillis("reading HTTP headers")
                    .coerceAtMost(Int.MAX_VALUE.toLong())
                    .toInt()
            val current =
                try {
                    input.read()
                } catch (_: SocketTimeoutException) {
                    throw deadline.timeoutFailure("reading HTTP headers")
                }
            deadline.ensureRemaining("reading HTTP headers")
            require(current != -1) { "HTTP request closed before headers" }
            bytes.write(current)
            require(bytes.size() <= MAX_HEADER_BYTES) { "HTTP headers are too large" }
            if (previous3 == '\r'.code &&
                previous2 == '\n'.code &&
                previous1 == '\r'.code &&
                current == '\n'.code
            ) {
                return bytes.toByteArray()
            }
            previous3 = previous2
            previous2 = previous1
            previous1 = current
        }
    }

    private fun readExactBytes(
        client: Socket,
        input: InputStream,
        size: Int,
        deadline: MonotonicExecutionDeadline,
    ): ByteArray {
        require(size <= MAX_BODY_BYTES) { "HTTP body is too large" }
        val body = ByteArray(size)
        var offset = 0
        while (offset < size) {
            client.soTimeout =
                deadline
                    .remainingMillis("reading HTTP body")
                    .coerceAtMost(Int.MAX_VALUE.toLong())
                    .toInt()
            val read =
                try {
                    input.read(body, offset, size - offset)
                } catch (_: SocketTimeoutException) {
                    throw deadline.timeoutFailure("reading HTTP body")
                }
            deadline.ensureRemaining("reading HTTP body")
            require(read != -1) { "HTTP request closed before body was fully read" }
            offset += read
        }
        return body
    }

    /**
     * One response boundary owns the process identity. It deliberately wraps successful and
     * failed endpoint payloads alike, so a Runner can reason about a restart before status.
     */
    private fun responseEnvelope(payload: JSONObject): JSONObject =
        payload
            .put("backend", config.backendName)
            .put("modelLevel", MODEL_LEVEL)
            .put("scope", SCOPE_CURRENT_APP_PROCESS)
            .put("bridgeInstanceId", bridgeInstanceId)

    private fun JSONObject.requireExpectedBridgeInstanceId() {
        if (!has("expectedBridgeInstanceId")) {
            throw IllegalArgumentException("expectedBridgeInstanceId is required")
        }
        val expected =
            get("expectedBridgeInstanceId") as? String
                ?: throw IllegalArgumentException("expectedBridgeInstanceId must be string")
        if (!BRIDGE_INSTANCE_ID_PATTERN.matches(expected)) {
            throw IllegalArgumentException(
                "expectedBridgeInstanceId must be 32 lowercase hexadecimal characters",
            )
        }
        if (expected != bridgeInstanceId) {
            throw ScreenBridgeFailure(
                statusCode = 409,
                category = "BRIDGE_INSTANCE_MISMATCH",
                message = "expectedBridgeInstanceId does not match current bridge instance",
            )
        }
    }

    private data class HttpRequest(
        val method: String,
        val path: String,
        val body: String,
    )

    private data class HttpResponse(
        val statusCode: Int,
        val body: JSONObject,
        val deadline: MonotonicExecutionDeadline,
        val closeBridgeAfterTransmission: Boolean = false,
    )

    private enum class BridgeLifecycle {
        OPEN,
        CLOSING,
        CLOSED,
    }

    private companion object {
        const val TAG = "AppObserveBridge"
        const val MODEL_LEVEL = "composeSemantics"
        const val SCOPE_CURRENT_APP_PROCESS = "currentAppProcess"
        const val NETWORK_BINDING_CAPABILITY = "run-scoped-application-network-binding-v1"
        const val START_BARRIER_CAPABILITY = "run-scoped-application-start-barrier-v1"
        const val MAX_HEADER_BYTES = 16 * 1024
        const val MAX_BODY_BYTES = 1024 * 1024
        val BRIDGE_INSTANCE_ID_PATTERN = Regex("[0-9a-f]{32}")
    }
}
