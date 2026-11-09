package dev.appobserve.bridge.android

import org.json.JSONObject
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.nio.charset.StandardCharsets
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class AppObserveBridgeServerTest {
    @Test
    fun `observe reads utf8 body by byte content length`() {
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = FakeProvider(),
            ).start()

        bridge.use {
            val body =
                queryBody(
                    timeoutMs = 100,
                    kind = "text",
                    value = "Способ оплаты",
                )
            val response = post(port = port, path = "/observe", body = body)

            assertEquals(200, response.statusCode)
            val projection = response.body.getJSONArray("projections").getJSONObject(0)
            assertEquals(1, projection.getInt("matchedCount"))
            assertEquals(
                "Способ оплаты",
                projection.getJSONArray("nodes").getJSONObject(0).getString("text"),
            )
        }
    }

    @Test
    fun `observe requires an explicit finite query`() {
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = FakeProvider(),
            ).start()

        bridge.use {
            val response = post(port = port, path = "/observe", body = """{"timeoutMs":100}""")

            assertEquals(400, response.statusCode)
            assertEquals(
                "PROTOCOL_ERROR",
                response.body.getJSONObject("error").getString("category"),
            )
        }
    }

    @Test
    fun `observe returns an empty projection when selector has no matches`() {
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = FakeProvider(),
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/observe",
                    body = queryBody(timeoutMs = 100, kind = "testTag", value = "missing"),
                )

            assertEquals(200, response.statusCode)
            val projection = response.body.getJSONArray("projections").getJSONObject(0)
            assertEquals(0, projection.getInt("matchedCount"))
            assertEquals(0, projection.getJSONArray("nodes").length())
        }
    }

    @Test
    fun `health responds while another bridge client captures a screen model`() {
        val port = freePort()
        val provider = SlowProvider()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        bridge.use {
            val slowRequest =
                thread(start = true) {
                    post(port = port, path = "/snapshot", body = """{"timeoutMs":2000}""", timeoutMs = 3_000)
                }
            assertTrue(provider.screenModelStarted.await(1, TimeUnit.SECONDS))

            val startedAt = System.currentTimeMillis()
            val health = post(port = port, path = "/health", body = """{"timeoutMs":100}""")

            assertEquals(200, health.statusCode)
            assertEquals("app-observe-android-bridge", health.body.getString("backend"))
            assertTrue(System.currentTimeMillis() - startedAt < 1_000)
            slowRequest.join(3_000)
        }
    }

    @Test
    fun `set text selector sends selector and text to provider`() {
        val port = freePort()
        val provider = TextProvider()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/set-text-selector",
                    body = """{"timeoutMs":100,"selector":{"kind":"testTag","value":"checkout.addressEntranceField"},"text":"12"}""",
                )

            assertEquals(200, response.statusCode)
            assertEquals("success", response.body.getString("status"))
            assertEquals("APPLIED", response.body.getString("stopReason"))
            assertEquals(ScreenSelectorKind.TEST_TAG, provider.lastSelector?.kind)
            assertEquals("checkout.addressEntranceField", provider.lastSelector?.value)
            assertEquals("12", provider.lastText)
        }
    }

    @Test
    fun `stale bridge identity is rejected before a selector mutation reaches the provider`() {
        val port = freePort()
        val provider = MutationCountingProvider()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/tap-selector",
                    body = """{"timeoutMs":100,"expectedBridgeInstanceId":"00000000000000000000000000000000","selector":{"kind":"testTag","value":"target"}}""",
                )

            assertEquals(409, response.statusCode)
            assertEquals(
                "BRIDGE_INSTANCE_MISMATCH",
                response.body.getJSONObject("error").getString("category"),
            )
            assertEquals(bridge.bridgeInstanceIdForTest, response.body.getString("bridgeInstanceId"))
            assertEquals(0, provider.tapCalls)
        }
    }

    @Test
    fun `operation accepts an explicit long product deadline`() {
        val clock = FakeNanoClock()
        val provider = DeadlineRecordingProvider(clock)
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
                nanoTime = clock::read,
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/await-idle",
                    body = """{"timeoutMs":10000}""",
                )

            assertEquals(200, response.statusCode)
            assertEquals(listOf(9_900L), provider.idleTimeouts)
        }
    }

    @Test
    fun `semantic scroll sends text condition and traversal policy to provider`() {
        val port = freePort()
        val provider = SemanticScrollProvider()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/semantic-scroll",
                    body = """{"timeoutMs":500,"attemptTimeoutMs":100,"condition":{"kind":"texts","texts":["Доставка","Стоимость"],"mode":"all","match":"contains","normalizeWhitespace":true},"visibility":{"kind":"presented"},"gestureCap":4}""",
                )

            assertEquals(200, response.statusCode)
            assertEquals("success", response.body.getString("status"))
            assertEquals(
                ScreenScrollCondition.Texts(
                    texts = listOf("Доставка", "Стоимость"),
                    mode = ScreenTextConditionMode.ALL,
                    match = ScreenTextConditionMatch.CONTAINS,
                    normalizeWhitespace = true,
                ),
                provider.condition,
            )
            assertEquals(ScreenScrollTerminalVisibility.PRESENTED, provider.terminalVisibility)
            assertEquals(4, provider.traversal?.gestureCap)
            assertEquals(100L, provider.traversal?.attemptTimeoutMs)
        }
    }

    @Test
    fun `semantic scroll requires a known operation terminal visibility`() {
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = SemanticScrollProvider(),
            ).start()

        bridge.use {
            val missing =
                post(
                    port = port,
                    path = "/semantic-scroll",
                    body = """{"timeoutMs":500,"attemptTimeoutMs":100,"condition":{"kind":"texts","texts":["Доставка"],"mode":"all","match":"exact","normalizeWhitespace":true},"gestureCap":4}""",
                )
            val unknown =
                post(
                    port = port,
                    path = "/semantic-scroll",
                    body = """{"timeoutMs":500,"attemptTimeoutMs":100,"condition":{"kind":"texts","texts":["Доставка"],"mode":"all","match":"exact","normalizeWhitespace":true},"visibility":{"kind":"legacy"},"gestureCap":4}""",
                )

            assertEquals(400, missing.statusCode)
            assertEquals("PROTOCOL_ERROR", missing.body.getJSONObject("error").getString("category"))
            assertEquals(400, unknown.statusCode)
            assertEquals("PROTOCOL_ERROR", unknown.body.getJSONObject("error").getString("category"))
        }
    }

    @Test
    fun `semantic scroll passes selector and operation terminal visibility to provider`() {
        val port = freePort()
        val provider = SemanticScrollProvider()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/semantic-scroll",
                    body = """{"timeoutMs":500,"attemptTimeoutMs":100,"condition":{"kind":"selector","selector":{"kind":"testTag","value":"resultsBlock"}},"visibility":{"kind":"fullInteractionSafe"},"gestureCap":8}""",
                )

            assertEquals(200, response.statusCode)
            assertEquals(
                ScreenScrollCondition.Selector(
                    selector = ScreenSelector(ScreenSelectorKind.TEST_TAG, "resultsBlock"),
                ),
                provider.condition,
            )
            assertEquals(ScreenScrollTerminalVisibility.FULL_INTERACTION_SAFE, provider.terminalVisibility)
        }
    }

    @Test
    fun `semantic scroll rejects a selector condition without explicit visibility`() {
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = SemanticScrollProvider(),
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/semantic-scroll",
                    body = """{"timeoutMs":500,"attemptTimeoutMs":100,"condition":{"kind":"selector","selector":{"kind":"testTag","value":"resultsBlock"}},"gestureCap":8}""",
                )

            assertEquals(400, response.statusCode)
            assertEquals("PROTOCOL_ERROR", response.body.getJSONObject("error").getString("category"))
            assertContains(response.body.getJSONObject("error").getString("message"), "visibility")
        }
    }

    @Test
    fun `semantic scroll rejects the removed pixel visibility contract`() {
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = SemanticScrollProvider(),
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/semantic-scroll",
                    body = """{"timeoutMs":500,"attemptTimeoutMs":100,"condition":{"kind":"selector","selector":{"kind":"testTag","value":"resultsBlock"}},"visibility":{"kind":"minimumVisibleHeightPx","value":1},"gestureCap":8}""",
                )

            assertEquals(400, response.statusCode)
            assertEquals("PROTOCOL_ERROR", response.body.getJSONObject("error").getString("category"))
            assertContains(response.body.getJSONObject("error").getString("message"), "presented")
        }
    }

    @Test
    fun `operation rejects non positive timeout`() {
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = FakeProvider(),
            ).start()

        bridge.use {
            listOf(0, -1).forEach { timeoutMs ->
                val response =
                    post(
                        port = port,
                        path = "/await-idle",
                        body = """{"timeoutMs":$timeoutMs}""",
                    )

                assertEquals(400, response.statusCode)
                assertEquals("PROTOCOL_ERROR", response.body.getJSONObject("error").getString("category"))
                assertContains(response.body.getJSONObject("error").getString("message"), "timer capacity")
            }
        }
    }

    @Test
    fun `bridge timing policy separates timer capacity admission and endpoint defaults`() {
        assertEquals(Int.MAX_VALUE.toLong(), BridgeExecutionTimingPolicy.timerCapacityMillis)
        assertEquals(100L, BridgeExecutionTimingPolicy.responseTransmissionReserveMillis)
        assertEquals(2_900L, BridgeExecutionTimingPolicy.requestProcessingMillis)
        assertEquals(9_900L, BridgeExecutionTimingPolicy.handlerTimeoutMillis(10_000L))
        assertEquals(1_024 * 1_024, BridgePayloadSizePolicy.maximumSerializedResponseBytes)
        assertEquals(
            BridgeExecutionTimingPolicy.selectorQueryDefaultMillis,
            BridgeExecutionTimingPolicy.defaultFor("/observe"),
        )
        assertEquals(
            BridgeExecutionTimingPolicy.screenModelSnapshotDefaultMillis,
            BridgeExecutionTimingPolicy.defaultFor("/snapshot"),
        )
    }

    @Test
    fun `operation deadline starts after body admission for tap text and scroll mutations`() {
        val requests =
            listOf(
                "/tap-selector" to
                    """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"}}""",
                "/set-text-selector" to
                    """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"text":"value"}""",
                "/scroll-to-selector" to
                    """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"visibility":{"kind":"presented"},"gestureCap":1}""",
            )

        requests.forEach { (path, body) ->
            val clock = AdmissionClock()
            val provider = MutationCountingProvider()
            val port = freePort()
            val bridge =
                AppObserveBridgeServer(
                    config = AppObserveBridgeServerConfig(port = port),
                    provider = provider,
                    nanoTime = clock::read,
                ).start()
            bridge.use {
                val response =
                    postAfterAdmissionElapsed(
                        port = port,
                        path = path,
                        body = body.withExpectedBridgeInstanceId(bridge.bridgeInstanceIdForTest),
                        clock = clock,
                    )

                assertEquals(200, response.statusCode, path)
                assertEquals(1, provider.tapCalls + provider.setTextCalls + provider.scrollCalls, path)
            }
        }
    }

    @Test
    fun `atomic UI endpoints pass handler deadline directly to their provider phase`() {
        val clock = FakeNanoClock()
        val provider = DeadlineRecordingProvider(clock)
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
                nanoTime = clock::read,
            ).start()

        bridge.use {
            val requests =
                listOf(
                    "/observe" to queryBody(timeoutMs = 100, kind = "testTag", value = "target"),
                    "/tap-selector" to """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"}}""",
                    "/set-text-selector" to
                        """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"text":"value"}""",
                    "/scroll-to-selector" to
                        """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"visibility":{"kind":"presented"},"gestureCap":1}""",
                )

            requests.forEach { (path, body) ->
                val response = post(port = port, path = path, body = body)
                assertEquals(200, response.statusCode, path)
            }
        }

        assertEquals(emptyList(), provider.idleTimeouts)
        assertEquals(listOf(90L), provider.queryTimeouts)
        assertEquals(listOf(90L), provider.tapTimeouts)
        assertEquals(listOf(90L), provider.setTextTimeouts)
        assertEquals(listOf(90L), provider.scrollTimeouts)
    }

    @Test
    fun `observe does not await idle before capturing a screen model`() {
        val clock = FakeNanoClock()
        val provider = DeadlineRecordingProvider(clock, idleCostMs = 90)
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
                nanoTime = clock::read,
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/observe",
                    body = queryBody(timeoutMs = 100, kind = "testTag", value = "target"),
                )

            assertEquals(200, response.statusCode)
            assertEquals(emptyList(), provider.idleTimeouts)
            assertEquals(listOf(90L), provider.queryTimeouts)
            assertEquals(emptyList(), provider.screenModelTimeouts)
        }
    }

    @Test
    fun `explicit await idle retains its typed timeout inside outer response reserve`() {
        val clock = FakeNanoClock()
        val provider =
            DeadlineRecordingProvider(
                clock = clock,
                idleCostMs =
                    BridgeExecutionTimingPolicy.handlerTimeoutMillis(
                        BridgeExecutionTimingPolicy.awaitIdleDefaultMillis,
                    ),
            )
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
                nanoTime = clock::read,
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/await-idle",
                    body = """{"timeoutMs":3000}""",
                )

            assertEquals(409, response.statusCode)
            assertEquals(
                "OPERATION_TIMEOUT",
                response.body.getJSONObject("error").getString("category"),
            )
            assertEquals(
                listOf(
                    BridgeExecutionTimingPolicy.handlerTimeoutMillis(
                        BridgeExecutionTimingPolicy.awaitIdleDefaultMillis,
                    ),
                ),
                provider.idleTimeouts,
            )
            assertEquals(emptyList(), provider.screenModelTimeouts)
        }
    }

    @Test
    fun `outer admission expiry aborts socket instead of writing a late error`() {
        val clock = AdmissionClock()
        val provider = MutationCountingProvider()
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
                nanoTime = clock::read,
            ).start()

        bridge.use {
            val rawResponse =
                postAfterAdmissionElapsedRaw(
                    port = port,
                    path = "/tap-selector",
                    body = """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"}}""",
                    clock = clock,
                    elapsedMillis = BridgeExecutionTimingPolicy.requestAdmissionDefaultMillis,
                )

            assertTrue(rawResponse.isEmpty())
            assertEquals(0, provider.tapCalls)
        }
    }

    @Test
    fun `processing expiry while reading body preserves outer typed response reserve`() {
        val clock = AdmissionClock()
        val provider = MutationCountingProvider()
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
                nanoTime = clock::read,
            ).start()

        bridge.use {
            val response =
                parseRawResponse(
                    postAfterAdmissionElapsedRaw(
                        port = port,
                        path = "/tap-selector",
                        body = """{"timeoutMs":3000,"selector":{"kind":"testTag","value":"target"}}""",
                        clock = clock,
                        elapsedMillis = BridgeExecutionTimingPolicy.requestProcessingMillis,
                        waitUntilBodyRead = true,
                    ),
                )

            assertEquals(409, response.statusCode)
            assertEquals(
                "OPERATION_TIMEOUT",
                response.body.getJSONObject("error").getString("category"),
            )
            assertEquals(0, provider.tapCalls)
        }
    }

    @Test
    fun `host bounds provider execution that ignores cooperative timeout`() {
        val port = freePort()
        val provider = InterruptIgnoringProvider()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        try {
            val startedAt = System.nanoTime()
            val response =
                post(
                    port = port,
                    path = "/await-idle",
                    body = """{"timeoutMs":300}""",
                )

            assertEquals(409, response.statusCode)
            assertEquals(
                "OPERATION_TIMEOUT",
                response.body.getJSONObject("error").getString("category"),
            )
            assertTrue(provider.started.await(1, TimeUnit.SECONDS))
            assertTrue(
                TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt) < 1_000,
            )
        } finally {
            provider.release.countDown()
            bridge.close()
        }
    }

    @Test
    fun `request admission budget starts before bounded executor queue`() {
        val clientExecutor = Executors.newSingleThreadExecutor()
        val releaseExecutor = CountDownLatch(1)
        clientExecutor.execute { releaseExecutor.await() }
        val clock = AdmissionClock()
        val provider = InvocationCountingProvider()
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
                nanoTime = clock::read,
                clientExecutor = clientExecutor,
            ).start()

        bridge.use {
            val socket = Socket("127.0.0.1", port)
            socket.soTimeout = 1_000
            socket.getOutputStream().write(
                (
                    "POST /health HTTP/1.1\r\nHost: 127.0.0.1:$port\r\n" +
                        "Content-Length: 0\r\nConnection: close\r\n\r\n"
                ).toByteArray(),
            )
            socket.getOutputStream().flush()
            assertTrue(clock.admitted.await(1, TimeUnit.SECONDS))
            clock.advanceMillis(BridgeExecutionTimingPolicy.requestAdmissionDefaultMillis)
            releaseExecutor.countDown()

            val response = runCatching { socket.getInputStream().readBytes() }.getOrDefault(byteArrayOf())
            socket.close()

            assertTrue(response.isEmpty())
            assertEquals(0, provider.invocations.get())
        }
    }

    @Test
    fun `rejected client execution closes the accepted socket`() {
        val rejectedExecutor = Executors.newSingleThreadExecutor().also { it.shutdownNow() }
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = FakeProvider(),
                clientExecutor = rejectedExecutor,
            ).start()

        bridge.use {
            Socket("127.0.0.1", port).use { socket ->
                socket.soTimeout = 1_000
                socket.getOutputStream().write(
                    "POST /health HTTP/1.1\r\nHost: 127.0.0.1:$port\r\n\r\n".toByteArray(),
                )
                socket.getOutputStream().flush()

                assertSocketClosed(socket)
            }
        }
    }

    @Test
    fun `bridge close owns and closes accepted stalled sockets`() {
        val clock = AdmissionClock()
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = FakeProvider(),
                nanoTime = clock::read,
            ).start()
        val socket = Socket("127.0.0.1", port)
        socket.soTimeout = 1_000
        socket.getOutputStream().write(
            "POST /health HTTP/1.1\r\nHost: 127.0.0.1:$port\r\n".toByteArray(),
        )
        socket.getOutputStream().flush()
        assertTrue(clock.admitted.await(1, TimeUnit.SECONDS))

        bridge.close()

        assertSocketClosed(socket)
        socket.close()
    }

    @Test
    fun `stalled HTTP body socket timeout returns typed timeout inside outer reserve`() {
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = FakeProvider(),
            ).start()

        bridge.use {
            val body = """{"timeoutMs":3000}""".toByteArray(StandardCharsets.UTF_8)
            val headers =
                buildString {
                    append("POST /observe HTTP/1.1\r\n")
                    append("Host: 127.0.0.1:$port\r\n")
                    append("Content-Type: application/json\r\n")
                    append("Content-Length: ${body.size}\r\n")
                    append("Connection: close\r\n\r\n")
                }.toByteArray(StandardCharsets.UTF_8)
            val response =
                Socket("127.0.0.1", port).use { socket ->
                    socket.soTimeout = 3_000
                    socket.getOutputStream().write(headers)
                    socket.getOutputStream().write(body, 0, body.size - 1)
                    socket.getOutputStream().flush()
                    parseRawResponse(
                        String(socket.getInputStream().readBytes(), StandardCharsets.UTF_8),
                    )
                }

            assertEquals(409, response.statusCode)
            assertEquals(
                "OPERATION_TIMEOUT",
                response.body.getJSONObject("error").getString("category"),
            )
        }
    }

    @Test
    fun `stalled HTTP headers socket timeout returns typed timeout inside outer reserve`() {
        val port = freePort()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = FakeProvider(),
            ).start()

        bridge.use {
            val incompleteHeaders =
                buildString {
                    append("POST /health HTTP/1.1\r\n")
                    append("Host: 127.0.0.1:$port\r\n")
                    append("Content-Type: application/json\r\n")
                }.toByteArray(StandardCharsets.UTF_8)
            val response =
                Socket("127.0.0.1", port).use { socket ->
                    socket.soTimeout = 3_000
                    socket.getOutputStream().write(incompleteHeaders)
                    socket.getOutputStream().flush()
                    parseRawResponse(
                        String(socket.getInputStream().readBytes(), StandardCharsets.UTF_8),
                    )
                }

            assertEquals(409, response.statusCode)
            assertEquals(
                "OPERATION_TIMEOUT",
                response.body.getJSONObject("error").getString("category"),
            )
        }
    }

    @Test
    fun `oversized screen model returns bounded failure without launching mutations`() {
        val port = freePort()
        val provider = OversizedScreenModelProvider()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/snapshot",
                    body = """{"timeoutMs":2000}""",
                )

            assertEquals(500, response.statusCode)
            assertEquals(
                "BRIDGE_INTERNAL_ERROR",
                response.body.getJSONObject("error").getString("category"),
            )
            assertContains(
                response.body.getJSONObject("error").getString("message"),
                "payload string code units",
            )
            assertContains(
                response.body.getJSONObject("error").getString("message"),
                BridgePayloadSizePolicy.maximumSerializedResponseBytes.toString(),
            )
            assertEquals(0, provider.tapCalls)
            assertEquals(0, provider.setTextCalls)
            assertEquals(0, provider.scrollCalls)
        }
    }

    @Test
    fun `scroll selector requires the current explicit gesture cap`() {
        val port = freePort()
        val provider = ScrollProvider()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        bridge.use {
            val explicit =
                post(
                    port = port,
                    path = "/scroll-to-selector",
                    body = """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"visibility":{"kind":"presented"},"gestureCap":16}""",
                )
            val missing =
                post(
                    port = port,
                    path = "/scroll-to-selector",
                    body = """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"visibility":{"kind":"presented"}}""",
                )
            val removedField =
                post(
                    port = port,
                    path = "/scroll-to-selector",
                    body = """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"visibility":{"kind":"presented"},"maxSwipes":16}""",
                )

            assertEquals(200, explicit.statusCode)
            assertEquals(400, missing.statusCode)
            assertEquals(400, removedField.statusCode)
            assertEquals(16, explicit.body.getJSONObject("scrollBudget").getInt("requestedGestureCap"))
            assertEquals(16, explicit.body.getJSONObject("scrollBudget").getInt("appliedGestureCap"))
            assertContains(missing.body.getJSONObject("error").getString("message"), "gestureCap is required")
            assertContains(removedField.body.getJSONObject("error").getString("message"), "maxSwipes")
            assertEquals(listOf(16), provider.gestureCap)
            assertEquals(
                listOf(ScreenScrollTerminalVisibility.PRESENTED),
                provider.terminalVisibilities,
            )
        }
    }

    @Test
    fun `explicit scroll budget rejects provider without budget capability`() {
        val port = freePort()
        val provider = ScrollProviderWithoutGestureCapability()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        bridge.use {
            val response =
                post(
                    port = port,
                    path = "/scroll-to-selector",
                    body = """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"visibility":{"kind":"presented"},"gestureCap":8}""",
                )

            assertEquals(409, response.statusCode)
            assertEquals("ACTION_UNAVAILABLE", response.body.getJSONObject("error").getString("category"))
            assertEquals(0, provider.calls)
        }
    }

    @Test
    fun `scroll selector rejects non integer and excessive budget before provider action`() {
        val port = freePort()
        val provider = ScrollProvider()
        val bridge =
            AppObserveBridgeServer(
                config = AppObserveBridgeServerConfig(port = port),
                provider = provider,
            ).start()

        bridge.use {
            val quoted =
                post(
                    port = port,
                    path = "/scroll-to-selector",
                    body = """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"gestureCap":"16"}""",
                )
            val excessive =
                post(
                    port = port,
                    path = "/scroll-to-selector",
                    body = """{"timeoutMs":100,"selector":{"kind":"testTag","value":"target"},"gestureCap":33}""",
                )

            assertEquals(400, quoted.statusCode)
            assertEquals(400, excessive.statusCode)
            assertEquals(emptyList(), provider.gestureCap)
        }
    }

    private fun queryBody(
        timeoutMs: Int,
        kind: String,
        value: String,
    ): String =
        JSONObject()
            .put("timeoutMs", timeoutMs)
            .put(
                "queries",
                listOf(
                    JSONObject()
                        .put("id", "target")
                        .put("kind", kind)
                        .put("value", value)
                        .put("match", "exact")
                        .put("normalizeWhitespace", true),
                ),
            ).toString()

    private fun post(
        port: Int,
        path: String,
        body: String,
        timeoutMs: Int = 2_000,
    ): RawResponse =
        parseRawResponse(
            postRaw(
                port = port,
                path = path,
                body = bodyWithExpectedBridgeInstanceId(port, path, body),
                timeoutMs = timeoutMs,
            ),
        )

    /** Every non-health server request models the Runner's binding to this exact process. */
    private fun bodyWithExpectedBridgeInstanceId(
        port: Int,
        path: String,
        body: String,
    ): String {
        if (path == "/health") return body
        val json = runCatching { JSONObject(body) }.getOrElse { return body }
        if (json.has("expectedBridgeInstanceId")) return body
        val health =
            parseRawResponse(
                postRaw(
                    port = port,
                    path = "/health",
                    body = "{\"timeoutMs\":100}",
                ),
            )
        return json
            .put("expectedBridgeInstanceId", health.body.getString("bridgeInstanceId"))
            .toString()
    }

    private fun String.withExpectedBridgeInstanceId(instanceId: String): String =
        JSONObject(this)
            .put("expectedBridgeInstanceId", instanceId)
            .toString()

    private fun parseRawResponse(raw: String): RawResponse {
        val statusCode =
            raw
                .lineSequence()
                .first()
                .split(" ")[1]
                .toInt()
        return RawResponse(
            statusCode = statusCode,
            body = JSONObject(raw.substringAfter("\r\n\r\n")),
        )
    }

    private fun postRaw(
        port: Int,
        path: String,
        body: String,
        timeoutMs: Int = 2_000,
    ): String {
        val bodyBytes = body.toByteArray(StandardCharsets.UTF_8)
        val headers =
            buildString {
                append("POST ")
                append(path)
                append(" HTTP/1.1\r\n")
                append("Host: 127.0.0.1:")
                append(port)
                append("\r\n")
                append("Content-Type: application/json\r\n")
                append("Content-Length: ")
                append(bodyBytes.size)
                append("\r\n")
                append("Connection: close\r\n")
                append("\r\n")
            }.toByteArray(StandardCharsets.UTF_8)
        Socket("127.0.0.1", port).use { socket ->
            socket.soTimeout = timeoutMs
            socket.getOutputStream().write(headers)
            socket.getOutputStream().write(bodyBytes)
            socket.getOutputStream().flush()
            return String(socket.getInputStream().readBytes(), StandardCharsets.UTF_8)
        }
    }

    private fun postAfterAdmissionElapsed(
        port: Int,
        path: String,
        body: String,
        clock: AdmissionClock,
    ): RawResponse {
        val raw =
            postAfterAdmissionElapsedRaw(
                port = port,
                path = path,
                body = body,
                clock = clock,
                elapsedMillis = 100,
            )
        return RawResponse(
            statusCode =
                raw
                    .lineSequence()
                    .first()
                    .split(" ")[1]
                    .toInt(),
            body = JSONObject(raw.substringAfter("\r\n\r\n")),
        )
    }

    private fun postAfterAdmissionElapsedRaw(
        port: Int,
        path: String,
        body: String,
        clock: AdmissionClock,
        elapsedMillis: Long,
        waitUntilBodyRead: Boolean = false,
    ): String {
        val bodyBytes = body.toByteArray(StandardCharsets.UTF_8)
        val headers =
            buildString {
                append("POST $path HTTP/1.1\r\n")
                append("Host: 127.0.0.1:$port\r\n")
                append("Content-Type: application/json\r\n")
                append("Content-Length: ${bodyBytes.size}\r\n")
                append("Connection: close\r\n\r\n")
            }.toByteArray(StandardCharsets.UTF_8)
        return Socket("127.0.0.1", port).use { socket ->
            socket.soTimeout = 2_000
            socket.getOutputStream().write(headers)
            socket.getOutputStream().write(bodyBytes, 0, bodyBytes.size - 1)
            socket.getOutputStream().flush()
            if (waitUntilBodyRead) {
                assertTrue(clock.awaitReadCount(2 * headers.size + 5))
            } else {
                assertTrue(clock.admitted.await(1, TimeUnit.SECONDS))
            }
            clock.advanceMillis(elapsedMillis)
            socket.getOutputStream().write(bodyBytes, bodyBytes.size - 1, 1)
            socket.getOutputStream().flush()
            runCatching {
                String(socket.getInputStream().readBytes(), StandardCharsets.UTF_8)
            }.getOrDefault("")
        }
    }

    private fun freePort(): Int = ServerSocket(0).use { socket -> socket.localPort }

    private fun assertSocketClosed(socket: Socket) {
        val endOfStream =
            try {
                socket.getInputStream().read() == -1
            } catch (_: SocketException) {
                true
            }
        assertTrue(endOfStream)
    }

    private data class RawResponse(
        val statusCode: Int,
        val body: JSONObject,
    )

    private open class FakeProvider : ScreenModelProvider {
        override fun currentScreenModel(timeoutMs: Long): ScreenModel = fakeModel()

        protected fun fakeModel(): ScreenModel =
            ScreenModel(
                screenId = "fake",
                source = "fake",
                root =
                    ScreenNode(
                        stableId = "root",
                        children =
                            listOf(
                                ScreenNode(
                                    stableId = "payment",
                                    text = "Способ оплаты",
                                    visible = true,
                                ),
                            ),
                    ),
            )

        override fun querySelectors(
            query: ScreenObservationQuery,
            timeoutMs: Long,
        ): ScreenObservationResult {
            val model = fakeModel()
            return screenObservationResult(model, query) { entry ->
                model.flatten().filter(entry::matches)
            }
        }
    }

    private class SlowProvider : FakeProvider() {
        val screenModelStarted = CountDownLatch(1)

        override fun currentScreenModel(timeoutMs: Long): ScreenModel {
            screenModelStarted.countDown()
            Thread.sleep(1_500)
            return super.currentScreenModel(timeoutMs)
        }
    }

    private class TextProvider : FakeProvider() {
        var lastSelector: ScreenSelector? = null
        var lastText: String? = null

        override val capabilities: Set<ScreenModelCapability> = super.capabilities + ScreenModelCapability.SET_TEXT_SELECTOR

        override fun setText(
            selector: ScreenSelector,
            text: String,
            timeoutMs: Long,
        ): ScreenActionResult {
            lastSelector = selector
            lastText = text
            val matchedNode =
                ScreenNode(
                    stableId = "entrance",
                    testTag = "checkout.addressEntranceField",
                    text = text,
                    visible = true,
                    enabled = true,
                )
            return ScreenActionResult(
                status = "success",
                stopReason = "APPLIED",
                attempts = 1,
                model =
                    ScreenModel(
                        screenId = "checkout",
                        source = "fake",
                        root = ScreenNode(stableId = "root", children = listOf(matchedNode)),
                    ),
                matchedNodes = listOf(matchedNode),
            )
        }
    }

    private class ScrollProvider : FakeProvider() {
        val gestureCap = mutableListOf<Int>()
        val terminalVisibilities = mutableListOf<ScreenScrollTerminalVisibility>()

        override val capabilities: Set<ScreenModelCapability> =
            super.capabilities +
                setOf(
                    ScreenModelCapability.SCROLL_TO_SELECTOR,
                    ScreenModelCapability.SCROLL_TO_SELECTOR_GESTURE_CAP,
                )

        override fun scrollTo(
            selector: ScreenSelector,
            terminalVisibility: ScreenScrollTerminalVisibility,
            gestureCap: Int,
            timeoutMs: Long,
        ): ScreenActionResult {
            this.gestureCap += gestureCap
            terminalVisibilities += terminalVisibility
            val matchedNode = ScreenNode(testTag = selector.value, visible = true, enabled = true)
            return ScreenActionResult(
                status = "success",
                stopReason = "FOUND",
                attempts = 1,
                model =
                    ScreenModel(
                        screenId = "fake",
                        source = "fake",
                        root = ScreenNode(stableId = "root", children = listOf(matchedNode)),
                    ),
                matchedNodes = listOf(matchedNode),
                scrollBudget =
                    ScreenScrollBudgetEvidence(
                        requestedGestureCap = gestureCap,
                        appliedGestureCap = gestureCap,
                        performedSwipes = 0,
                    ),
            )
        }
    }

    private class SemanticScrollProvider : FakeProvider() {
        var condition: ScreenScrollCondition? = null
        var terminalVisibility: ScreenScrollTerminalVisibility? = null
        var traversal: ScreenTraversalPolicy? = null

        override val capabilities: Set<ScreenModelCapability> =
            super.capabilities +
                ScreenModelCapability.SEMANTIC_SCROLL_CONDITION

        override fun semanticScroll(
            condition: ScreenScrollCondition,
            terminalVisibility: ScreenScrollTerminalVisibility,
            traversal: ScreenTraversalPolicy,
            timeoutMs: Long,
        ): ScreenActionResult {
            this.condition = condition
            this.terminalVisibility = terminalVisibility
            this.traversal = traversal
            val node =
                ScreenNode(
                    stableId = "delivery",
                    text = "Стоимость доставки",
                    visible = true,
                    enabled = true,
                )
            return ScreenActionResult(
                status = "success",
                stopReason = "FOUND",
                attempts = 1,
                model =
                    ScreenModel(
                        screenId = "checkout",
                        source = "fake",
                        root = ScreenNode(stableId = "root", children = listOf(node)),
                    ),
                matchedNodes = listOf(node),
                scrollBudget =
                    ScreenScrollBudgetEvidence(
                        requestedGestureCap = traversal.gestureCap,
                        appliedGestureCap = traversal.gestureCap,
                        performedSwipes = 0,
                    ),
            )
        }
    }

    private class ScrollProviderWithoutGestureCapability : FakeProvider() {
        var calls = 0

        override val capabilities: Set<ScreenModelCapability> = super.capabilities + ScreenModelCapability.SCROLL_TO_SELECTOR

        override fun scrollTo(
            selector: ScreenSelector,
            terminalVisibility: ScreenScrollTerminalVisibility,
            gestureCap: Int,
            timeoutMs: Long,
        ): ScreenActionResult {
            calls += 1
            return ScreenActionResult(
                status = "success",
                stopReason = "FOUND",
                attempts = 1,
                model = currentScreenModel(timeoutMs),
                matchedNodes = emptyList(),
            )
        }
    }

    private open class MutationCountingProvider : FakeProvider() {
        var tapCalls = 0
        var setTextCalls = 0
        var scrollCalls = 0

        override val capabilities: Set<ScreenModelCapability> =
            super.capabilities +
                setOf(
                    ScreenModelCapability.TAP_SELECTOR,
                    ScreenModelCapability.SET_TEXT_SELECTOR,
                    ScreenModelCapability.SCROLL_TO_SELECTOR,
                    ScreenModelCapability.SCROLL_TO_SELECTOR_GESTURE_CAP,
                )

        override fun tap(
            selector: ScreenSelector,
            timeoutMs: Long,
        ): ScreenActionResult {
            tapCalls += 1
            return successfulMutation(selector)
        }

        override fun setText(
            selector: ScreenSelector,
            text: String,
            timeoutMs: Long,
        ): ScreenActionResult {
            setTextCalls += 1
            return successfulMutation(selector)
        }

        override fun scrollTo(
            selector: ScreenSelector,
            terminalVisibility: ScreenScrollTerminalVisibility,
            gestureCap: Int,
            timeoutMs: Long,
        ): ScreenActionResult {
            scrollCalls += 1
            return successfulMutation(selector)
        }

        private fun successfulMutation(selector: ScreenSelector): ScreenActionResult {
            val node = ScreenNode(testTag = selector.value, visible = true, enabled = true)
            return ScreenActionResult(
                status = "success",
                stopReason = "APPLIED",
                attempts = 1,
                model =
                    ScreenModel(
                        source = "fake",
                        root = ScreenNode(stableId = "root", children = listOf(node)),
                    ),
                matchedNodes = listOf(node),
            )
        }
    }

    private class OversizedScreenModelProvider : MutationCountingProvider() {
        override fun currentScreenModel(timeoutMs: Long): ScreenModel =
            ScreenModel(
                source = "oversized",
                root =
                    ScreenNode(
                        stableId = "root",
                        text = "x".repeat(BridgePayloadSizePolicy.maximumStringCodeUnits + 1),
                    ),
            )
    }

    private class InterruptIgnoringProvider : FakeProvider() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)

        override fun awaitIdle(timeoutMs: Long) {
            started.countDown()
            while (release.count > 0) {
                try {
                    release.await()
                } catch (_: InterruptedException) {
                    // Deliberately ignore cooperative cancellation.
                }
            }
        }
    }

    private class InvocationCountingProvider : FakeProvider() {
        val invocations = AtomicInteger(0)

        override val capabilities: Set<ScreenModelCapability>
            get() {
                invocations.incrementAndGet()
                return super.capabilities
            }

        override fun awaitIdle(timeoutMs: Long) {
            invocations.incrementAndGet()
        }

        override fun currentScreenModel(timeoutMs: Long): ScreenModel {
            invocations.incrementAndGet()
            return super.currentScreenModel(timeoutMs)
        }
    }

    private class AdmissionClock {
        val admitted = CountDownLatch(1)
        private val readMonitor = Object()
        private var readCount = 0

        @Volatile
        private var nowNanos = 0L

        fun read(): Long {
            synchronized(readMonitor) {
                readCount += 1
                readMonitor.notifyAll()
            }
            admitted.countDown()
            return nowNanos
        }

        fun awaitReadCount(expected: Int): Boolean {
            val expiresAt = System.nanoTime() + TimeUnit.SECONDS.toNanos(1)
            synchronized(readMonitor) {
                while (readCount < expected) {
                    val remainingNanos = expiresAt - System.nanoTime()
                    if (remainingNanos <= 0) {
                        return false
                    }
                    TimeUnit.NANOSECONDS.timedWait(readMonitor, remainingNanos)
                }
            }
            return true
        }

        fun advanceMillis(milliseconds: Long) {
            nowNanos += TimeUnit.MILLISECONDS.toNanos(milliseconds)
        }
    }

    private class FakeNanoClock {
        private var nowNanos = 0L

        fun read(): Long = nowNanos

        fun advanceMillis(milliseconds: Long) {
            nowNanos += TimeUnit.MILLISECONDS.toNanos(milliseconds)
        }
    }

    private class DeadlineRecordingProvider(
        private val clock: FakeNanoClock,
        private val idleCostMs: Long = 40,
    ) : FakeProvider() {
        val idleTimeouts = mutableListOf<Long>()
        val queryTimeouts = mutableListOf<Long>()
        val screenModelTimeouts = mutableListOf<Long>()
        val tapTimeouts = mutableListOf<Long>()
        val setTextTimeouts = mutableListOf<Long>()
        val scrollTimeouts = mutableListOf<Long>()

        override val capabilities: Set<ScreenModelCapability> =
            super.capabilities +
                setOf(
                    ScreenModelCapability.TAP_SELECTOR,
                    ScreenModelCapability.SET_TEXT_SELECTOR,
                    ScreenModelCapability.SCROLL_TO_SELECTOR,
                    ScreenModelCapability.SCROLL_TO_SELECTOR_GESTURE_CAP,
                )

        override fun awaitIdle(timeoutMs: Long) {
            idleTimeouts += timeoutMs
            clock.advanceMillis(idleCostMs)
        }

        override fun currentScreenModel(timeoutMs: Long): ScreenModel {
            screenModelTimeouts += timeoutMs
            return super.currentScreenModel(timeoutMs)
        }

        override fun querySelectors(
            query: ScreenObservationQuery,
            timeoutMs: Long,
        ): ScreenObservationResult {
            queryTimeouts += timeoutMs
            return super.querySelectors(query, timeoutMs)
        }

        override fun tap(
            selector: ScreenSelector,
            timeoutMs: Long,
        ): ScreenActionResult {
            tapTimeouts += timeoutMs
            return successfulAction(selector)
        }

        override fun setText(
            selector: ScreenSelector,
            text: String,
            timeoutMs: Long,
        ): ScreenActionResult {
            setTextTimeouts += timeoutMs
            return successfulAction(selector)
        }

        override fun scrollTo(
            selector: ScreenSelector,
            terminalVisibility: ScreenScrollTerminalVisibility,
            gestureCap: Int,
            timeoutMs: Long,
        ): ScreenActionResult {
            scrollTimeouts += timeoutMs
            return successfulAction(selector)
        }

        private fun successfulAction(selector: ScreenSelector): ScreenActionResult {
            val node = ScreenNode(testTag = selector.value, visible = true, enabled = true)
            return ScreenActionResult(
                status = "success",
                stopReason = "APPLIED",
                attempts = 1,
                model =
                    ScreenModel(
                        screenId = "fake",
                        source = "fake",
                        root = ScreenNode(stableId = "root", children = listOf(node)),
                    ),
                matchedNodes = listOf(node),
            )
        }
    }
}
