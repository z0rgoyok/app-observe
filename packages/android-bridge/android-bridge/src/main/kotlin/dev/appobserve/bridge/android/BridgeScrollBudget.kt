package dev.appobserve.bridge.android

object BridgeScrollBudget {
    const val MIN_GESTURE_CAP = 1
    const val MAX_GESTURE_CAP = 32

    fun requireSupported(gestureCap: Int): Int {
        require(gestureCap in MIN_GESTURE_CAP..MAX_GESTURE_CAP) {
            "gestureCap must be in range $MIN_GESTURE_CAP..$MAX_GESTURE_CAP"
        }
        return gestureCap
    }
}
