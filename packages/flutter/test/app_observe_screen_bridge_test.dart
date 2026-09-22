import 'package:app_observe_flutter/app_observe_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('все активные команды сообщают точную недоступную операцию', () async {
    var frameWaitCount = 0;
    final metrics = FlutterScreenModelQueryMetrics();
    final AppObserveFlutterScreenBridge bridge = FlutterScreenModelProvider(
      queryMetrics: metrics,
      frameWaiter: (_) async => frameWaitCount += 1,
    );
    final budget = BridgeExecutionBudget.start(const Duration(seconds: 3));
    const selector = ScreenSelector(
      kind: ScreenSelectorKind.testTag,
      value: 'product.action',
    );
    final query = ScreenObservationQuery(
      entries: const <ScreenObservationQueryEntry>[
        ScreenObservationQueryEntry(
          id: 'product-action',
          kind: ScreenObservationKind.testTag,
          value: 'product.action',
          match: ScreenObservationMatch.exact,
          normalizeWhitespace: false,
        ),
      ],
    );
    final operations = <({String operation, Future<void> Function() invoke})>[
      (operation: 'awaitIdle', invoke: () => bridge.awaitIdle(budget)),
      (
        operation: 'currentScreenModel',
        invoke: () async {
          await bridge.currentScreenModel(budget);
        },
      ),
      (
        operation: 'querySelectors',
        invoke: () async {
          await bridge.querySelectors(query, budget);
        },
      ),
      (
        operation: 'tap',
        invoke: () async {
          await bridge.tap(selector, budget);
        },
      ),
      (
        operation: 'setFocusedText',
        invoke: () async {
          await bridge.setFocusedText('value', budget);
        },
      ),
      (
        operation: 'scrollTo',
        invoke: () async {
          await bridge.scrollTo(
            selector,
            ScreenScrollTerminalVisibility.presented,
            8,
            budget,
          );
        },
      ),
    ];

    for (final entry in operations) {
      await expectLater(
        entry.invoke(),
        throwsA(
          isA<AppObserveBridgeUnavailableException>().having(
            (error) => error.operation,
            'operation',
            entry.operation,
          ),
        ),
        reason: '${entry.operation} не должна сообщать фиктивный успех',
      );
    }

    expect(frameWaitCount, 0);
    expect(metrics.visits, 0);
    expect(metrics.matchViews, 0);
    expect(metrics.summaryBuilds, 0);
    expect(metrics.fullNodeBuilds, 0);
  });
}
