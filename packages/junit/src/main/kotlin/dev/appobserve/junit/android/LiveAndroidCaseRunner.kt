package dev.appobserve.junit.android

import dev.appobserve.junit.DirectoryArtifactStore
import dev.appobserve.junit.ScenarioContext
import dev.appobserve.junit.ScenarioRunException
import dev.appobserve.junit.ScenarioRunResult
import dev.appobserve.junit.bridge.EmbeddedBridgeClient
import dev.appobserve.junit.bridge.LiveAndroidUi
import dev.appobserve.junit.runScenario
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.time.Duration
import kotlin.io.path.createDirectories
import kotlin.io.path.writeText

data class LiveAndroidCaseConfig(
    val id: String = "live-android-case",
    val apkPath: Path,
    val target: AndroidAppTarget,
    val serial: String,
    val bridgePort: Int,
    val proxy: LocalProxyOptions? = null,
    val proxyScenarioPath: String? = null,
    val proxyHost: String = "10.0.2.2",
    val permissions: List<String> = emptyList(),
    val processTimeout: Duration = Duration.ofMinutes(2),
    val bridgeHealthTimeout: Duration = Duration.ofSeconds(45),
    val bridgeHealthAttempts: Int = 2,
)

data class LiveAndroidAppProfile(
    val target: AndroidAppTarget,
    val permissions: List<String> = emptyList(),
)

data class LiveAndroidCaseHooks(
    val prepareAppData: ((LiveAndroidApp, ScenarioContext) -> Unit)? = null,
    val driveUi: ((LiveAndroidUi, ScenarioContext) -> Unit)? = null,
    val assertNetwork: ((ScenarioContext) -> Unit)? = null,
)

class LiveAndroidCaseRunner(
    private val adbPath: String = "adb",
) {
    fun run(
        runId: String,
        artifacts: Path,
        config: LiveAndroidCaseConfig,
        hooks: LiveAndroidCaseHooks,
    ): ScenarioRunResult {
        val artifactDirectory = artifacts.resolve(runId).createDirectories()
        val device = AndroidDeviceRuntime(adbPath = adbPath, serial = config.serial)
        val bridge =
            EmbeddedBridgeClient(
                baseUrl = "http://127.0.0.1:${config.bridgePort}",
                requestTimeoutMs = Duration.ofSeconds(30).toMillis(),
            )
        val proxy = config.proxy?.let(::LocalProxyRuntime)
        if (proxy != null) {
            proxy.enableScenario(checkNotNull(config.proxyScenarioPath))
        }
        return try {
            runScenario(
                definition = liveAndroidScenario(config.toScenarioOptions(device, bridge, hooks)),
                artifacts = DirectoryArtifactStore(artifacts),
                runId = runId,
            )
        } catch (error: Throwable) {
            config.proxy?.journalPath?.let { copyJournal(it, artifactDirectory) }
            captureFailure(device, config.target, artifactDirectory, error)
            throw error
        } finally {
            proxy?.close()
        }
    }
}

fun runLiveAndroidCaseFromEnvironment(
    environment: Map<String, String>,
    runId: String,
    app: LiveAndroidAppProfile,
    hooks: LiveAndroidCaseHooks,
): ScenarioRunResult {
    val config = liveAndroidCaseConfigFromEnvironment(environment, app)
    return LiveAndroidCaseRunner(environment["APP_OBSERVE_ADB_PATH"] ?: "adb").run(
        runId = runId,
        artifacts = environment.requiredPath("APP_OBSERVE_ARTIFACT_ROOT"),
        config = config,
        hooks = hooks,
    )
}

internal fun liveAndroidCaseConfigFromEnvironment(
    environment: Map<String, String>,
    app: LiveAndroidAppProfile,
): LiveAndroidCaseConfig {
    val proxy = environment.proxyConfig()
    return LiveAndroidCaseConfig(
        id = environment["APP_OBSERVE_CASE_ID"] ?: "live-android-case",
        apkPath = environment.requiredPath("APP_OBSERVE_APK_PATH"),
        target = app.target,
        serial = environment.required("APP_OBSERVE_ADB_SERIAL"),
        bridgePort = environment.intValue("APP_OBSERVE_BRIDGE_PORT", 8_798),
        proxy = proxy?.options,
        proxyScenarioPath = proxy?.scenarioPath,
        proxyHost = environment["APP_OBSERVE_PROXY_HOST"] ?: "10.0.2.2",
        permissions = app.permissions,
        processTimeout = Duration.ofMinutes(2),
        bridgeHealthTimeout = Duration.ofSeconds(45),
        bridgeHealthAttempts = 2,
    )
}

private fun LiveAndroidCaseConfig.toScenarioOptions(
    device: AndroidDeviceRuntime,
    bridge: EmbeddedBridgeClient,
    hooks: LiveAndroidCaseHooks,
): LiveAndroidScenarioOptions =
    LiveAndroidScenarioOptions(
        id = id,
        apkPath = apkPath,
        target = target,
        devicePort = bridgePort,
        localPort = bridgePort,
        proxy = proxy?.let { LiveProxyRoute(proxyHost, it.port) },
        permissions = permissions,
        prepareAppData = hooks.prepareAppData,
        driveUi = hooks.driveUi,
        assertNetwork = hooks.assertNetwork,
        device = device,
        bridge = bridge,
        processTimeout = processTimeout,
        bridgeHealthTimeout = bridgeHealthTimeout,
        bridgeHealthAttempts = bridgeHealthAttempts,
    )

private fun copyJournal(
    journalPath: Path,
    artifactDirectory: Path,
) {
    runCatching {
        Files.copy(
            journalPath,
            artifactDirectory.resolve("network-journal.jsonl"),
            StandardCopyOption.REPLACE_EXISTING,
        )
    }
}

private fun captureFailure(
    device: AndroidDeviceRuntime,
    target: AndroidAppTarget,
    artifactDirectory: Path,
    error: Throwable,
) {
    runCatching {
        Files.write(
            artifactDirectory.resolve("failure-screen.png"),
            device.runAdbBytes(listOf("exec-out", "screencap", "-p")),
        )
    }
    runCatching {
        device
            .runAdb(listOf("shell", "uiautomator", "dump", "/sdcard/failure.xml"))
            .requireSuccess("uiautomator dump")
        Files.write(
            artifactDirectory.resolve("failure-ui.xml"),
            device.runAdbBytes(listOf("exec-out", "cat", "/sdcard/failure.xml")),
        )
    }
    artifactDirectory.resolve("failure.txt").writeText(
        "${error::class.simpleName}: ${error.message}\n" +
            if (error is ScenarioRunException) {
                error.result.steps.joinToString("\n") { step ->
                    "${step.status} ${step.id}: ${step.failure?.message.orEmpty()}"
                }
            } else {
                ""
            },
    )
}

private fun CommandResult.requireSuccess(operation: String) {
    check(exitCode == 0) { "$operation exited with $exitCode: ${stderr.trim()}" }
}

private fun Map<String, String>.required(name: String): String =
    this[name]
        ?.takeIf(String::isNotEmpty)
        ?: error("$name is required")

private fun Map<String, String>.requiredPath(name: String): Path =
    Path
        .of(required(name))
        .toAbsolutePath()
        .normalize()

private fun Map<String, String>.intValue(
    name: String,
    fallback: Int,
): Int = (this[name] ?: fallback.toString()).toInt()

private data class EnvironmentProxyConfig(
    val options: LocalProxyOptions,
    val scenarioPath: String,
)

private fun Map<String, String>.proxyConfig(): EnvironmentProxyConfig? {
    val names =
        listOf(
            PROXY_SCRIPT_PATH,
            PROXY_SCENARIO_ROOT,
            PROXY_FIXTURES_ROOT,
            PROXY_SCENARIO_PATH,
        )
    if (names.none(::containsKey)) return null
    return EnvironmentProxyConfig(
        options =
            LocalProxyOptions(
                scriptPath = requiredPath(PROXY_SCRIPT_PATH),
                scenarioRoot = requiredPath(PROXY_SCENARIO_ROOT),
                fixturesRoot = requiredPath(PROXY_FIXTURES_ROOT),
                journalPath = requiredPath(JOURNAL_PATH),
                port = intValue("APP_OBSERVE_PROXY_PORT", 18_888),
            ),
        scenarioPath = required(PROXY_SCENARIO_PATH),
    )
}

private const val PROXY_SCRIPT_PATH = "APP_OBSERVE_PROXY_SCRIPT_PATH"
private const val PROXY_SCENARIO_ROOT = "APP_OBSERVE_PROXY_SCENARIO_ROOT"
private const val PROXY_FIXTURES_ROOT = "APP_OBSERVE_PROXY_FIXTURES_ROOT"
private const val PROXY_SCENARIO_PATH = "APP_OBSERVE_PROXY_SCENARIO_PATH"
private const val JOURNAL_PATH = "APP_OBSERVE_JOURNAL_PATH"
