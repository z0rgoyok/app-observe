package dev.appobserve.bridge.android

internal fun composeSemanticsSnapshotSignature(nodes: List<ScreenNode>): Int = nodes.hashCode()

internal fun isAndroidComposeUiReady(
    activityPresent: Boolean,
    activityState: String,
    activityDecorReady: Boolean,
    readyWindowRootCount: Int,
    readyComposeRootCount: Int,
): Boolean =
    activityPresent &&
        activityState == "resumed" &&
        activityDecorReady &&
        readyWindowRootCount > 0 &&
        readyComposeRootCount > 0

internal fun <A, R> selectRootsForTrackedResumedActivity(
    trackedActivity: TrackedActivity<A>,
    activityDecorRoot: R?,
    candidateRoots: List<R>,
    isReliablyOwnedBy: (R, A) -> Boolean,
): List<R> {
    val activity = trackedActivity.activity ?: return emptyList()
    if (trackedActivity.state != ActivityLifecycleState.RESUMED || activityDecorRoot == null) {
        return emptyList()
    }
    return listOf(activityDecorRoot) +
        candidateRoots.filter { candidate ->
            candidate == activityDecorRoot || isReliablyOwnedBy(candidate, activity)
        }
}

internal data class AndroidComposeUiReadinessSnapshot(
    val ready: Boolean,
    val activityState: String,
    val windowRootCount: Int,
    val readyWindowRootCount: Int,
    val readyComposeRootCount: Int,
    val signature: String,
) {
    fun describe(): String =
        "activityState=$activityState windowRoots=$windowRootCount " +
            "readyWindowRoots=$readyWindowRootCount readyComposeRoots=$readyComposeRootCount"

    companion object {
        fun absent(activityState: String): AndroidComposeUiReadinessSnapshot =
            AndroidComposeUiReadinessSnapshot(
                ready = false,
                activityState = activityState,
                windowRootCount = 0,
                readyWindowRootCount = 0,
                readyComposeRootCount = 0,
                signature = "absent",
            )
    }
}
