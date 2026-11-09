package dev.appobserve.bridge.android

import java.util.concurrent.atomic.AtomicBoolean

internal class MainThreadDeadlineGuard(
    private val deadlineNanos: Long,
) {
    private val pending = AtomicBoolean(true)

    fun tryStart(nowNanos: Long): Boolean {
        if (nowNanos >= deadlineNanos) {
            pending.compareAndSet(true, false)
            return false
        }
        return pending.compareAndSet(true, false)
    }

    fun cancel(): Boolean = pending.compareAndSet(true, false)
}
