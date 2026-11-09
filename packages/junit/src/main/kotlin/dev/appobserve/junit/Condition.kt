package dev.appobserve.junit

import java.time.Duration
import java.time.Instant

data class Condition<T>(
    val description: String,
    val read: () -> T,
    val satisfied: (T) -> Boolean,
)

data class ActResult<T>(
    val value: T,
    val priorSatisfied: Boolean,
)

class ConditionTimeoutException(
    message: String,
) : RuntimeException(message)

class ActionFailedException(
    message: String,
    cause: Throwable,
) : RuntimeException(message, cause)

fun <T> waitFor(
    condition: Condition<T>,
    timeout: Duration = Duration.ofSeconds(30),
): T {
    val deadline = Instant.now().plus(timeout)
    while (Instant.now().isBefore(deadline)) {
        val value = condition.read()
        if (condition.satisfied(value)) return value
        Thread.sleep(POLL_INTERVAL_MILLIS)
    }
    throw ConditionTimeoutException("waitFor('${condition.description}') timed out after ${timeout.toMillis()} ms")
}

fun <T> act(
    action: () -> Unit,
    until: Condition<T>,
    timeout: Duration = Duration.ofSeconds(30),
): ActResult<T> {
    val prior =
        try {
            until.satisfied(until.read())
        } catch (error: Throwable) {
            throw ActionFailedException(
                "act('${until.description}') preflight read failed: ${error.message}",
                error,
            )
        }
    try {
        action()
    } catch (error: Throwable) {
        throw ActionFailedException(
            "act('${until.description}') action failed; UI/network not repeated: ${error.message}",
            error,
        )
    }
    return ActResult(value = waitFor(until, timeout), priorSatisfied = prior)
}

private const val POLL_INTERVAL_MILLIS = 50L
