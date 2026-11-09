package dev.appobserve.bridge.android

import org.json.JSONObject

/**
 * Optional application seam for run-scoped network activation.
 *
 * The bridge owns route validation, deadlines and response envelopes. The application adapter
 * owns the actual HTTP stack, route mutation and restore behaviour.
 */
interface AppObserveNetworkBinding {
    fun health(): JSONObject

    fun status(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject

    fun register(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject

    fun renew(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject

    fun quiesce(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject

    fun bind(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject

    fun terminalQuiesce(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject

    fun restore(
        request: JSONObject,
        timeoutMs: Long,
    ): JSONObject
}
