package dev.appobserve.bridge.android

import androidx.compose.ui.semantics.ScrollAxisRange
import androidx.compose.ui.semantics.SemanticsConfiguration
import androidx.compose.ui.semantics.SemanticsProperties
import kotlin.test.Test
import kotlin.test.assertEquals

class ComposeScrollAxesTest {
    @Test
    fun `a fitting horizontal row adds no artificial horizontal interaction inset`() {
        val config = SemanticsConfiguration()
        config[SemanticsProperties.HorizontalScrollAxisRange] = ScrollAxisRange({ 0f }, { 0f }, false)
        config[SemanticsProperties.VerticalScrollAxisRange] = ScrollAxisRange({ 20f }, { 100f }, false)

        assertEquals(ScrollTargetAxes(horizontal = false, vertical = true), config.interactionScrollAxes())
    }

    @Test
    fun `an overflowing horizontal row keeps its interaction axis at the first item`() {
        val config = SemanticsConfiguration()
        config[SemanticsProperties.HorizontalScrollAxisRange] = ScrollAxisRange({ 0f }, { 100f }, false)

        assertEquals(ScrollTargetAxes(horizontal = true, vertical = false), config.interactionScrollAxes())
    }
}
