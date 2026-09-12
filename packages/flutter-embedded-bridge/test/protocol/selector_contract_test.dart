import 'dart:convert';
import 'dart:io';

import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

void main() {
  test('screen selector matching supports all wire kinds', () {
    const node = ScreenNode(
      stableId: 'stable',
      testTag: 'tag',
      accessibilityId: 'a11y',
      text: 'Text',
      contentDescription: 'Description',
      role: 'button',
    );

    expect(
        ScreenSelector(kind: ScreenSelectorKind.stableId, value: 'stable')
            .matches(node),
        isTrue);
    expect(
        ScreenSelector(kind: ScreenSelectorKind.testTag, value: 'tag')
            .matches(node),
        isTrue);
    expect(
        ScreenSelector(kind: ScreenSelectorKind.accessibilityId, value: 'a11y')
            .matches(node),
        isTrue);
    expect(
        ScreenSelector(kind: ScreenSelectorKind.text, value: 'Text')
            .matches(node),
        isTrue);
    expect(
        ScreenSelector(
                kind: ScreenSelectorKind.contentDescription,
                value: 'Description')
            .matches(node),
        isTrue);
    expect(
        ScreenSelector(kind: ScreenSelectorKind.role, value: 'button')
            .matches(node),
        isTrue);
  });

  test('default unsupported selectors return typed failures', () async {
    final provider = _UnsupportedProvider();

    expect(
      () => provider.tap(
        const ScreenSelector(kind: ScreenSelectorKind.role, value: 'button'),
        BridgeExecutionBudget.start(const Duration(seconds: 1)),
      ),
      throwsA(isA<BridgeFailure>()),
    );
  });

  test('observation matcher follows the shared contract', () async {
    final contract = jsonDecode(
      await File('../../contracts/ui-observation-matcher.contract.json')
          .readAsString(),
    ) as Map<String, Object?>;
    final cases = contract['cases']! as List<Object?>;

    for (final caseValue in cases) {
      final contractCase = caseValue! as Map<String, Object?>;
      final nodeValue = contractCase['node']! as Map<String, Object?>;
      final node = ScreenNode(
        text: nodeValue['text'] as String?,
        contentDescription: nodeValue['contentDescription'] as String?,
        testTag: nodeValue['testTag'] as String?,
        clickable: nodeValue['clickable']! as bool,
      );
      final queries = (contractCase['queries']! as List<Object?>)
          .cast<Map<String, Object?>>()
          .map(
            (query) => ScreenObservationQueryEntry(
              id: query['id']! as String,
              kind: ScreenObservationKind.fromWireValue(
                query['kind']! as String,
              ),
              value: query['value']! as String,
              match: ScreenObservationMatch.fromWireValue(
                query['match']! as String,
              ),
              normalizeWhitespace: query['normalizeWhitespace']! as bool,
            ),
          )
          .toList(growable: false);

      expect(
        queries.where((query) => query.matches(node)).map((query) => query.id),
        contractCase['expectedBridgeMatcherQueryIds'],
        reason: contractCase['id']! as String,
      );
      expect(
        queries
            .where(
              (query) => query.kind == ScreenObservationKind.resourceId,
            )
            .map((query) => query.kind.wireValue)
            .toSet(),
        (contractCase['unsupportedProviderKinds']! as List<Object?>).toSet(),
        reason: '${contractCase['id']}: unsupported provider kinds',
      );
    }
  });
}

final class _UnsupportedProvider
    implements ScenarioRunnerFlutterScreenModelProvider {
  @override
  Future<void> awaitIdle(BridgeExecutionBudget budget) async {}

  @override
  Future<ScreenModel> currentScreenModel(BridgeExecutionBudget budget) async {
    return ScreenModel(
        source: 'flutter', root: const ScreenNode(stableId: 'root'));
  }

  @override
  Future<ScreenObservationResult> querySelectors(
    ScreenObservationQuery query,
    BridgeExecutionBudget budget,
  ) {
    throw const BridgeFailure(
      category: BridgeFailureCategory.selectorUnsupported,
      message: 'unsupported',
    );
  }

  @override
  Future<ScreenActionResult> tap(
      ScreenSelector selector, BridgeExecutionBudget budget) {
    throw const BridgeFailure(
      category: BridgeFailureCategory.selectorUnsupported,
      message: 'unsupported',
    );
  }

  @override
  Future<ScreenActionResult> setFocusedText(
      String text, BridgeExecutionBudget budget) {
    throw const BridgeFailure(
      category: BridgeFailureCategory.selectorUnsupported,
      message: 'unsupported',
    );
  }

  @override
  Future<ScreenScrollToResult> scrollTo(
    ScreenSelector selector,
    ScreenScrollTerminalVisibility terminalVisibility,
    int gestureCap,
    BridgeExecutionBudget budget,
  ) {
    throw const BridgeFailure(
      category: BridgeFailureCategory.selectorUnsupported,
      message: 'unsupported',
    );
  }
}
