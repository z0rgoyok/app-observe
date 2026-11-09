package dev.appobserve.bridge.android

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.View

internal fun View.isReliablyOwnedBy(
    activity: Activity,
    activityDecorRoot: View,
): Boolean {
    if (context.containsActivity(activity)) return true
    val activityToken = activityDecorRoot.applicationWindowToken ?: activityDecorRoot.windowToken
    val candidateToken = applicationWindowToken ?: windowToken
    return activityToken != null && candidateToken == activityToken
}

private fun Context.containsActivity(activity: Activity): Boolean {
    var candidate: Context? = this
    val visited = mutableSetOf<Context>()
    while (candidate != null && visited.add(candidate)) {
        if (candidate === activity) return true
        candidate = (candidate as? ContextWrapper)?.baseContext
    }
    return false
}
