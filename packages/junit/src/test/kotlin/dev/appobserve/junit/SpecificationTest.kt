package dev.appobserve.junit

import org.junit.jupiter.api.Assumptions.assumeTrue
import org.opentest4j.MultipleFailuresError
import org.opentest4j.TestAbortedException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertSame
import kotlin.test.assertTrue

class SpecificationTest {
    /**
     * Сценарий: подготовить значение, изменить его одним действием и проверить результат.
     * Ожидаем: блоки выполняются последовательно, действие вызывается ровно один раз.
     */
    @Test
    fun executesStepsOnceAndReturnsObservedValues() {
        val events = mutableListOf<String>()
        val initial =
            given("Исходное значение — 2") {
                events.add("given")
                2
            }

        val actual =
            step("Прибавить 3") {
                events.add("action")
                initial + 3
            }

        expect("Получено 5; подготовка и действие выполнены по одному разу") {
            assertEquals(5, actual)
            assertEquals(listOf("given", "action"), events)
        }
    }

    /**
     * Сценарий: проверка ожидает 5, действие вернуло 4.
     * Ожидаем: ошибка содержит описание ожидания и исходный assertion с expected/actual.
     */
    @Test
    fun reportsNamedExpectationAndPreservesOriginalAssertion() {
        val original = assertFailsWith<AssertionError> { assertEquals(5, 4) }

        val failure =
            assertFailsWith<MultipleFailuresError> {
                expect("Сумма равна 5") { throw original }
            }

        assertTrue(failure.message.orEmpty().contains("Сумма равна 5"))
        assertSame(original, failure.failures.single())
    }

    /**
     * Сценарий: действие завершилось технической ошибкой, проверка пропущена по условию JUnit.
     * Ожидаем: DSL сохраняет тип и экземпляр ошибки; пропуск остаётся пропуском.
     */
    @Test
    fun preservesExecutionFailuresAndJunitAborts() {
        val original = IllegalStateException("connection unavailable")

        val failure =
            assertFailsWith<IllegalStateException> {
                step("Выполнить запрос") { throw original }
            }
        assertSame(original, failure)
        assertFailsWith<TestAbortedException> {
            expect("Проверка доступного окружения") { assumeTrue(false) }
        }
    }
}
