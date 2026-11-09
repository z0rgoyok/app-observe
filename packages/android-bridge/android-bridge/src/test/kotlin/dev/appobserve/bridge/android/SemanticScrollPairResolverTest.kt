package dev.appobserve.bridge.android

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class SemanticScrollPairResolverTest {
    @Test
    fun `keeps mutation calculated for each candidate and skips boundary ancestor`() {
        val target = FakeTarget(id = "deliveryTerms")
        val inner = FakeContainer(id = "inner", accepts = false)
        val outer = FakeContainer(id = "outer", accepts = true)

        val selected =
            resolveViableSemanticScrollPair(
                targets = listOf(target),
                ancestorsOf = { sequenceOf(inner to 0, outer to 1) },
                mutationFor = { _, container -> "toward-${container.id}" },
                isViable = { container, _ -> container.accepts },
                targetDistance = { _, container -> if (container == inner) 1f else 2f },
                targetId = FakeTarget::id,
                containerId = FakeContainer::id,
            )

        requireNotNull(selected)
        assertEquals(outer, selected.container)
        assertEquals("toward-outer", selected.mutation)
    }

    @Test
    fun `keeps nearest viable owner even when outer viewport looks closer`() {
        val target = FakeTarget(id = "deliveryTerms")
        val inner = FakeContainer(id = "inner", accepts = true)
        val outer = FakeContainer(id = "outer", accepts = true)

        val selected =
            resolveViableSemanticScrollPair(
                targets = listOf(target),
                ancestorsOf = { sequenceOf(inner to 0, outer to 1) },
                mutationFor = { _, container -> "toward-${container.id}" },
                isViable = { container, _ -> container.accepts },
                targetDistance = { _, container -> if (container == inner) 100f else 0f },
                targetId = FakeTarget::id,
                containerId = FakeContainer::id,
            )

        requireNotNull(selected)
        assertEquals(inner, selected.container)
        assertEquals("toward-inner", selected.mutation)
    }

    @Test
    fun `returns no pair when target has no required mutation`() {
        val target = FakeTarget(id = "already-safe")
        val container = FakeContainer(id = "container", accepts = true)

        val selected =
            resolveViableSemanticScrollPair(
                targets = listOf(target),
                ancestorsOf = { sequenceOf(container to 0) },
                mutationFor = { _, _ -> null },
                isViable = { _, _: String -> true },
                targetDistance = { _, _ -> 0f },
                targetId = FakeTarget::id,
                containerId = FakeContainer::id,
            )

        assertNull(selected)
    }

    private data class FakeTarget(
        val id: String,
    )

    private data class FakeContainer(
        val id: String,
        val accepts: Boolean,
    )
}
