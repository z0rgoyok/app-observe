package dev.appobserve.junit.android

import java.net.InetSocketAddress
import java.net.Socket
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration
import java.time.Instant
import java.util.concurrent.TimeUnit

data class LocalProxyOptions(
    val scriptPath: Path,
    val scenarioRoot: Path,
    val fixturesRoot: Path,
    val journalPath: Path,
    val port: Int,
    val host: String = "127.0.0.1",
)

/** Управляет локальным mitmdump-процессом и scenario lifecycle. */
class LocalProxyRuntime(
    private val options: LocalProxyOptions,
) : AutoCloseable {
    private var process: Process? = null

    fun enableScenario(
        scenarioPath: String,
        externalNetwork: String = "forbidden",
    ) {
        require(externalNetwork == "forbidden") {
            "unsupported externalNetwork policy: $externalNetwork"
        }
        disableScenario()
        val scenario = resolveInside(options.scenarioRoot, scenarioPath)
        Files.createDirectories(options.journalPath.parent)
        Files.writeString(options.journalPath, "")
        val builder =
            ProcessBuilder(
                "mitmdump",
                "--listen-host",
                options.host,
                "--listen-port",
                options.port.toString(),
                "--scripts",
                options.scriptPath.toString(),
            ).directory(options.fixturesRoot.toFile())
                .redirectErrorStream(true)
                .redirectOutput(ProcessBuilder.Redirect.INHERIT)
        builder.environment()["APP_OBSERVE_SCENARIO_PATH"] = scenario.toString()
        builder.environment()["APP_OBSERVE_FIXTURES_DIR"] = options.fixturesRoot.toString()
        builder.environment()["APP_OBSERVE_JOURNAL_PATH"] = options.journalPath.toString()
        val started = builder.start()
        process = started
        try {
            waitForPort(options.port, started)
        } catch (error: Throwable) {
            disableScenario()
            throw error
        }
    }

    fun clearJournal() {
        Files.createDirectories(options.journalPath.parent)
        Files.writeString(options.journalPath, "")
    }

    fun disableScenario() {
        val current = process ?: return
        process = null
        if (!current.isAlive) return
        current.destroy()
        if (!current.waitFor(5, TimeUnit.SECONDS)) current.destroyForcibly()
    }

    override fun close() {
        disableScenario()
    }

    private fun waitForPort(
        port: Int,
        process: Process,
    ) {
        val deadline = Instant.now().plus(Duration.ofSeconds(10))
        while (Instant.now().isBefore(deadline)) {
            check(process.isAlive) { "local proxy exited before listening on port $port" }
            try {
                Socket().use { socket -> socket.connect(InetSocketAddress(options.host, port), 200) }
                return
            } catch (_: Exception) {
                Thread.sleep(100)
            }
        }
        error("local proxy did not listen on port $port")
    }

    private fun resolveInside(
        root: Path,
        path: String,
    ): Path {
        val normalizedRoot = root.toAbsolutePath().normalize()
        val resolved = normalizedRoot.resolve(path).normalize()
        require(resolved.startsWith(normalizedRoot)) { "scenario path escapes fixture root: $path" }
        return resolved
    }
}
