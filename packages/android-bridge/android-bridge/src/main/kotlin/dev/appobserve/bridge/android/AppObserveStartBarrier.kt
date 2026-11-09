package dev.appobserve.bridge.android

import org.json.JSONObject

/**
 * Optional application seam that holds startup until the exact run is activated.
 */
interface AppObserveStartBarrier {
    fun health(): JSONObject

    fun status(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject

    fun activate(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject
}
