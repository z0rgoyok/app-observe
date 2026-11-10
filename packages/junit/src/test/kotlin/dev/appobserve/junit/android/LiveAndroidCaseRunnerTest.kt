package dev.appobserve.junit.android

import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class LiveAndroidCaseRunnerTest {
    @Test
    fun `builds app profile and proxy lifecycle from shared environment`() {
        val root = Files.createTempDirectory("live-android-config-")
        val environment =
            mapOf(
                "APP_OBSERVE_CASE_ID" to "checkout-case",
                "APP_OBSERVE_APK_PATH" to root.resolve("app.apk").toString(),
                "APP_OBSERVE_ADB_SERIAL" to "emulator-5554",
                "APP_OBSERVE_BRIDGE_PORT" to "8799",
                "APP_OBSERVE_PROXY_HOST" to "10.0.2.2",
                "APP_OBSERVE_PROXY_PORT" to "18889",
                "APP_OBSERVE_PROXY_SCRIPT_PATH" to root.resolve("proxy.py").toString(),
                "APP_OBSERVE_PROXY_SCENARIO_ROOT" to root.resolve("checkout").toString(),
                "APP_OBSERVE_PROXY_FIXTURES_ROOT" to root.resolve("checkout/fixtures").toString(),
                "APP_OBSERVE_PROXY_SCENARIO_PATH" to "scenarios/express.json",
                "APP_OBSERVE_JOURNAL_PATH" to root.resolve("journal.jsonl").toString(),
            )

        val config =
            liveAndroidCaseConfigFromEnvironment(
                environment = environment,
                app =
                    LiveAndroidAppProfile(
                        target = AndroidAppTarget("ru.example.debug", "ru.example.MainActivity"),
                        permissions = listOf("android.permission.POST_NOTIFICATIONS"),
                    ),
            )

        assertEquals("checkout-case", config.id)
        assertEquals("ru.example.debug", config.target.packageName)
        assertEquals("ru.example.MainActivity", config.target.activity)
        assertEquals("emulator-5554", config.serial)
        assertEquals(8799, config.bridgePort)
        assertEquals(listOf("android.permission.POST_NOTIFICATIONS"), config.permissions)
        assertEquals("scenarios/express.json", config.proxyScenarioPath)
        assertEquals(18889, config.proxy?.port)
        assertEquals(root.resolve("proxy.py"), config.proxy?.scriptPath)
        assertEquals(root.resolve("checkout/fixtures"), config.proxy?.fixturesRoot)
    }

    @Test
    fun `keeps proxy optional for device-only scenarios`() {
        val root = Files.createTempDirectory("live-android-config-")
        val config =
            liveAndroidCaseConfigFromEnvironment(
                environment =
                    mapOf(
                        "APP_OBSERVE_APK_PATH" to root.resolve("app.apk").toString(),
                        "APP_OBSERVE_ADB_SERIAL" to "emulator-5554",
                    ),
                app = LiveAndroidAppProfile(AndroidAppTarget("ru.example.debug", "ru.example.MainActivity")),
            )

        assertNull(config.proxy)
        assertNull(config.proxyScenarioPath)
    }
}
