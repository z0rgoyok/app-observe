package dev.appobserve.junit.bridge

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import dev.appobserve.junit.waitFor
import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class EmbeddedBridgeClientTest {
    private lateinit var server: HttpServer
    private lateinit var client: EmbeddedBridgeClient

    @BeforeTest
    fun setUp() {
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/health") { exchange -> respond(exchange, HEALTH) }
        server.createContext("/observe") { exchange -> respond(exchange, OBSERVE) }
        server.createContext("/snapshot") { exchange -> respond(exchange, SNAPSHOT) }
        server.createContext("/tap-selector") { exchange -> respond(exchange, ACTION) }
        server.createContext("/scroll-to-selector") { exchange -> respond(exchange, SCROLL) }
        server.start()
        client = EmbeddedBridgeClient("http://127.0.0.1:${server.address.port}")
    }

    @AfterTest
    fun tearDown() {
        server.stop(0)
    }

    @Test
    fun `waits for ui condition and performs bridge actions`() {
        val health = client.waitHealth()
        assertEquals("bridge-1", health.bridgeInstanceId)
        assertEquals("18", health.protocolVersion)

        val observation = waitFor(client.text("Экспресс-доставка", ConditionOptions(visible = true)))
        assertEquals("Экспресс-доставка", observation.nodes.single().text)

        val tap = client.tap(Selector.testTag("checkoutButton"))
        assertEquals("success", tap.status)
        assertEquals(1, tap.matchedCount)

        val scroll = client.scrollToSelector(Selector.testTag("paymentMethodBlock"))
        assertEquals(1, scroll.scrollBudget.performedSwipes)
        assertTrue(client.snapshot().root?.text == "Оформление заказа")
    }

    private fun respond(
        exchange: HttpExchange,
        body: String,
    ) {
        val bytes = body.toByteArray(StandardCharsets.UTF_8)
        exchange.responseHeaders.add("Content-Type", "application/json")
        exchange.sendResponseHeaders(200, bytes.size.toLong())
        exchange.responseBody.use { it.write(bytes) }
    }

    private companion object {
        const val HEALTH =
            """{"bridgeInstanceId":"bridge-1","protocolVersion":"18","backend":"test",""" +
                """"modelLevel":"full","scope":"app","capabilities":[]}"""
        const val OBSERVE = """{"projections":[{"nodes":[{"text":"Экспресс-доставка","visible":true,"children":[]}]}]}"""
        const val SNAPSHOT =
            """{"snapshot":{"screenId":"checkout","source":"test","capturedAtEpochMs":1,""" +
                """"root":{"text":"Оформление заказа","visible":true,"children":[]}}}"""
        const val ACTION = """{"status":"success","attempts":1,"matchedCount":1,"screenId":"checkout","stopReason":null}"""
        const val SCROLL =
            """{"status":"success","attempts":1,"matchedCount":1,"screenId":"checkout",""" +
                """"stopReason":null,"scrollBudget":{"requestedGestureCap":8,""" +
                """"appliedGestureCap":1,"performedSwipes":1}}"""
    }
}
