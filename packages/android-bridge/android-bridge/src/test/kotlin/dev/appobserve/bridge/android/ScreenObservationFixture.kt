package dev.appobserve.bridge.android

internal fun screenObservationResult(
    model: ScreenModel,
    query: ScreenObservationQuery,
    nodes: (ScreenObservationQueryEntry) -> List<ScreenNode>,
): ScreenObservationResult =
    ScreenObservationResult(
        capturedAtEpochMs = model.capturedAtEpochMs,
        screenId = model.screenId,
        source = model.source,
        projections =
            query.entries.map { entry ->
                ScreenObservationProjection(
                    queryId = entry.id,
                    nodes = nodes(entry),
                )
            },
    )
