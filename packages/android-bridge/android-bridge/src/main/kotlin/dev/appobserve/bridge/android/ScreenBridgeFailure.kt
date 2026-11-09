package dev.appobserve.bridge.android

class ScreenBridgeFailure(
    val statusCode: Int = 409,
    val category: String,
    override val message: String,
    val parameters: Map<String, String> = emptyMap(),
) : RuntimeException(message)
