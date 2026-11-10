package dev.appobserve.junit.android

import dev.appobserve.junit.ScenarioCleanupStep
import dev.appobserve.junit.ScenarioContext
import dev.appobserve.junit.ScenarioDefinition
import dev.appobserve.junit.ScenarioStage
import dev.appobserve.junit.ScenarioStep
import dev.appobserve.junit.bridge.BridgeHealth
import dev.appobserve.junit.bridge.LiveAndroidBridge
import dev.appobserve.junit.bridge.LiveAndroidUi
import dev.appobserve.junit.bridge.ScreenModel
import dev.appobserve.junit.bridge.UiNode
import dev.appobserve.junit.cleanupStep
import dev.appobserve.junit.scenarioStep
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.nio.file.Path
import java.time.Duration

data class LiveProxyRoute(
    val host: String,
    val port: Int,
)

data class LiveAndroidScenarioOptions(
    val id: String = "live-android-smoke",
    val apkPath: Path,
    val target: AndroidAppTarget,
    val devicePort: Int,
    val localPort: Int,
    val proxy: LiveProxyRoute? = null,
    val permissions: List<String> = emptyList(),
    val prepareAppData: ((LiveAndroidApp, ScenarioContext) -> Unit)? = null,
    val driveUi: ((LiveAndroidUi, ScenarioContext) -> Unit)? = null,
    val assertNetwork: ((ScenarioContext) -> Unit)? = null,
    val device: AndroidDeviceRuntime,
    val bridge: LiveAndroidBridge,
    val processTimeout: Duration = Duration.ofSeconds(30),
    val bridgeHealthTimeout: Duration = Duration.ofSeconds(30),
    val bridgeHealthAttempts: Int = 1,
)

fun liveAndroidScenario(options: LiveAndroidScenarioOptions): ScenarioDefinition {
    var pid: String? = null
    val steps = mutableListOf<ScenarioStep>()
    steps +=
        scenarioStep(
            id = "android.prepare",
            description = "Prepare Android device and app",
            stage = ScenarioStage.PREPARE,
        ) { context ->
            options.device.ensureDeviceReady(Duration.ofSeconds(30))
            options.device.installApk(options.apkPath, options.target)
            options.device.clearData(options.target.packageName)
            options.device.forceStop(options.target.packageName)
            options.permissions.forEach { permission ->
                options.device.grantPermission(options.target.packageName, permission)
            }
            options.prepareAppData?.let { prepare ->
                options.device.launch(options.target)
                options.device.waitForProcess(options.target.packageName, options.processTimeout)
                options.device.forceStop(options.target.packageName)
                prepare(options.device, context)
            }
            options.device.setAnimationsEnabled(false)
            options.device.putGlobalSetting("app_observe_bridge_enabled", "1")
            options.proxy?.let { proxy ->
                options.device.setHttpProxy(proxy.host, proxy.port)
            }
            options.device.launch(options.target)
            pid = options.device.waitForProcess(options.target.packageName, options.processTimeout)
            options.device.forward(options.localPort, options.devicePort)
            context.evidence.captureJson(
                name = "android-process.json",
                value =
                    buildJsonObject {
                        put("packageName", options.target.packageName)
                        put("activity", options.target.activity)
                        put("pid", pid)
                        put("localPort", options.localPort)
                        put("devicePort", options.devicePort)
                    },
            )
        }
    steps +=
        scenarioStep(
            id = "bridge.health",
            description = "Wait for the embedded bridge",
            stage = ScenarioStage.OBSERVE,
        ) { context ->
            val health = waitForBridgeWithRetry(options)
            context.evidence.captureJson("bridge-health.json", health.toJson())
        }
    options.driveUi?.let { drive ->
        steps +=
            scenarioStep(
                id = "ui.drive",
                description = "Drive the application to the target state",
                stage = ScenarioStage.ACTION,
                run = { context -> drive(options.bridge, context) },
            )
    }
    steps +=
        scenarioStep(
            id = "bridge.snapshot",
            description = "Capture the current screen model",
            stage = ScenarioStage.OBSERVE,
        ) { context ->
            val snapshot = options.bridge.snapshot()
            checkNotNull(snapshot.root) { "bridge returned an empty screen model" }
            context.evidence.captureJson("bridge-snapshot.json", snapshot.toJson())
        }
    options.assertNetwork?.let { assertNetwork ->
        steps +=
            scenarioStep(
                id = "network.assert",
                description = "Assert observed application traffic",
                stage = ScenarioStage.NETWORK,
                run = assertNetwork,
            )
    }
    return ScenarioDefinition(
        id = options.id,
        steps = steps,
        cleanup =
            listOf(
                cleanupStep(
                    id = "android.cleanup",
                    description = "Remove device resources",
                ) {
                    val failures = options.device.cleanup(options.target)
                    check(failures.isEmpty()) {
                        "Android cleanup reported ${failures.size} failure(s): ${failures.joinToString("; ")}"
                    }
                },
                restoreDeviceCleanup(options),
            ),
    )
}

private fun waitForBridgeWithRetry(options: LiveAndroidScenarioOptions): BridgeHealth {
    var lastError: Throwable? = null
    repeat(options.bridgeHealthAttempts.coerceAtLeast(1)) { attempt ->
        try {
            return options.bridge.waitHealth(options.bridgeHealthTimeout)
        } catch (error: Throwable) {
            lastError = error
            if (attempt + 1 >= options.bridgeHealthAttempts.coerceAtLeast(1)) return@repeat
            options.device.forceStop(options.target.packageName)
            options.device.launch(options.target)
            options.device.waitForProcess(options.target.packageName, options.processTimeout)
        }
    }
    throw checkNotNull(lastError)
}

private fun restoreDeviceCleanup(options: LiveAndroidScenarioOptions): ScenarioCleanupStep =
    cleanupStep(
        id = "android.restore-settings",
        description = "Restore device settings",
    ) {
        val failures = mutableListOf<Throwable>()
        runCatching { options.device.putGlobalSetting("app_observe_bridge_enabled", "0") }
            .onFailure(failures::add)
        runCatching { options.device.clearHttpProxy() }
            .onFailure(failures::add)
        runCatching { options.device.setAnimationsEnabled(true) }
            .onFailure(failures::add)
        if (failures.isNotEmpty()) {
            throw IllegalStateException(
                "device setting cleanup failed: ${failures.joinToString("; ") { it.message.orEmpty() }}",
            )
        }
    }

private fun BridgeHealth.toJson(): JsonObject =
    buildJsonObject {
        put("bridgeInstanceId", bridgeInstanceId)
        put("protocolVersion", protocolVersion)
        put("capabilities", JsonArray(capabilities.map(::JsonPrimitive)))
    }

private fun ScreenModel.toJson(): JsonObject =
    buildJsonObject {
        put("screenId", screenId)
        put("source", source)
        put("capturedAtEpochMs", capturedAtEpochMs)
        put("root", root?.toJson() ?: JsonNull)
    }

private fun UiNode.toJson(): JsonObject =
    buildJsonObject {
        put("stableId", stableId)
        put("testTag", testTag)
        put("accessibilityId", accessibilityId)
        put("text", text)
        put("contentDescription", contentDescription)
        put("role", role)
        put("visible", visible)
        put("scrollable", scrollable)
        put("clickable", clickable)
        put("enabled", enabled)
        put("children", JsonArray(children.map(UiNode::toJson)))
    }
