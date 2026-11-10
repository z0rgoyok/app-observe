package dev.appobserve.junit.android

import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import kotlin.io.path.writeText
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class AndroidApkIdentityTest {
    private companion object {
        const val SHA256_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    }

    /**
     * Сценарий: устройство возвращает SHA-256 тех же байтов APK.
     * Ожидаем: SDK переиспользует установленную сборку без повторного install.
     */
    @Test
    fun reusesIdenticalInstalledApk(
        @TempDir directory: Path,
    ) {
        val marker = runInstallation(directory, SHA256_ABC)

        assertFalse(Files.exists(marker))
    }

    /**
     * Сценарий: установленный APK имеет другую контрольную сумму.
     * Ожидаем: SDK выполняет install вместо переиспользования чужой сборки.
     */
    @Test
    fun installsApkWhenBytesDiffer(
        @TempDir directory: Path,
    ) {
        val marker = runInstallation(directory, "0".repeat(64))

        assertTrue(Files.exists(marker))
    }

    private fun runInstallation(
        directory: Path,
        installedHash: String,
    ): Path {
        val apk = directory.resolve("application.apk")
        apk.writeText("abc")
        val adb = directory.resolve("adb")
        adb.writeText(
            """
            #!/bin/sh
            case "${'$'}*" in
              *"pm path"*) echo 'package:/data/app/example/base.apk' ;;
              *"sha256sum"*) echo '$installedHash  /data/app/example/base.apk' ;;
              *"install -r -g"*) printf 'installed' > "${'$'}0.installed"; echo Success ;;
              *) exit 1 ;;
            esac
            """.trimIndent(),
        )
        check(adb.toFile().setExecutable(true))
        AndroidDeviceRuntime(adbPath = adb.toString(), serial = "emulator-test").installApk(
            apkPath = apk,
            target = AndroidAppTarget("com.example.app", ".MainActivity"),
        )
        return directory.resolve("adb.installed")
    }
}
