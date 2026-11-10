package dev.appobserve.junit.bridge

/** Тексты узлов, явно помеченных bridge как видимые; скрытые узлы не учитываются. */
fun ScreenModel.visibleTexts(): List<String> = root?.visibleTexts().orEmpty()

private fun UiNode.visibleTexts(): List<String> =
    buildList {
        if (visible == true) text?.let(::add)
        children.forEach { addAll(it.visibleTexts()) }
    }
