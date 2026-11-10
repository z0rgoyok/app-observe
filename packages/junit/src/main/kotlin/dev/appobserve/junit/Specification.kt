package dev.appobserve.junit

import org.opentest4j.MultipleFailuresError

/** Создаёт данные сценария и выводит описание подготовки в отчёт JUnit. */
fun <T> given(
    description: String,
    prepare: () -> T,
): T = namedBlock("Given", description, prepare)

/** Выполняет действие ровно один раз; возвращает его наблюдаемый результат. */
fun <T> step(
    description: String,
    action: () -> T,
): T = namedBlock("When", description, action)

/**
 * Выполняет явные assertions и добавляет проверяемое ожидание к сообщению об ошибке.
 * Исходный assertion с expected/actual сохраняется внутри [MultipleFailuresError].
 * Исключения подготовки, таймауты и пропуск JUnit передаются вызывающему коду без изменений.
 */
fun <T> expect(
    description: String,
    assertion: () -> T,
): T =
    namedBlock("Then", description) {
        try {
            assertion()
        } catch (failure: AssertionError) {
            throw MultipleFailuresError(description, listOf(failure))
        }
    }

private fun <T> namedBlock(
    stage: String,
    description: String,
    block: () -> T,
): T {
    require(description.isNotBlank()) { "specification step description must not be blank" }
    println("$stage: $description")
    return block()
}
