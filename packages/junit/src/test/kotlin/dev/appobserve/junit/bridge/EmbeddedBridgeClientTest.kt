package dev.appobserve.junit.bridge

import dev.appobserve.junit.testing.EmbeddedBridgeTestServer
import dev.appobserve.junit.waitFor
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class EmbeddedBridgeClientTest {
    private lateinit var fixture: EmbeddedBridgeTestServer
    private lateinit var client: EmbeddedBridgeClient

    @BeforeTest
    fun setUp() {
        fixture = EmbeddedBridgeTestServer()
        client = fixture.client
    }

    @AfterTest
    fun tearDown() {
        fixture.close()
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

        val scroll = client.scrollToSelector(Selector.testTag("paymentMethodBlock"), ScrollOptions())
        assertEquals(1, scroll.scrollBudget.performedSwipes)
        assertTrue(client.snapshot().root?.text == "Оформление заказа")
    }
}
