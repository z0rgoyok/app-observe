package dev.appobserve.bridge.android

internal enum class ActivityLifecycleState(
    val wireValue: String,
) {
    CREATED("created"),
    STARTED("started"),
    RESUMED("resumed"),
    PAUSED("paused"),
    STOPPED("stopped"),
    DESTROYED("destroyed"),
}

internal data class TrackedActivity<T>(
    val activity: T?,
    val state: ActivityLifecycleState,
)

internal class LatestResumedActivityTracker<T> {
    private data class Record(
        val state: ActivityLifecycleState,
        val lastEventOrder: Long,
        val lastResumeOrder: Long,
    )

    private val records = linkedMapOf<T, Record>()
    private var eventOrder = 0L
    private var resumeOrder = 0L

    @Synchronized
    fun update(
        activity: T,
        state: ActivityLifecycleState,
    ) {
        eventOrder += 1
        val previous = records[activity]
        records[activity] =
            Record(
                state = state,
                lastEventOrder = eventOrder,
                lastResumeOrder =
                    if (state == ActivityLifecycleState.RESUMED) {
                        resumeOrder += 1
                        resumeOrder
                    } else {
                        previous?.lastResumeOrder ?: 0L
                    },
            )
    }

    @Synchronized
    fun destroy(activity: T) {
        records.remove(activity)
        eventOrder += 1
    }

    @Synchronized
    fun current(): TrackedActivity<T> {
        val resumed =
            records.entries
                .asSequence()
                .filter { (_, record) -> record.state == ActivityLifecycleState.RESUMED }
                .maxByOrNull { (_, record) -> record.lastResumeOrder }
        val selected = resumed ?: records.entries.maxByOrNull { (_, record) -> record.lastEventOrder }
        return if (selected == null) {
            TrackedActivity(activity = null, state = ActivityLifecycleState.DESTROYED)
        } else {
            TrackedActivity(activity = selected.key, state = selected.value.state)
        }
    }
}
