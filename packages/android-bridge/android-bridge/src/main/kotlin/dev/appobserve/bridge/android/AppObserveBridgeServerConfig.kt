package dev.appobserve.bridge.android

data class AppObserveBridgeServerConfig(
    val host: String = "127.0.0.1",
    val port: Int,
    val backendName: String = "app-observe-android-bridge",
    val bridgeVersion: String = "0.1.0",
    val protocolVersion: String = AppObserveBridgeContract.protocolVersion,
    val networkBinding: AppObserveNetworkBinding? = null,
    val startBarrier: AppObserveStartBarrier? = null,
)
