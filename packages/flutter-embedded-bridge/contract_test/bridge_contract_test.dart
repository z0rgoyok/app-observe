import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

import '../test/support/application_network_binding_fixtures.dart';

void main() {
  test('Node client and OpenAPI accept real Dart HTTP responses', () async {
    final registry = ApplicationNetworkBindingConsumerRegistry(
      requiredConsumerIds: const ['http'],
    )..register('http', _NetworkConsumer());
    registry.sealRegistration();
    final started = await startScenarioRunnerFlutterBridge(
      config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
      provider: _Provider(),
      networkBindingController:
          ApplicationNetworkBindingController(registry: registry),
      startBarrierController: ApplicationStartBarrierController(),
    );
    final bridge = (started as ScenarioRunnerFlutterBridgeStarted).bridge;
    addTearDown(bridge.close);
    final process = await Process.start('node', [
      '../../test/support/bridge-contract-client.mjs',
      'http://127.0.0.1:${bridge.port}',
    ]);
    addTearDown(() => process.kill());
    final stdout = process.stdout.transform(utf8.decoder).join();
    final stderr = process.stderr.transform(utf8.decoder).join();
    final code = await process.exitCode.timeout(const Duration(seconds: 30),
        onTimeout: () {
      process.kill();
      throw TimeoutException('Node contract check did not finish');
    });
    expect(code, 0, reason: '${await stdout}\n${await stderr}');
  });
}

final class _NetworkConsumer extends ImmediateTestNetworkBindingConsumer {}

final class _Provider implements ScenarioRunnerFlutterScreenModelProvider {
  final model = ScreenModel(
    source: 'contract-test',
    screenId: 'screen',
    root: const ScreenNode(testTag: 'field', text: 'hello', visible: true),
  );

  ScreenActionResult get action => ScreenActionResult(
        status: 'success',
        stopReason: 'matched',
        attempts: 1,
        proofModel: model,
        matchedNodes: [model.root],
      );

  @override
  Future<void> awaitIdle(BridgeExecutionBudget budget) async {}

  @override
  Future<ScreenModel> currentScreenModel(BridgeExecutionBudget budget) async =>
      model;

  @override
  Future<ScreenObservationResult> querySelectors(
    ScreenObservationQuery query,
    BridgeExecutionBudget budget,
  ) async =>
      ScreenObservationResult(
        screenId: model.screenId,
        source: model.source,
        projections: query.entries
            .map((entry) => ScreenObservationProjection(
                  queryId: entry.id,
                  matchedCount: 1,
                  nodes: [model.root],
                ))
            .toList(),
      );

  @override
  Future<ScreenActionResult> tap(
          ScreenSelector selector, BridgeExecutionBudget budget) async =>
      action;

  @override
  Future<ScreenActionResult> setFocusedText(
          String text, BridgeExecutionBudget budget) async =>
      action;

  @override
  Future<ScreenScrollToResult> scrollTo(
          ScreenSelector selector,
          ScreenScrollTerminalVisibility terminalVisibility,
          int gestureCap,
          BridgeExecutionBudget budget) async =>
      ScreenScrollToResult(
        status: 'success',
        stopReason: 'matched',
        attempts: 1,
        proofModel: model,
        matchedNodes: [model.root],
        scrollBudget: ScreenScrollBudget(
          requestedGestureCap: gestureCap,
          appliedGestureCap: gestureCap,
          performedSwipes: 0,
        ),
      );
}
