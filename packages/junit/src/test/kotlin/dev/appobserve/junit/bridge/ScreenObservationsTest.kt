package dev.appobserve.junit.bridge

import dev.appobserve.junit.expect
import dev.appobserve.junit.given
import dev.appobserve.junit.step
import kotlin.test.Test
import kotlin.test.assertEquals

class ScreenObservationsTest {
    /**
     * Сценарий: снимок содержит видимый текст, скрытый текст и текст с неизвестной видимостью.
     * Ожидаем: результат содержит только явно видимый текст, включая вложенные узлы.
     */
    @Test
    fun excludesHiddenAndUnconfirmedTextsFromScreenObservations() {
        val screen =
            given("Вложенный видимый узел и два текста, видимость которых не подтверждена") {
                ScreenModel(
                    screenId = "example",
                    source = "test",
                    capturedAtEpochMs = 1,
                    root =
                        UiNode(
                            children =
                                listOf(
                                    UiNode(children = listOf(UiNode(text = "Visible", visible = true))),
                                    UiNode(text = "Hidden", visible = false),
                                    UiNode(text = "Unknown"),
                                ),
                        ),
                )
            }

        val texts = step("Прочитать тексты видимых узлов") { screen.visibleTexts() }

        expect("Скрытый и неподтверждённый тексты отсутствуют в результате") {
            assertEquals(listOf("Visible"), texts)
        }
    }
}
