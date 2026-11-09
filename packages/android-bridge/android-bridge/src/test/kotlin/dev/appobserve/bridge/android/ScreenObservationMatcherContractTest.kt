package dev.appobserve.bridge.android

import org.json.JSONArray
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals

class ScreenObservationMatcherContractTest {
    @Test
    fun `embedded matcher follows the shared observation contract`() {
        val contract =
            JSONObject(
                requireNotNull(javaClass.getResourceAsStream("/ui-observation-matcher.contract.json"))
                    .bufferedReader()
                    .use { reader -> reader.readText() },
            )

        contract.getJSONArray("cases").objects().forEach { case ->
            val nodeJson = case.getJSONObject("node")
            val node =
                ScreenNode(
                    text = nodeJson.optionalString("text"),
                    contentDescription = nodeJson.optionalString("contentDescription"),
                    testTag = nodeJson.optionalString("testTag"),
                    clickable = nodeJson.optBoolean("clickable"),
                )
            val queries =
                case.getJSONArray("queries").objects().map { query ->
                    ScreenObservationQueryEntry(
                        id = query.getString("id"),
                        kind =
                            ScreenObservationKind.entries.single { kind ->
                                kind.wireValue == query.getString("kind")
                            },
                        value = query.getString("value"),
                        match =
                            ScreenObservationMatch.entries.single { match ->
                                match.wireValue == query.getString("match")
                            },
                        normalizeWhitespace = query.getBoolean("normalizeWhitespace"),
                    )
                }

            val matchedIds = queries.filter { query -> query.matches(node) }.map(ScreenObservationQueryEntry::id)

            assertEquals(
                case.getJSONArray("expectedBridgeMatcherQueryIds").strings(),
                matchedIds,
                case.getString("id"),
            )
            assertEquals(
                case.getJSONArray("unsupportedProviderKinds").strings(),
                queries
                    .filter { query -> query.kind == ScreenObservationKind.RESOURCE_ID }
                    .map { query -> query.kind.wireValue }
                    .distinct(),
                "${case.getString("id")}: unsupported provider kinds",
            )
        }
    }
}

private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)

private fun JSONArray.strings(): List<String> = (0 until length()).map(::getString)

private fun JSONObject.optionalString(key: String): String? = if (!has(key) || isNull(key)) null else getString(key)
