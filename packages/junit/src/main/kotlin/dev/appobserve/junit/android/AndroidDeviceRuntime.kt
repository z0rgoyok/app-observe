package dev.appobserve.junit.android

import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import java.time.Duration
import java.time.Instant
import java.util.concurrent.TimeUnit

data class CommandResult(
    val exitCode: Int,
    val stdout: String,
    val stderr: String,
)

data class AndroidAppTarget(
    val packageName: String,
    val activity: String,
)

class AndroidRuntimeException(
    message: String,
    cause: Throwable? = null,
) : RuntimeException(message, cause)

interface LiveAndroidApp {
    fun forceStop(packageName: String)

    fun runAdb(args: List<String>): CommandResult

    fun runAdbBytes(args: List<String>): ByteArray
}

class AndroidDeviceRuntime(
    private val adbPath: String = "adb",
    private val serial: String,
    private val commandTimeout: Duration = Duration.ofSeconds(120),
) : LiveAndroidApp {
    private val forwardedPorts = linkedSetOf<Int>()

    fun ensureDeviceReady(timeout: Duration = Duration.ofSeconds(30)) {
        val deadline = Instant.now().plus(timeout)
        while (Instant.now().isBefore(deadline)) {
            val state = runAdb(listOf("get-state"))
            if (state.exitCode == 0 && state.stdout.trim() == "device") {
                val boot = runAdb(listOf("shell", "getprop", "sys.boot_completed"))
                if (boot.exitCode == 0 && boot.stdout.trim() == "1") return
            }
            Thread.sleep(200)
        }
        throw AndroidRuntimeException("Android device $serial did not become ready within ${timeout.toMillis()} ms")
    }

    @JvmOverloads
    fun installApk(
        apkPath: Path,
        target: AndroidAppTarget? = null,
    ) {
        if (target != null && installedApkMatches(apkPath, target.packageName)) return
        assertSuccess(runAdb(listOf("install", "-r", "-g", apkPath.toString())), "adb install")
    }

    private fun installedApkMatches(
        apkPath: Path,
        packageName: String,
    ): Boolean {
        val listing = runAdb(listOf("shell", "pm", "path", packageName))
        if (listing.exitCode != 0) return false
        val installedPath =
            listing.stdout
                .lineSequence()
                .map { it.removePrefix("package:").trim() }
                .firstOrNull { it.endsWith("/base.apk") } ?: return false
        val installedHash = runAdb(listOf("shell", "sha256sum", installedPath))
        if (installedHash.exitCode != 0) return false
        val digest = MessageDigest.getInstance("SHA-256")
        Files.newInputStream(apkPath).use { input ->
            val buffer = ByteArray(64 * 1024)
            var count = input.read(buffer)
            while (count >= 0) {
                digest.update(buffer, 0, count)
                count = input.read(buffer)
            }
        }
        val expected = digest.digest().joinToString("") { "%02x".format(it) }
        return installedHash.stdout.trim().substringBefore(' ') == expected
    }

    fun clearData(packageName: String) {
        val result = runAdb(listOf("shell", "pm", "clear", packageName))
        assertSuccess(result, "adb pm clear")
        check(result.stdout.trim().equals("success", ignoreCase = true)) {
            "adb pm clear did not report success: ${result.stdout.trim()}"
        }
    }

    override fun forceStop(packageName: String) {
        assertSuccess(runAdb(listOf("shell", "am", "force-stop", packageName)), "adb am force-stop")
    }

    fun launch(target: AndroidAppTarget) {
        val result =
            runAdb(
                listOf("shell", "am", "start", "-W", "-n", "${target.packageName}/${target.activity}"),
            )
        assertSuccess(result, "adb am start")
        check(result.stdout.contains("Status: ok")) {
            "adb am start did not confirm launch: ${result.stdout.trim()}"
        }
    }

    fun forward(
        localPort: Int,
        remotePort: Int = localPort,
    ) {
        validatePort(localPort)
        validatePort(remotePort)
        assertSuccess(
            runAdb(listOf("forward", "tcp:$localPort", "tcp:$remotePort")),
            "adb forward",
        )
        forwardedPorts += localPort
    }

    fun removeForward(localPort: Int) {
        validatePort(localPort)
        assertSuccess(runAdb(listOf("forward", "--remove", "tcp:$localPort")), "adb forward --remove")
        forwardedPorts -= localPort
    }

    fun waitForProcess(
        packageName: String,
        timeout: Duration = Duration.ofSeconds(30),
    ): String {
        val deadline = Instant.now().plus(timeout)
        while (Instant.now().isBefore(deadline)) {
            val result = runAdb(listOf("shell", "pidof", packageName))
            val pid =
                result.stdout
                    .trim()
                    .split(Regex("\\s+"))
                    .firstOrNull()
                    .orEmpty()
            if (result.exitCode == 0 && pid.isNotEmpty()) return pid
            Thread.sleep(200)
        }
        throw AndroidRuntimeException("process $packageName did not start within ${timeout.toMillis()} ms")
    }

    fun grantPermission(
        packageName: String,
        permission: String,
    ) {
        assertSuccess(
            runAdb(listOf("shell", "pm", "grant", packageName, permission)),
            "adb pm grant",
        )
    }

    fun setHttpProxy(
        host: String,
        port: Int,
    ) {
        validatePort(port)
        assertSuccess(
            runAdb(listOf("shell", "settings", "put", "global", "http_proxy", "$host:$port")),
            "adb settings put global http_proxy",
        )
    }

    fun clearHttpProxy() {
        assertSuccess(
            runAdb(listOf("shell", "settings", "put", "global", "http_proxy", ":0")),
            "adb settings put global http_proxy :0",
        )
    }

    fun putGlobalSetting(
        name: String,
        value: String,
    ) {
        require(GLOBAL_SETTING_NAME.matches(name)) { "global setting name is invalid: $name" }
        require(GLOBAL_SETTING_VALUE.matches(value)) { "global setting value is invalid: $value" }
        assertSuccess(
            runAdb(listOf("shell", "settings", "put", "global", name, value)),
            "adb settings put global $name",
        )
    }

    fun setAnimationsEnabled(enabled: Boolean) {
        val value = if (enabled) "1" else "0"
        listOf(
            "window_animation_scale",
            "transition_animation_scale",
            "animator_duration_scale",
        ).forEach { name ->
            assertSuccess(
                runAdb(listOf("shell", "settings", "put", "global", name, value)),
                "adb settings put global $name",
            )
        }
    }

    override fun runAdb(args: List<String>): CommandResult {
        val command = listOf(adbPath, "-s", serial) + args
        val process =
            ProcessBuilder(command)
                .redirectErrorStream(false)
                .start()
        val completed = process.waitFor(commandTimeout.toMillis(), TimeUnit.MILLISECONDS)
        if (!completed) {
            process.destroyForcibly()
            throw AndroidRuntimeException("${command.joinToString(" ")} timed out")
        }
        return CommandResult(
            exitCode = process.exitValue(),
            stdout = process.inputStream.bufferedReader().readText(),
            stderr = process.errorStream.bufferedReader().readText(),
        )
    }

    override fun runAdbBytes(args: List<String>): ByteArray {
        val command = listOf(adbPath, "-s", serial) + args
        val process =
            ProcessBuilder(command)
                .redirectErrorStream(false)
                .start()
        val stdout = process.inputStream.readBytes()
        val stderr = process.errorStream.bufferedReader().readText()
        val completed = process.waitFor(commandTimeout.toMillis(), TimeUnit.MILLISECONDS)
        if (!completed) {
            process.destroyForcibly()
            throw AndroidRuntimeException("${command.joinToString(" ")} timed out")
        }
        if (process.exitValue() != 0) {
            throw AndroidRuntimeException(
                "${command.joinToString(" ")} exited with ${process.exitValue()}: ${stderr.trim()}",
            )
        }
        return stdout
    }

    fun cleanup(target: AndroidAppTarget? = null): List<String> {
        val failures = mutableListOf<String>()
        forwardedPorts.toList().asReversed().forEach { port ->
            runCatching { removeForward(port) }
                .onFailure { failures += "remove-forward:$port: ${it.message}" }
        }
        if (target != null) {
            runCatching { forceStop(target.packageName) }
                .onFailure { failures += "force-stop: ${it.message}" }
        }
        return failures
    }

    private fun assertSuccess(
        result: CommandResult,
        operation: String,
    ) {
        if (result.exitCode == 0) return
        throw AndroidRuntimeException(
            "$operation exited with ${result.exitCode}: ${result.stderr.trim()}",
        )
    }

    private fun validatePort(port: Int) {
        require(port in 1..65_535) { "port is invalid: $port" }
    }

    private companion object {
        val GLOBAL_SETTING_NAME = Regex("[A-Za-z][A-Za-z0-9_.]{0,127}")
        val GLOBAL_SETTING_VALUE = Regex("[A-Za-z0-9_.:+-]{1,256}")
    }
}
