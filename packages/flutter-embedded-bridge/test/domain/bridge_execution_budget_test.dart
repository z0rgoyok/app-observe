import 'dart:async';

import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

void main() {
  test('semantic progress renews only a live contiguous lease', () {
    var now = Duration.zero;
    final workflow = BridgeExecutionBudget.start(
      const Duration(seconds: 10),
      clock: () => now,
    );
    final progress = workflow.awaitingProgress(const Duration(seconds: 3));

    now = const Duration(seconds: 2);
    expect(progress.acceptProgress(1, 'scroll-progress'), isTrue);
    expect(
      progress.remaining('after first progress'),
      const Duration(seconds: 3),
    );

    now = const Duration(seconds: 4);
    expect(progress.acceptProgress(1, 'duplicate-progress'), isFalse);
    expect(
      progress.remaining('after duplicate progress'),
      const Duration(seconds: 1),
    );

    now = const Duration(seconds: 5);
    expect(
      () => progress.remaining('unchanged observation expired'),
      throwsA(
        isA<BridgeFailure>().having(
          (failure) => failure.category,
          'category',
          BridgeFailureCategory.operationTimeout,
        ),
      ),
    );
  });

  test('semantic progress rejects a skipped sequence', () {
    final progress = BridgeExecutionBudget.start(
      const Duration(seconds: 10),
    ).awaitingProgress(const Duration(seconds: 3));

    expect(
      () => progress.acceptProgress(2, 'skipped-progress'),
      throwsA(isA<StateError>()),
    );
  });

  test('semantic progress cannot extend the hard workflow deadline', () {
    var now = Duration.zero;
    final progress = BridgeExecutionBudget.start(
      const Duration(seconds: 5),
      clock: () => now,
    ).awaitingProgress(const Duration(seconds: 3));

    now = const Duration(seconds: 2);
    expect(progress.acceptProgress(1, 'first-progress'), isTrue);
    now = const Duration(seconds: 4);
    expect(progress.acceptProgress(2, 'second-progress'), isTrue);
    expect(
      progress.remaining('hard deadline'),
      const Duration(seconds: 1),
    );
  });

  test('awaitOperation observes a renewed progress window', () async {
    final workflow = BridgeExecutionBudget.start(
      const Duration(seconds: 1),
    );
    final progress = workflow.awaitingProgress(
      const Duration(milliseconds: 300),
    );
    final operation = Completer<String>();

    Timer(const Duration(milliseconds: 50), () {
      progress.acceptProgress(1, 'scroll-progress');
    });
    Timer(const Duration(milliseconds: 200), () {
      operation.complete('done');
    });

    expect(
      await progress.awaitOperation(operation.future, 'scroll-operation'),
      'done',
    );
  });
}
