import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:scenario_runner_flutter_embedded_bridge/src/infrastructure/http/screen_model_json_codec.dart'
    as codec;
import 'package:test/test.dart';

void main() {
  test('query response includes only matched projections', () {
    final model = _model();
    final response = codec.queryResponse(
      const ScenarioRunnerFlutterBridgeConfig(),
      ScreenObservationResult(
        capturedAtEpochMs: model.capturedAtEpochMs,
        screenId: model.screenId,
        source: model.source,
        projections: <ScreenObservationProjection>[
          ScreenObservationProjection(
            queryId: 'pay',
            matchedCount: 1,
            nodes: <ScreenNode>[model.root.children.single],
          ),
        ],
      ),
    );

    expect(response['capturedAtEpochMs'], 1710000000123);
    final projections = response['projections'] as List<Object?>;
    final projection = projections.single as Map<String, Object?>;
    expect(projection['queryId'], 'pay');
    expect(projection['matchedCount'], 1);
    expect(
        (projection['nodes'] as List).single, containsPair('testTag', 'pay'));
    expect(response, isNot(contains('proofSnapshot')));
  });

  test('snapshot response owns the full structural tree', () {
    final response = codec.snapshotResponse(
      const ScenarioRunnerFlutterBridgeConfig(),
      _model(),
    );

    final snapshot = response['snapshot'] as Map<String, Object?>;
    expect(snapshot['capturedAtEpochMs'], 1710000000123);
    final root = snapshot['root'] as Map<String, Object?>;
    expect(root['state'], containsPair('route', 'checkout'));
    expect(root['children'], isNotEmpty);
  });

  test('action response includes proof snapshot', () {
    final model = _model();
    final response = codec.actionResponse(
      const ScenarioRunnerFlutterBridgeConfig(),
      ScreenActionResult(
        status: 'success',
        stopReason: 'FOUND',
        attempts: 1,
        proofModel: model,
        matchedNodes: <ScreenNode>[model.root.children.single],
      ),
    );

    expect(response['status'], 'success');
    expect(response['proofSnapshot'], isA<Map<String, Object?>>());
  });

  test('scroll response makes the applied gesture budget explicit', () {
    final model = _model();
    final response = codec.scrollToResponse(
      const ScenarioRunnerFlutterBridgeConfig(),
      ScreenScrollToResult(
        status: 'success',
        stopReason: 'FOUND',
        attempts: 1,
        proofModel: model,
        matchedNodes: <ScreenNode>[model.root.children.single],
        scrollBudget: const ScreenScrollBudget(
          requestedGestureCap: 8,
          appliedGestureCap: 8,
          performedSwipes: 0,
        ),
      ),
    );

    expect(response['scrollBudget'], <String, Object?>{
      'requestedGestureCap': 8,
      'appliedGestureCap': 8,
      'performedSwipes': 0,
    });
  });

  test('error response preserves structured bridge diagnostics', () {
    final response = codec.errorResponse(
      const ScenarioRunnerFlutterBridgeConfig(),
      const BridgeError(
        category: BridgeFailureCategory.targetAbsent,
        message: 'virtualized target was not materialized',
        parameters: <String, String>{
          'materializationOutcome': 'gesture-cap-exhausted',
          'performedSwipes': '8',
          'candidateCount': '2',
        },
      ),
    );

    final error = response['error'] as Map<String, Object?>;
    expect(error['parameters'], <String, String>{
      'materializationOutcome': 'gesture-cap-exhausted',
      'performedSwipes': '8',
      'candidateCount': '2',
    });
  });

  test('selector parser accepts all wire selector kinds', () {
    for (final kind in ScreenSelectorKind.values) {
      final selector = codec.selectorFromJson(<String, Object?>{
        'kind': kind.wireValue,
        'value': 'target',
      });

      expect(selector.kind, kind);
      expect(selector.value, 'target');
    }
  });

  test('observation query parser preserves match semantics', () {
    final query = codec.observationQueryFromJson(<String, Object?>{
      'queries': <Object?>[
        <String, Object?>{
          'id': 'title',
          'kind': 'text',
          'value': '  Pay   now ',
          'match': 'contains',
          'normalizeWhitespace': true,
        },
      ],
    });

    final entry = query.entries.single;
    expect(entry.id, 'title');
    expect(entry.kind, ScreenObservationKind.text);
    expect(entry.match, ScreenObservationMatch.contains);
    expect(
      entry.matches(const ScreenNode(text: 'Pay now')),
      isTrue,
    );
  });
}

ScreenModel _model() {
  return ScreenModel(
    screenId: 'checkout',
    source: 'flutter',
    capturedAtEpochMs: 1710000000123,
    root: const ScreenNode(
      stableId: 'root',
      state: <String, String>{'route': 'checkout'},
      children: <ScreenNode>[
        ScreenNode(
          stableId: 'pay-node',
          testTag: 'pay',
          text: 'Pay',
          bounds: ScreenBounds(left: 1, top: 2, right: 3, bottom: 4),
          visible: true,
          source: 'flutter',
        ),
      ],
    ),
  );
}
