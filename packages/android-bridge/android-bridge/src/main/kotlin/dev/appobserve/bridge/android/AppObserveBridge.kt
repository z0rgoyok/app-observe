package dev.appobserve.bridge.android

import android.app.Application
import java.io.Closeable

/** Public entry point for hosts that need to start the bridge without the manifest provider. */
object AppObserveBridge {
    fun start(
        application: Application,
        config: AppObserveBridgeConfig = AppObserveBridgeConfig(),
    ): Closeable =
        AppObserveBridgeServer(
            context = application,
            config =
                AppObserveBridgeServerConfig(
                    host = config.host,
                    port = config.port,
                    bridgeVersion = config.bridgeVersion,
                    networkBinding = config.networkBinding,
                    startBarrier = config.startBarrier,
                ),
            provider = AndroidComposeScreenModelProvider(application),
        ).start()
}

data class AppObserveBridgeConfig(
    val host: String = "127.0.0.1",
    val port: Int = 8798,
    val bridgeVersion: String = "0.1.0",
    val networkBinding: AppObserveNetworkBinding? = null,
    val startBarrier: AppObserveStartBarrier? = null,
)
