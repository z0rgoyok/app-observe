package dev.appobserve.bridge.android

import java.util.concurrent.ExecutionException
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

internal fun <T> Future<T>.awaitWithinDeadline(
    remainingMillis: Long,
    timeoutFailure: () -> Throwable,
    onTimeout: () -> Unit = {},
    onInterrupted: () -> Unit = {},
): T =
    try {
        get(remainingMillis, TimeUnit.MILLISECONDS)
    } catch (_: TimeoutException) {
        onTimeout()
        throw timeoutFailure()
    } catch (error: ExecutionException) {
        throw error.cause ?: error
    } catch (error: InterruptedException) {
        onInterrupted()
        Thread.currentThread().interrupt()
        throw error
    }
