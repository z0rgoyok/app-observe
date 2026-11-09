package dev.appobserve.bridge.android

import org.json.JSONObject
import java.io.OutputStream
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.nanoseconds

class DeadlineBoundHttpResponseTransmitterTest {
    @Test
    fun `non reading client is aborted inside the same admission deadline`() {
        val socket = NonReadingClientSocket()
        val deadline = MonotonicExecutionDeadline.start(timeoutMs = 100)
        val startedAt = System.nanoTime()

        DeadlineBoundHttpResponseTransmitter().use { transmitter ->
            val error =
                assertFailsWith<ScreenBridgeFailure> {
                    transmitter.transmit(
                        socket = socket,
                        statusCode = 200,
                        body = JSONObject().put("payload", "x".repeat(64 * 1_024)),
                        deadline = deadline,
                    )
                }

            assertEquals("OPERATION_TIMEOUT", error.category)
        }

        assertTrue(socket.writeStarted.await(1, TimeUnit.SECONDS))
        assertTrue(socket.isClosed)
        assertTrue((System.nanoTime() - startedAt).nanoseconds.inWholeMilliseconds < 1_000)
    }

    @Test
    fun `oversized serialized response is replaced before primary bytes are written`() {
        val socket = RecordingSocket()
        val deadline = MonotonicExecutionDeadline.start(timeoutMs = 1_000)

        DeadlineBoundHttpResponseTransmitter().use { transmitter ->
            transmitter.transmit(
                socket = socket,
                statusCode = 200,
                body =
                    JSONObject().put(
                        "payload",
                        "x".repeat(BridgePayloadSizePolicy.maximumSerializedResponseBytes),
                    ),
                deadline = deadline,
            )
        }

        val raw = socket.output.toString(Charsets.UTF_8.name())
        assertTrue(raw.startsWith("HTTP/1.1 500 Internal Server Error"))
        assertTrue(raw.length < BridgePayloadSizePolicy.maximumSerializedResponseBytes)
        assertTrue(!raw.contains("x".repeat(1_024)))
    }

    @Test
    fun `unsupported response value is rejected before JSON encoding`() {
        val socket = RecordingSocket()
        val deadline = MonotonicExecutionDeadline.start(timeoutMs = 1_000)
        val explosive = ExplosiveJsonValue()

        DeadlineBoundHttpResponseTransmitter().use { transmitter ->
            transmitter.transmit(
                socket = socket,
                statusCode = 200,
                body = JSONObject().put("payload", explosive),
                deadline = deadline,
            )
        }

        val raw = socket.output.toString(Charsets.UTF_8.name())
        assertTrue(!explosive.toStringCalled)
        assertTrue(raw.startsWith("HTTP/1.1 500 Internal Server Error"))
    }

    private class NonReadingClientSocket : Socket() {
        val writeStarted = CountDownLatch(1)
        private val released = CountDownLatch(1)
        private val blockingOutput =
            object : OutputStream() {
                override fun write(value: Int) {
                    block()
                }

                override fun write(
                    bytes: ByteArray,
                    offset: Int,
                    length: Int,
                ) {
                    block()
                }

                private fun block() {
                    writeStarted.countDown()
                    released.await()
                }
            }

        override fun getOutputStream(): OutputStream = blockingOutput

        override fun close() {
            released.countDown()
            super.close()
        }
    }

    private class RecordingSocket : Socket() {
        val output = java.io.ByteArrayOutputStream()

        override fun getOutputStream(): OutputStream = output
    }

    private class ExplosiveJsonValue {
        var toStringCalled = false

        override fun toString(): String {
            toStringCalled = true
            error("JSONObject.toString must not inspect unsupported response values")
        }
    }
}
