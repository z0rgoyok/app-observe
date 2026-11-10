package dev.appobserve.junit.testing

import dev.appobserve.junit.bridge.EmbeddedBridgeClient

/** Готовый bridge double для unit-тестов клиента. */
class EmbeddedBridgeTestServer : AutoCloseable {
    private val delegate =
        ScriptedBridgeServer { path, _ ->
            when (path) {
                "/health" -> HEALTH
                "/observe" -> OBSERVE
                "/snapshot" -> SNAPSHOT
                "/tap-selector" -> ACTION
                "/scroll-to-selector" -> SCROLL
                else -> null
            }
        }

    val client: EmbeddedBridgeClient
        get() = delegate.client

    override fun close() {
        delegate.close()
    }

    private companion object {
        const val HEALTH =
            """{"bridgeInstanceId":"bridge-1","protocolVersion":"18","backend":"test",""" +
                """"modelLevel":"full","scope":"app","capabilities":[]}"""
        const val OBSERVE =
            """{"projections":[{"nodes":[{"text":"Экспресс-доставка","visible":true,"children":[]}]}]}"""
        const val SNAPSHOT =
            """{"snapshot":{"screenId":"checkout","source":"test","capturedAtEpochMs":1,""" +
                """"root":{"text":"Оформление заказа","visible":true,"children":[]}}}"""
        const val ACTION =
            """{"status":"success","attempts":1,"matchedCount":1,"screenId":"checkout","stopReason":null}"""
        const val SCROLL =
            """{"status":"success","attempts":1,"matchedCount":1,"screenId":"checkout",""" +
                """"stopReason":null,"scrollBudget":{"requestedGestureCap":8,""" +
                """"appliedGestureCap":1,"performedSwipes":1}}"""
    }
}
