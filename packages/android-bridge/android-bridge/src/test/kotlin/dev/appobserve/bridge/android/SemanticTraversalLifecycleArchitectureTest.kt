package dev.appobserve.bridge.android

import java.nio.file.Files
import java.nio.file.Path
import kotlin.io.path.readText
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class SemanticTraversalLifecycleArchitectureTest {
    @Test
    fun `Compose adapter delegates the finite traversal lifecycle to the shared workflow`() {
        val moduleRoot = appEmbeddedBridgeRoot()
        val engine =
            moduleRoot
                .resolve(
                    "src/main/kotlin/dev/appobserve/bridge/android/AndroidComposeSemanticScrollEngine.kt",
                ).readText()

        assertTrue("SemanticTraversalWorkflow" in engine)
        assertFalse("SemanticTraversalStateMachine" in engine)
        assertFalse("runBoundedScrollLoop" in engine)
    }

    @Test
    fun `semantic traversal production and tests contain only statically finite repetition`() {
        val bridgeRoot = appEmbeddedBridgeRoot()
        val traversalRoot = bridgeRoot.parent.resolve("semantic-traversal")
        val sources =
            listOf(
                bridgeRoot.resolve("src/main/kotlin/dev/appobserve/bridge/android/AndroidComposeSemanticScrollEngine.kt"),
                bridgeRoot.resolve("src/main/kotlin/dev/appobserve/bridge/android/BoundedScrollLoop.kt"),
                bridgeRoot.resolve(
                    "src/test/kotlin/dev/appobserve/bridge/android/AndroidComposeSemanticScrollEngineTest.kt",
                ),
                bridgeRoot.resolve(
                    "src/test/kotlin/dev/appobserve/bridge/android/BoundedScrollLoopTest.kt",
                ),
            ).filter(Files::exists) + kotlinSources(traversalRoot.resolve("src/main/kotlin")) +
                kotlinSources(traversalRoot.resolve("src/test/kotlin"))

        assertTrue(sources.isNotEmpty())
        sources.forEach { source ->
            val text = source.readText()
            assertFalse(Regex("""while\s*\(\s*true\s*\)""").containsMatchIn(text), source.toString())
            assertFalse(Regex("""for\s*\(\s*;\s*;\s*\)""").containsMatchIn(text), source.toString())
            assertFalse(Regex("""\btailrec\b""").containsMatchIn(text), source.toString())
            assertNoDirectRecursion(source, text)
        }
    }

    private fun appEmbeddedBridgeRoot(): Path {
        val current = Path.of("").toAbsolutePath().normalize()
        return listOf(
            current,
            current.resolve("bridge-android"),
        ).single { candidate -> Files.isDirectory(candidate.resolve("src/main/kotlin")) }
    }

    private fun kotlinSources(root: Path): List<Path> {
        if (!Files.isDirectory(root)) return emptyList()
        return Files.walk(root).use { paths ->
            paths
                .filter { path -> Files.isRegularFile(path) && path.fileName.toString().endsWith(".kt") }
                .sorted()
                .toList()
        }
    }

    private fun assertNoDirectRecursion(
        source: Path,
        text: String,
    ) {
        val declarations =
            Regex(
                """fun\s+(?:<[^>]+>\s*)?(?:[A-Za-z0-9_?.<>]+\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\([^)]*\)[^{=]*\{""",
            )
        declarations.findAll(text).forEach { declaration ->
            val name = declaration.groupValues[1]
            val body = functionBody(text, declaration.range.last)
            val selfCall = Regex("""(?<![A-Za-z0-9_.])${Regex.escape(name)}\s*\(""")
            assertFalse(selfCall.containsMatchIn(body), "$source: direct recursion in $name")
        }
    }

    private fun functionBody(
        text: String,
        openingBrace: Int,
    ): String {
        var depth = 0
        for (index in openingBrace until text.length) {
            when (text[index]) {
                '{' -> {
                    depth += 1
                }

                '}' -> {
                    depth -= 1
                    if (depth == 0) return text.substring(openingBrace + 1, index)
                }
            }
        }
        return text.substring(openingBrace + 1)
    }
}
