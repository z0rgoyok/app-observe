import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

import '../support/application_network_binding_fixtures.dart';
import '../support/bounded_wait.dart';

void main() {
  test(
    'owns bridge and releases the start barrier after exact activation',
    () async {
      final runtime = _runtime();
      addTearDown(runtime.close);

      await runtime.start();

      expect(runtime.isStarted, isTrue);
      expect(runtime.port, isNotNull);

      await runtime.networkBindingControllerForTest.register(
        const ApplicationNetworkBindingAuthority(
          runId: 'run-activation-test',
          bindingId: 'binding-activation-test',
          proxyInstanceId: 'proxy-activation-test',
        ),
        const Duration(seconds: 10),
      );

      final activation = runtime.waitUntilRunActivated();
      var activated = false;
      activation.then((_) => activated = true);
      await Future<void>.delayed(Duration.zero);
      expect(activated, isFalse);

      runtime.startBarrierControllerForTest.activate(
        baselineId: 'authenticated-user',
        adapterId: 'ios-simulator',
        mappingDigest:
            'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        networkTransitionHash:
            'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      );

      final result = await activation.timeout(const Duration(seconds: 1));
      expect(activated, isTrue);
      expect(result.runId, 'run-activation-test');
    },
  );

  test('rejects repeated start and keeps close idempotent', () async {
    final runtime = _runtime();

    await runtime.start();

    await expectLater(runtime.start(), throwsStateError);
    await runtime.close();
    await runtime.close();
    expect(runtime.isStarted, isFalse);
  });

  test('close during start cannot retain a late listening bridge', () async {
    final runtime = _runtime();

    final start = runtime.start();
    final close = runtime.close();

    await start;
    await close;
    expect(runtime.isStarted, isFalse);
    expect(runtime.port, isNull);
    await expectLater(runtime.start(), throwsStateError);
  });

  test('local close terminates a waiting application start barrier', () async {
    final consumer = _ImmediateConsumer();
    final runtime = _runtime(consumer: consumer);
    await runtime.start();
    final activation = runtime.waitUntilRunActivated();
    final activationFailure = expectLater(
      activation,
      throwsA(isA<ApplicationStartBarrierTerminalException>()),
    );

    await runtime.close();

    await activationFailure;
    expect(runtime.isStarted, isFalse);
    expect(runtime.port, isNull);
    expect(consumer.forceQuiesceCalls, 1);
  });

  test(
    'remote shutdown synchronizes runtime and terminates barrier waiters',
    () async {
      final consumer = _ImmediateConsumer();
      final runtime = _runtime(consumer: consumer);
      await runtime.start();
      final activation = runtime.waitUntilRunActivated();
      final activationFailure = expectLater(
        activation,
        throwsA(isA<ApplicationStartBarrierTerminalException>()),
      );
      final port = runtime.port!;
      final bridgeInstanceId = runtime.bridgeInstanceIdForTest!;

      final client = HttpClient();
      addTearDown(client.close);
      final request = await client.postUrl(
        Uri.parse('http://127.0.0.1:$port/shutdown'),
      );
      request.headers.contentType = ContentType.json;
      request.write(
        jsonEncode(<String, Object?>{
          'expectedBridgeInstanceId': bridgeInstanceId,
        }),
      );
      final response = await request.close();
      await response.drain<void>();
      expect(response.statusCode, HttpStatus.ok);

      await _waitUntil(() => !runtime.isStarted);
      await activationFailure;
      expect(runtime.port, isNull);
      expect(consumer.forceQuiesceCalls, 1);
      await runtime.close();
    },
  );

  test('surfaces release safety as a typed runtime start failure', () async {
    final runtime = _runtime(releaseModeOverride: true);

    await expectLater(
      runtime.start(),
      throwsA(
        isA<ScenarioRunnerFlutterRuntimeStartException>().having(
          (exception) => exception.error.category,
          'category',
          BridgeFailureCategory.releaseSafetyViolation,
        ),
      ),
    );
    await runtime.close();
  });
}

ScenarioRunnerFlutterRuntime _runtime({
  _ImmediateConsumer? consumer,
  bool releaseModeOverride = false,
}) =>
    ScenarioRunnerFlutterRuntime(
      networkBindingRegistry: _sealedRegistry(consumer),
      config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
      screenModelProvider: _UnusedScreenModelProvider(),
      releaseModeOverride: releaseModeOverride,
    );

final class _UnusedScreenModelProvider
    implements ScenarioRunnerFlutterScreenModelProvider {
  @override
  Future<void> awaitIdle(BridgeExecutionBudget budget) =>
      throw UnimplementedError();

  @override
  Future<ScreenModel> currentScreenModel(BridgeExecutionBudget budget) =>
      throw UnimplementedError();

  @override
  Future<ScreenObservationResult> querySelectors(
    ScreenObservationQuery query,
    BridgeExecutionBudget budget,
  ) =>
      throw UnimplementedError();

  @override
  Future<ScreenScrollToResult> scrollTo(
    ScreenSelector selector,
    ScreenScrollTerminalVisibility terminalVisibility,
    int gestureCap,
    BridgeExecutionBudget budget,
  ) =>
      throw UnimplementedError();

  @override
  Future<ScreenActionResult> tap(
    ScreenSelector selector,
    BridgeExecutionBudget budget,
  ) =>
      throw UnimplementedError();

  @override
  Future<ScreenActionResult> setFocusedText(
    String text,
    BridgeExecutionBudget budget,
  ) =>
      throw UnimplementedError();
}

Future<void> _waitUntil(bool Function() predicate) async {
  await waitUntilTestCondition(
    predicate,
    failureMessage: 'runtime terminal callback was not observed',
  );
}

ApplicationNetworkBindingConsumerRegistry _sealedRegistry([
  _ImmediateConsumer? consumer,
]) {
  final registry = ApplicationNetworkBindingConsumerRegistry(
    requiredConsumerIds: const <String>['test'],
  )..register('test', consumer ?? _ImmediateConsumer());
  registry.sealRegistration();
  return registry;
}

final class _ImmediateConsumer extends ImmediateTestNetworkBindingConsumer {
  _ImmediateConsumer()
      : super(
          timing: const ApplicationNetworkBindingConsumerTiming(
            maxPreparationDuration: Duration(milliseconds: 1),
            maxCommitDuration: Duration.zero,
            maxCancellationDuration: Duration.zero,
            maxForceQuiesceDuration: Duration(milliseconds: 5),
          ),
        );

  int forceQuiesceCalls = 0;

  @override
  void forceQuiesce() => forceQuiesceCalls += 1;
}
