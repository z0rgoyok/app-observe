package dev.appobserve.bridge.android

import java.io.Closeable
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ExecutorService
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

internal object BridgeBoundedExecutorPolicy {
    const val clientThreads = 8
    const val clientQueueCapacity = 32
    const val providerThreads = 4
    const val providerQueueCapacity = 16
    const val responseThreads = 4
    const val responseQueueCapacity = 16

    fun clientExecutor(): ExecutorService =
        boundedExecutor(
            threadNamePrefix = "tich-bridge-client",
            threads = clientThreads,
            queueCapacity = clientQueueCapacity,
        )

    fun providerExecutor(): ExecutorService =
        boundedExecutor(
            threadNamePrefix = "tich-bridge-provider",
            threads = providerThreads,
            queueCapacity = providerQueueCapacity,
        )

    fun responseExecutor(): ExecutorService =
        boundedExecutor(
            threadNamePrefix = "tich-bridge-response",
            threads = responseThreads,
            queueCapacity = responseQueueCapacity,
        )

    private fun boundedExecutor(
        threadNamePrefix: String,
        threads: Int,
        queueCapacity: Int,
    ): ExecutorService {
        val counter = AtomicInteger(0)
        return ThreadPoolExecutor(
            threads,
            threads,
            0L,
            TimeUnit.MILLISECONDS,
            ArrayBlockingQueue(queueCapacity),
            { runnable ->
                Thread(
                    runnable,
                    "$threadNamePrefix-${counter.incrementAndGet()}",
                ).apply {
                    isDaemon = true
                }
            },
            ThreadPoolExecutor.AbortPolicy(),
        )
    }
}

internal class DeadlineBoundProviderExecutor(
    private val executor: ExecutorService = BridgeBoundedExecutorPolicy.providerExecutor(),
) : Closeable {
    fun <T> invoke(
        deadline: MonotonicExecutionDeadline,
        phase: String,
        operation: () -> T,
    ): T {
        deadline.ensureRemaining("$phase admission")
        val future =
            try {
                executor.submit<T> {
                    deadline.ensureRemaining("$phase start")
                    operation()
                }
            } catch (_: RejectedExecutionException) {
                throw capacityFailure(phase)
            }
        return await(future, deadline, phase)
    }

    override fun close() {
        executor.shutdownNow()
    }

    private fun <T> await(
        future: Future<T>,
        deadline: MonotonicExecutionDeadline,
        phase: String,
    ): T =
        future.awaitWithinDeadline(
            remainingMillis = deadline.remainingMillis(phase),
            timeoutFailure = { deadline.timeoutFailure(phase) },
            onTimeout = { future.cancel(true) },
            onInterrupted = { future.cancel(true) },
        )

    private fun capacityFailure(phase: String): ScreenBridgeFailure =
        ScreenBridgeFailure(
            statusCode = 503,
            category = "BRIDGE_UNAVAILABLE",
            message = "Embedded bridge provider capacity exhausted during $phase",
        )
}
