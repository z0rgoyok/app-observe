import 'bridge_config.dart';
import 'bridge_error.dart';
import 'bridge_payload_shape_policy.dart';
import 'bridge_protocol.dart';
import 'screen_model.dart';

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
          (projection) => <String, Object?>{
            'queryId': projection.queryId,
            'matchedCount': projection.matchedCount,
            'nodes': projection.nodes.map(_nodeSummaryToJson).toList(),
          },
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
    'scrollBudget': <String, Object?>{
      'requestedGestureCap': result.scrollBudget.requestedGestureCap,
      'appliedGestureCap': result.scrollBudget.appliedGestureCap,
      'performedSwipes': result.scrollBudget.performedSwipes,
    },
  };
}

Map<String, Object?> errorResponse(
  ScenarioRunnerFlutterBridgeConfig config,
  BridgeError error,
) {
  return <String, Object?>{
    'backend': bridgeBackend,
    'modelLevel': modelLevel,
    'error': <String, Object?>{
      'category': error.category,
      'message': error.message,
      'parameters': error.parameters,
      if (error.exceptionClass != null) 'exceptionClass': error.exceptionClass,
      if (error.stackTrace != null) 'stackTrace': error.stackTrace,
    },
  };
}

ScreenSelector selectorFromJson(Map<String, Object?> json) {
  final kind = json['kind'];
  final value = json['value'];
  if (kind is! String || value is! String || value.isEmpty) {
    throw ArgumentError('selector kind and value are required');
  }
  return ScreenSelector(
      kind: ScreenSelectorKind.fromWireValue(kind), value: value);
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
    final id = value['id'];
    final kind = value['kind'];
    final queryValue = value['value'];
    final match = value['match'];
    final normalizeWhitespace = value['normalizeWhitespace'];
    final within = value['within'];
    if (id is! String ||
        id.isEmpty ||
        kind is! String ||
        queryValue is! String ||
        queryValue.isEmpty ||
        match is! String ||
        normalizeWhitespace is! bool) {
      throw ArgumentError(
          'query id, kind, value, match and normalizeWhitespace are required');
    }
    final withinSelector = switch (within) {
      null => null,
      Map<String, Object?> value => value,
      _ => throw ArgumentError('query within must be a selector object'),
    };
    return ScreenObservationQueryEntry(
      id: id,
      kind: ScreenObservationKind.fromWireValue(kind),
      value: queryValue,
      match: ScreenObservationMatch.fromWireValue(match),
      normalizeWhitespace: normalizeWhitespace,
      within: withinSelector == null ? null : selectorFromJson(withinSelector),
    );
  }).toList(growable: false);
  if (entries.map((entry) => entry.id).toSet().length != entries.length) {
    throw ArgumentError('query ids must be unique');
  }
  return ScreenObservationQuery(entries: entries);
}

Map<String, Object?> _modelToJson(ScreenModel model) {
  final modelJson = <String, Object?>{
    'screenId': model.screenId,
    'source': model.source,
    'capturedAtEpochMs': model.capturedAtEpochMs,
    'root': _nodeTreeToJson(model.root),
  };
  BridgeScreenModelShapePolicy.validateSerializedJson(modelJson);
  return modelJson;
}

Map<String, Object?> _nodeTreeToJson(ScreenNode node) {
  return <String, Object?>{
    ..._nodeSummaryToJson(node),
    'state': node.state,
    'children': node.children.map(_nodeTreeToJson).toList(),
  };
}

Map<String, Object?> _nodeSummaryToJson(ScreenNode node) {
  return <String, Object?>{
    'stableId': node.stableId,
    'testTag': node.testTag,
    'accessibilityId': node.accessibilityId,
    'text': node.text,
    'contentDescription': node.contentDescription,
    'role': node.role,
    'state': node.state,
    'bounds': node.bounds == null ? null : _boundsToJson(node.bounds!),
    'visible': node.visible,
    'scrollable': node.scrollable,
    'clickable': node.clickable,
    'enabled': node.enabled,
    'source': node.source,
  };
}

Map<String, Object?> _boundsToJson(ScreenBounds bounds) {
  return <String, Object?>{
    'left': bounds.left,
    'top': bounds.top,
    'right': bounds.right,
    'bottom': bounds.bottom,
  };
}
