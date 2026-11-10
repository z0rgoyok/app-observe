package dev.appobserve.junit.testing

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import dev.appobserve.junit.bridge.EmbeddedBridgeClient
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets

/**
 * Локальный HTTP-double bridge с настраиваемыми ответами.
 *
 * Нужен библиотечным и продуктовым contract-тестам: сам тест описывает только
 * сценарий и assertions, а транспорт живёт здесь.
 */
class ScriptedBridgeServer(
    private val handler: (path: String, request: JsonObject?) -> String?,
) : AutoCloseable {
    private val server =
        HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            listOf("/health", "/observe", "/snapshot", "/tap-selector", "/scroll-to-selector")
                .forEach { path -> createContext(path) { exchange -> handle(exchange) } }
            start()
        }

    val baseUrl: String
        get() = "http://127.0.0.1:${server.address.port}"

    val client: EmbeddedBridgeClient
        get() = EmbeddedBridgeClient(baseUrl)

    override fun close() {
        server.stop(0)
    }

    private fun handle(exchange: HttpExchange) {
        val body =
            exchange.requestBody
                .readAllBytes()
                .toString(StandardCharsets.UTF_8)
                .takeIf(String::isNotBlank)
                ?.let { JSON.parseToJsonElement(it).jsonObject }
        val response = handler(exchange.requestURI.path, body)
        if (response == null) {
            exchange.sendResponseHeaders(404, -1)
            exchange.close()
            return
        }
        val bytes = response.toByteArray(StandardCharsets.UTF_8)
        exchange.responseHeaders.add("Content-Type", "application/json")
        exchange.sendResponseHeaders(200, bytes.size.toLong())
        exchange.responseBody.use { it.write(bytes) }
    }

    private companion object {
        val JSON = Json { ignoreUnknownKeys = true }
    }
}
