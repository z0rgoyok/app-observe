package dev.appobserve.bridge.android

import org.json.JSONObject
import java.io.Closeable
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Future

internal class DeadlineBoundHttpResponseTransmitter(
    private val executor: ExecutorService =
        BridgeBoundedExecutorPolicy.responseExecutor(),
) : Closeable {
    private val activeSockets = ConcurrentHashMap.newKeySet<Socket>()

    fun transmit(
        socket: Socket,
        statusCode: Int,
        body: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ) {
        activeSockets += socket
        val future =
            try {
                executor.submit<Unit> {
                    transmitNow(
                        socket = socket,
                        statusCode = statusCode,
                        body = body,
                        deadline = deadline,
                    )
                }
            } catch (error: Throwable) {
                activeSockets -= socket
                abort(socket)
                throw error
            }
        try {
            awaitFuture(
                future = future,
                deadline = deadline,
                phase = "transmitting HTTP response",
            )
        } catch (error: Throwable) {
            abort(socket)
            future.cancel(true)
            throw error
        } finally {
            activeSockets -= socket
        }
    }

    override fun close() {
        activeSockets.forEach(::abort)
        executor.shutdownNow()
    }

    private fun transmitNow(
        socket: Socket,
        statusCode: Int,
        body: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ) {
        try {
            val response =
                encodeResponse(
                    statusCode = statusCode,
                    body = body,
                    deadline = deadline,
                )
            val output = socket.getOutputStream()
            deadline.ensureRemaining("writing HTTP response headers")
            output.write(response.headers)
            deadline.ensureRemaining("writing HTTP response body")
            output.write(response.body)
            deadline.ensureRemaining("flushing HTTP response")
            output.flush()
            deadline.ensureRemaining("closing HTTP response")
            socket.close()
            deadline.ensureRemaining("completing HTTP response")
        } catch (error: Throwable) {
            abort(socket)
            throw error
        }
    }

    private fun encodeResponse(
        statusCode: Int,
        body: JSONObject,
        deadline: MonotonicExecutionDeadline,
    ): EncodedHttpResponse {
        deadline.ensureRemaining("encoding HTTP response")
        val primaryBody =
            try {
                BridgePayloadShapePolicy.requireJsonShape(body)
                deadline.ensureRemaining("encoding bounded HTTP response")
                body.toString().toByteArray(StandardCharsets.UTF_8)
            } catch (error: ScreenBridgeFailure) {
                if (error.category != "BRIDGE_INTERNAL_ERROR") {
                    throw error
                }
                return encodedResponse(statusCode = 500, body = oversizedResponseBody(body))
            }
        deadline.ensureRemaining("validating encoded HTTP response")
        if (primaryBody.size <= BridgePayloadSizePolicy.maximumSerializedResponseBytes) {
            return encodedResponse(statusCode, primaryBody)
        }
        return encodedResponse(statusCode = 500, body = oversizedResponseBody(body))
    }

    /** Fallbacks keep the envelope, otherwise a client could mistake an oversized response for a restart. */
    private fun oversizedResponseBody(primary: JSONObject): ByteArray =
        JSONObject()
            .put(
                "error",
                JSONObject()
                    .put("category", "BRIDGE_INTERNAL_ERROR")
                    .put(
                        "message",
                        "Serialized bridge response exceeds " +
                            "${BridgePayloadSizePolicy.maximumSerializedResponseBytes} bytes",
                    ).put(
                        "parameters",
                        JSONObject().put(
                            "payloadPolicyReason",
                            AppObserveBridgePayloadPolicyReason.serializedResponseBytes,
                        ),
                    ),
            ).apply {
                ENVELOPE_FIELDS.forEach { field ->
                    primary.opt(field)?.let { value -> put(field, value) }
                }
            }.toString()
            .toByteArray(StandardCharsets.UTF_8)
            .also { fallbackBody ->
                check(fallbackBody.size <= BridgePayloadSizePolicy.maximumSerializedResponseBytes)
            }

    private fun encodedResponse(
        statusCode: Int,
        body: ByteArray,
    ): EncodedHttpResponse {
        val statusText =
            when (statusCode) {
                200 -> "OK"
                400 -> "Bad Request"
                404 -> "Not Found"
                405 -> "Method Not Allowed"
                409 -> "Conflict"
                else -> "Internal Server Error"
            }
        val headers =
            buildString {
                append("HTTP/1.1 ")
                append(statusCode)
                append(" ")
                append(statusText)
                append("\r\n")
                append("Content-Type: application/json\r\n")
                append("Content-Length: ")
                append(body.size)
                append("\r\n")
                append("Connection: close\r\n")
                append("\r\n")
            }.toByteArray(StandardCharsets.UTF_8)
        return EncodedHttpResponse(headers = headers, body = body)
    }

    private fun <T> awaitFuture(
        future: Future<T>,
        deadline: MonotonicExecutionDeadline,
        phase: String,
    ): T =
        future.awaitWithinDeadline(
            remainingMillis = deadline.remainingMillis(phase),
            timeoutFailure = { deadline.timeoutFailure(phase) },
        )

    private fun abort(socket: Socket) {
        runCatching { socket.close() }
    }

    private data class EncodedHttpResponse(
        val headers: ByteArray,
        val body: ByteArray,
    )

    private companion object {
        val ENVELOPE_FIELDS = listOf("backend", "modelLevel", "scope", "bridgeInstanceId")
    }
}
