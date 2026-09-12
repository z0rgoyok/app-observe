import '../../protocol/generated/bridge_dtos.dart';
import 'bridge_config.dart';
import '../../domain/bridge_error.dart';
import '../bridge_payload_shape_policy.dart';
import '../../protocol/bridge_protocol.dart';
import '../../domain/screen_model.dart';

Map<String, Object?> healthResponse(
  ScenarioRunnerFlutterBridgeConfig config, {
  Iterable<String> additionalCapabilities = const <String>[],
}) {
  return <String, Object?>{
    'bridgeVersion': config.bridgeVersion,
    'protocolVersion': protocolVersion,
    'backend': bridgeBackend,
    'modelLevel': modelLevel,
    'scope': scope,
    'capabilities': <String>[
      ...bridgeCapabilities,
      ...additionalCapabilities,
    ],
    'failureCategories': bridgeFailureCategories,
  };
}

Map<String, Object?> queryResponse(
  ScenarioRunnerFlutterBridgeConfig config,
  ScreenObservationResult result,
) {
  return <String, Object?>{
    'backend': bridgeBackend,
    'modelLevel': modelLevel,
    'scope': scope,
    'capturedAtEpochMs': result.capturedAtEpochMs,
    'screenId': result.screenId,
    'source': result.source,
    'projections': result.projections
        .map(
          (projection) => ObservationProjectionDto(
            queryId: projection.queryId,
            matchedCount: projection.matchedCount,
            nodes: projection.nodes.map((node) => _nodeDto(node)).toList(),
          ).toJson(),
        )
        .toList(),
  };
}

Map<String, Object?> snapshotResponse(
  ScenarioRunnerFlutterBridgeConfig config,
  ScreenModel model,
) {
  return <String, Object?>{
    'backend': bridgeBackend,
    'modelLevel': modelLevel,
    'scope': scope,
    'snapshot': _modelToJson(model),
  };
}

Map<String, Object?> actionResponse(
  ScenarioRunnerFlutterBridgeConfig config,
  ScreenActionResult result,
) {
  return <String, Object?>{
    'status': result.status,
    'stopReason': result.stopReason,
    'attempts': result.attempts,
    'backend': bridgeBackend,
    'modelLevel': modelLevel,
    'scope': scope,
    'screenId': result.proofModel.screenId,
    'source': result.proofModel.source,
    'matchedCount': result.matchedNodes.length,
    'nodes': result.matchedNodes.map(_nodeSummaryToJson).toList(),
    'proofSnapshot': _modelToJson(result.proofModel),
  };
}

Map<String, Object?> scrollToResponse(
  ScenarioRunnerFlutterBridgeConfig config,
  ScreenScrollToResult result,
) {
  return <String, Object?>{
    'status': result.status,
    'stopReason': result.stopReason,
    'attempts': result.attempts,
    'backend': bridgeBackend,
    'modelLevel': modelLevel,
    'scope': scope,
    'screenId': result.proofModel.screenId,
    'source': result.proofModel.source,
    'matchedCount': result.matchedNodes.length,
    'nodes': result.matchedNodes.map(_nodeSummaryToJson).toList(),
    'proofSnapshot': _modelToJson(result.proofModel),
    'scrollBudget': ScrollBudgetDto(
      requestedGestureCap: result.scrollBudget.requestedGestureCap,
      appliedGestureCap: result.scrollBudget.appliedGestureCap,
      performedSwipes: result.scrollBudget.performedSwipes,
    ).toJson(),
  };
}

Map<String, Object?> errorResponse(
  ScenarioRunnerFlutterBridgeConfig config,
  BridgeError error,
) {
  return <String, Object?>{
    'backend': bridgeBackend,
    'modelLevel': modelLevel,
    'error': ErrorDto(
      category: error.category,
      message: error.message,
      parameters: error.parameters,
      exceptionClass: error.exceptionClass,
      stackTrace: error.stackTrace,
    ).toJson(),
  };
}

ScreenSelector selectorFromJson(Map<String, Object?> json) {
  final dto = SelectorDto.fromJson(json);
  if (dto.value.isEmpty) throw ArgumentError('selector value is required');
  return ScreenSelector(
      kind: ScreenSelectorKind.fromWireValue(dto.kind.value), value: dto.value);
}

ScreenObservationQuery observationQueryFromJson(Map<String, Object?> json) {
  final values = json['queries'];
  if (values is! List<Object?> || values.isEmpty) {
    throw ArgumentError('queries array is required');
  }
  final entries = values.map((value) {
    if (value is! Map<String, Object?>) {
      throw ArgumentError('query entry must be an object');
    }
    final dto = ObservationQueryDto.fromJson(value);
    if (dto.id.isEmpty || dto.value.isEmpty) {
      throw ArgumentError('query id and value are required');
    }
    return ScreenObservationQueryEntry(
      id: dto.id,
      kind: ScreenObservationKind.fromWireValue(dto.kind.value),
      value: dto.value,
      match: ScreenObservationMatch.fromWireValue(dto.match.value),
      normalizeWhitespace: dto.normalizeWhitespace,
      within:
          dto.within == null ? null : selectorFromJson(dto.within!.toJson()),
    );
  }).toList(growable: false);
  if (entries.map((entry) => entry.id).toSet().length != entries.length) {
    throw ArgumentError('query ids must be unique');
  }
  return ScreenObservationQuery(entries: entries);
}

Map<String, Object?> _modelToJson(ScreenModel model) {
  final modelJson = ScreenModelDto(
    screenId: model.screenId,
    source: model.source,
    capturedAtEpochMs: model.capturedAtEpochMs,
    root: _nodeDto(model.root, includeChildren: true),
  ).toJson();
  BridgeScreenModelShapePolicy.validateSerializedJson(modelJson);
  return modelJson;
}

Map<String, Object?> _nodeSummaryToJson(ScreenNode node) =>
    _nodeDto(node).toJson();

UiNodeDto _nodeDto(ScreenNode node, {bool includeChildren = false}) {
  final bounds = node.bounds;
  return UiNodeDto(
    stableId: node.stableId,
    testTag: node.testTag,
    accessibilityId: node.accessibilityId,
    text: node.text,
    contentDescription: node.contentDescription,
    role: node.role,
    state: node.state,
    bounds: bounds == null
        ? null
        : BoundsDto(
            left: bounds.left,
            top: bounds.top,
            right: bounds.right,
            bottom: bounds.bottom,
          ),
    visible: node.visible,
    scrollable: node.scrollable,
    clickable: node.clickable,
    enabled: node.enabled,
    source: node.source,
    children: includeChildren
        ? node.children
            .map((child) => _nodeDto(child, includeChildren: true))
            .toList()
        : null,
  );
}
