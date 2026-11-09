package dev.appobserve.bridge.android

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ScreenScrollConditionTest {
    @Test
    fun `all text condition requires every expected value in one observation`() {
        val condition =
            ScreenScrollCondition.Texts(
                texts = listOf("Стоимость доставки", "Выбрать"),
                mode = ScreenTextConditionMode.ALL,
                match = ScreenTextConditionMatch.CONTAINS,
                normalizeWhitespace = true,
            )

        assertTrue(
            condition.isSatisfiedByEligibleNodes(
                listOf(
                    ScreenNode(text = "Стоимость\nдоставки: 350 ₽"),
                    ScreenNode(contentDescription = "Выбрать способ доставки"),
                ),
            ),
        )
        assertFalse(
            condition.isSatisfiedByEligibleNodes(
                listOf(ScreenNode(text = "Стоимость доставки: 350 ₽")),
            ),
        )
    }

    @Test
    fun `any text condition accepts one visible matching value`() {
        val condition =
            ScreenScrollCondition.Texts(
                texts = listOf("Курьер", "Самовывоз"),
                mode = ScreenTextConditionMode.ANY,
                match = ScreenTextConditionMatch.EXACT,
                normalizeWhitespace = false,
            )

        assertTrue(condition.isSatisfiedByEligibleNodes(listOf(ScreenNode(text = "Самовывоз"))))
        assertFalse(condition.isSatisfiedByEligibleNodes(listOf(ScreenNode(text = "Доставка"))))
    }

    @Test
    fun `text matching normalizes whitespace only when requested`() {
        val withNormalization =
            ScreenScrollCondition.Texts(
                texts = listOf("Оформление заказа"),
                mode = ScreenTextConditionMode.ALL,
                match = ScreenTextConditionMatch.EXACT,
                normalizeWhitespace = true,
            )
        val withoutNormalization = withNormalization.copy(normalizeWhitespace = false)
        val nodes = listOf(ScreenNode(text = "  Оформление\nзаказа  "))

        assertTrue(withNormalization.isSatisfiedByEligibleNodes(nodes))
        assertFalse(withoutNormalization.isSatisfiedByEligibleNodes(nodes))
    }
}
