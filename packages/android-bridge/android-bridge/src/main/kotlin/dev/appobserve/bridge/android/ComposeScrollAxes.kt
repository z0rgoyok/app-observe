package dev.appobserve.bridge.android

import androidx.compose.ui.semantics.SemanticsConfiguration
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull

/** A non-overflowing scroll modifier clips content but cannot provide corrective movement. */
internal fun SemanticsConfiguration.interactionScrollAxes(): ScrollTargetAxes =
    ScrollTargetAxes(
        horizontal = (getOrNull(SemanticsProperties.HorizontalScrollAxisRange)?.maxValue() ?: 0f) > 0f,
        vertical = (getOrNull(SemanticsProperties.VerticalScrollAxisRange)?.maxValue() ?: 0f) > 0f,
    )
