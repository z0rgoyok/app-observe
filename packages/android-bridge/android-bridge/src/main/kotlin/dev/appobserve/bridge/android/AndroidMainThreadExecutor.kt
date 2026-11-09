package dev.appobserve.bridge.android

import android.os.Handler
import android.os.Looper
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Owns deadline-safe admission to the Android main thread.
 *
 * Callers own the Android operation itself; this executor guarantees that an action which missed
 * its deadline is removed or rejected before it can mutate the application later.
 */
internal class AndroidMainThreadExecutor(
    private val handler: Handler = Handler(Looper.getMainLooper()),
) {
    fun <T> execute(
        deadline: MonotonicExecutionDeadline,
        action: () -> T,
    ): T {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            deadline.ensureRemaining("starting action on app main thread")
            return action().also {
                deadline.ensureRemaining("executing action on app main thread")
            }
        }

        val result = AtomicReference<Result<T>>()
        val latch = CountDownLatch(1)
        val guard = MainThreadDeadlineGuard(deadline.deadlineNanos)
        val callback =
            Runnable {
                if (!guard.tryStart(System.nanoTime())) {
                    latch.countDown()
                    return@Runnable
                }
                result.set(runCatching(action))
                latch.countDown()
            }
        if (!handler.post(callback)) {
            guard.cancel()
            throw ScreenBridgeFailure(
                category = "MAIN_THREAD_UNAVAILABLE",
                message = "App main thread rejected embedded bridge action",
            )
        }
        val completed =
            try {
                latch.await(
                    deadline.remainingNanos("waiting for app main thread"),
                    TimeUnit.NANOSECONDS,
                )
            } catch (error: Throwable) {
                guard.cancel()
                handler.removeCallbacks(callback)
                throw error
            }
        if (!completed) {
            guard.cancel()
            handler.removeCallbacks(callback)
            throw deadline.timeoutFailure("waiting for app main thread")
        }
        deadline.ensureRemaining("executing action on app main thread")
        return result.get()?.getOrThrow()
            ?: throw deadline.timeoutFailure("starting action on app main thread")
    }
}
