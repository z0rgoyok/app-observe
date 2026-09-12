import 'package:flutter/foundation.dart';

import '../application/application_network_binding.dart';
import '../application/application_start_barrier.dart';
import '../infrastructure/http/bridge_config.dart';
import '../domain/bridge_error.dart';
import '../infrastructure/http/http_bridge_server.dart';
import '../domain/screen_model_provider.dart';

/// Owns the complete Scenario Runner control plane for one Flutter process.
///
/// Applications provide their real network consumers. The runtime owns the
/// controllers, bridge lifecycle and application-start barrier so every
/// Flutter integration follows the same start and teardown protocol.
final class ScenarioRunnerFlutterRuntime {
  ScenarioRunnerFlutterRuntime({
    required ApplicationNetworkBindingConsumerRegistry networkBindingRegistry,
    this.config = const ScenarioRunnerFlutterBridgeConfig(),
    ScenarioRunnerFlutterScreenModelProvider? screenModelProvider,
    @visibleForTesting bool? releaseModeOverride,
  })  : _networkBindingController = ApplicationNetworkBindingController(
          registry: networkBindingRegistry,
        ),
        _startBarrierController = ApplicationStartBarrierController(),
        _screenModelProvider = screenModelProvider,
        _releaseModeOverride = releaseModeOverride;

  final ScenarioRunnerFlutterBridgeConfig config;
  final ApplicationNetworkBindingController _networkBindingController;
  final ApplicationStartBarrierController _startBarrierController;
  final ScenarioRunnerFlutterScreenModelProvider? _screenModelProvider;
  final bool? _releaseModeOverride;

  ScenarioRunnerFlutterBridge? _bridge;
  _ScenarioRunnerFlutterRuntimeState _state =
      _ScenarioRunnerFlutterRuntimeState.created;
  Future<void>? _startFuture;
  Future<void>? _closeFuture;
  String? _bridgeInstanceId;

  bool get isStarted => _state == _ScenarioRunnerFlutterRuntimeState.started;

  int? get port => _bridge?.port;

  @visibleForTesting
  ApplicationStartBarrierController get startBarrierControllerForTest =>
      _startBarrierController;

  @visibleForTesting
  ApplicationNetworkBindingController get networkBindingControllerForTest =>
      _networkBindingController;

  @visibleForTesting
  String? get bridgeInstanceIdForTest => _bridgeInstanceId;

  /// Starts the bridge while the product UI is still behind the start barrier.
  Future<void> start() async {
    if (_state != _ScenarioRunnerFlutterRuntimeState.created) {
      throw StateError(
        'Scenario Runner Flutter runtime can be started exactly once',
      );
    }
    _state = _ScenarioRunnerFlutterRuntimeState.starting;
    final start = _start();
    _startFuture = start;
    await start;
  }

  Future<void> _start() async {
    final result = await startScenarioRunnerFlutterBridge(
      config: config,
      provider: _screenModelProvider,
      networkBindingController: _networkBindingController,
      startBarrierController: _startBarrierController,
      onClosed: _handleBridgeClosed,
      // Runtime owns this test seam and only forwards its constructor value.
      // ignore: invalid_use_of_visible_for_testing_member
      releaseModeOverride: _releaseModeOverride,
    );
    switch (result) {
      case ScenarioRunnerFlutterBridgeStarted(:final bridge):
        _bridge = bridge;
        _bridgeInstanceId = bridge.bridgeInstanceId;
        if (_state == _ScenarioRunnerFlutterRuntimeState.closing ||
            _state == _ScenarioRunnerFlutterRuntimeState.closed) {
          _startBarrierController.close(
            bridgeInstanceId: bridge.bridgeInstanceId,
            reason: 'runtime-close-during-start',
          );
          await bridge.close();
          return;
        }
        _state = _ScenarioRunnerFlutterRuntimeState.started;
      case ScenarioRunnerFlutterBridgeStartFailure(:final error):
        if (_state != _ScenarioRunnerFlutterRuntimeState.closing &&
            _state != _ScenarioRunnerFlutterRuntimeState.closed) {
          _state = _ScenarioRunnerFlutterRuntimeState.failed;
        }
        _startBarrierController.close(
          bridgeInstanceId: _bridgeInstanceId ?? '',
          reason: 'bridge-start-failed',
        );
        throw ScenarioRunnerFlutterRuntimeStartException(error);
    }
  }

  /// Ждёт, пока Runner установит сетевую привязку точного прогона.
  ///
  /// Приложение вызывает метод до `runApp` или первого продуктового сетевого
  /// запроса. Возвращённая identity позволяет подготовить тестовое состояние
  /// один раз на прогон и сохранить его при замене процесса.
  Future<ScenarioRunnerFlutterRunActivation> waitUntilRunActivated() async {
    if (_state != _ScenarioRunnerFlutterRuntimeState.started) {
      throw StateError(
        'Scenario Runner Flutter runtime must be started before activation',
      );
    }
    await _startBarrierController.waitUntilActivated();
    final runId = await _networkBindingController.activeRunId();
    if (runId == null) {
      throw StateError(
        'Scenario Runner Flutter runtime activated without a run authority',
      );
    }
    return ScenarioRunnerFlutterRunActivation(runId: runId);
  }

  /// Closes the bridge once and releases its listening socket.
  Future<void> close() {
    return _closeFuture ??= _close();
  }

  Future<void> _close() async {
    if (_state == _ScenarioRunnerFlutterRuntimeState.closed) {
      return;
    }
    _state = _ScenarioRunnerFlutterRuntimeState.closing;
    final bridgeInstanceId = _bridgeInstanceId;
    if (bridgeInstanceId != null) {
      _startBarrierController.close(
        bridgeInstanceId: bridgeInstanceId,
        reason: 'runtime-close',
      );
    }
    try {
      await _startFuture;
    } on ScenarioRunnerFlutterRuntimeStartException {
      // The start caller retains the typed failure. Close still owns teardown.
    }
    final bridge = _bridge;
    _bridge = null;
    await bridge?.close();
    _bridgeInstanceId = null;
    _state = _ScenarioRunnerFlutterRuntimeState.closed;
  }

  void _handleBridgeClosed(String bridgeInstanceId) {
    if (_bridgeInstanceId != bridgeInstanceId) return;
    _startBarrierController.close(
      bridgeInstanceId: bridgeInstanceId,
      reason: 'bridge-closed',
    );
    _bridge = null;
    _bridgeInstanceId = null;
    _state = _ScenarioRunnerFlutterRuntimeState.closed;
  }
}

@immutable
final class ScenarioRunnerFlutterRunActivation {
  const ScenarioRunnerFlutterRunActivation({required this.runId});

  final String runId;
}

final class ScenarioRunnerFlutterRuntimeStartException implements Exception {
  const ScenarioRunnerFlutterRuntimeStartException(this.error);

  final BridgeError error;

  @override
  String toString() => '${error.category}: ${error.message}';
}

enum _ScenarioRunnerFlutterRuntimeState {
  created,
  starting,
  started,
  failed,
  closing,
  closed,
}
