package dev.appobserve.bridge.android

import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.content.pm.ApplicationInfo
import android.database.Cursor
import android.net.Uri
import android.provider.Settings
import android.util.Log
import java.io.Closeable

class AppObserveBridgeProvider : ContentProvider() {
    override fun onCreate(): Boolean {
        val application = context?.applicationContext as? Application ?: return true
        startBridgeIfEnabled(application)
        return true
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor? = null

    override fun getType(uri: Uri): String? = null

    override fun insert(
        uri: Uri,
        values: ContentValues?,
    ): Uri? = null

    override fun delete(
        uri: Uri,
        selection: String?,
        selectionArgs: Array<out String>?,
    ): Int = 0

    override fun update(
        uri: Uri,
        values: ContentValues?,
        selection: String?,
        selectionArgs: Array<out String>?,
    ): Int = 0

    private companion object {
        private const val TAG = "AppObserveBridge"
        private const val SETTINGS_GLOBAL_KEY = "app_observe_bridge_enabled"
        private const val BRIDGE_HOST = "127.0.0.1"
        private const val BRIDGE_PORT = 8798

        private var bridge: Closeable? = null

        fun startBridgeIfEnabled(application: Application) {
            if (bridge != null || !isDebuggable(application) || !isRunnerGateEnabled(application)) {
                return
            }
            bridge =
                runCatching {
                    AppObserveBridge.start(
                        application = application,
                        config =
                            AppObserveBridgeConfig(
                                host = BRIDGE_HOST,
                                port = BRIDGE_PORT,
                            ),
                    )
                }.onSuccess {
                    Log.i(TAG, "App Observe Bridge started on $BRIDGE_HOST:$BRIDGE_PORT")
                }.onFailure { error ->
                    Log.w(TAG, "App Observe Bridge failed to start", error)
                }.getOrNull()
        }

        private fun isRunnerGateEnabled(application: Application): Boolean =
            Settings.Global.getInt(
                application.contentResolver,
                SETTINGS_GLOBAL_KEY,
                0,
            ) == 1

        private fun isDebuggable(application: Application): Boolean = application.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
    }
}
