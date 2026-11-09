package dev.appobserve.bridge.android

internal fun androidComposeActionProofModel(
    proofContext: AndroidComposeActionProofContext,
    matchedNodes: List<ScreenNode>,
    contextNodes: List<ScreenNode> = emptyList(),
    proofState: Map<String, String> = emptyMap(),
): ScreenModel =
    ScreenModel(
        screenId = proofContext.screenId,
        source = "android-compose-semantics-action-proof",
        root =
            ScreenNode(
                stableId = "actionProof",
                role = "actionProof",
                visible = true,
                enabled = true,
                source = "qa-contour",
                state =
                    mapOf(
                        "activityState" to proofContext.activityState,
                        "packageName" to proofContext.packageName,
                        "matchedNodeCount" to matchedNodes.size.toString(),
                    ) + proofState,
                children = (matchedNodes + contextNodes).distinct(),
            ),
    )
