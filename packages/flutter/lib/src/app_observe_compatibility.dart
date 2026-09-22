import 'package:flutter/widgets.dart';

import 'app_observe_adapters.dart';
import 'app_observe_contracts.dart';
import 'app_observe_runtime.dart';

const _noopLifecycle = NoopAppObserveLifecycle();
const _noopRootAdapter = NoopAppObserveFlutterRootAdapter();
const _noopAttachAdapter = NoopAppObserveFlutterAttachAdapter();

/// Сохраняет подтверждённый Flutter harness на нейтральном lifecycle-порте.
abstract interface class AppObserveFlutterHarness
    implements AppObserveLifecycle {}

/// Сохраняет прежний вызов harness и направляет его единственному root adapter.
extension AppObserveFlutterHarnessRootCompatibility
    on AppObserveFlutterHarness {
  Widget wrapApplication(Widget child) {
    return _noopRootAdapter.wrapApplication(child);
  }
}

/// Делегирует lifecycle отдельному no-op adapter.
final class NoopAppObserveFlutterHarness implements AppObserveFlutterHarness {
  const NoopAppObserveFlutterHarness();

  @override
  Future<void> start() => _noopLifecycle.start();

  @override
  Future<AppObserveFlutterRunActivation> waitUntilRunActivated() {
    return _noopLifecycle.waitUntilRunActivated();
  }

  @override
  Future<void> dispose() => _noopLifecycle.dispose();
}

/// Публичная Flutter facade над lifecycle orchestration.
final class AppObserveFlutterRuntime {
  AppObserveFlutterRuntime._(this._runtime);

  final AppObserveRuntimeOrchestrator _runtime;

  bool get isStarted => _runtime.isStarted;

  int? get port => _runtime.port;

  Future<void> start() => _runtime.start();

  Future<AppObserveFlutterRunActivation> waitUntilRunActivated() {
    return _runtime.waitUntilRunActivated();
  }

  Future<void> close() => _runtime.close();

  Future<void> dispose() => _runtime.dispose();
}

/// Публичная Flutter facade над composition root lifecycle.
final class AppObserveFlutterBootstrap {
  AppObserveFlutterBootstrap._(this._composition);

  final AppObserveBootstrapComposition _composition;

  static AppObserveFlutterBootstrap installQuiesced({
    required Iterable<String> requiredApplicationConsumerIds,
    AppObserveFlutterHarness harness = const NoopAppObserveFlutterHarness(),
  }) {
    return AppObserveFlutterBootstrap._(
      AppObserveBootstrapComposition(harness),
    );
  }

  AppObserveFlutterRuntime createRuntime() {
    return AppObserveFlutterRuntime._(_composition.createRuntime());
  }

  Future<void> uninstallForProcessTeardown() {
    return _composition.uninstallForProcessTeardown();
  }

  Future<void> dispose() => uninstallForProcessTeardown();
}

/// Публичная facade выключенного attach adapter.
abstract final class AppObserveFlutterAttachHost {
  static bool get isEnabled => _noopAttachAdapter.isEnabled;

  static bool get isRunIsolationRequested =>
      _noopAttachAdapter.isRunIsolationRequested;

  static Future<void> startIfEnabled() => _noopAttachAdapter.startIfEnabled();
}

/// Публичная facade единственного root adapter.
abstract final class AppObserveFlutterAnimationPolicy {
  static void installForIsolatedRun() {
    _noopRootAdapter.installForIsolatedRun();
  }

  static void uninstallForProcessTeardown() {
    _noopRootAdapter.uninstallForProcessTeardown();
  }

  static Widget wrapIsolatedRoot(Widget child) {
    return _noopRootAdapter.wrapApplication(child);
  }
}

/// Совместимое имя позволяет перенести существующий harness сменой импорта.
final class ScenarioRunnerFlutterRunActivation {
  const ScenarioRunnerFlutterRunActivation({required this.runId});

  final String runId;

  factory ScenarioRunnerFlutterRunActivation.fromAppObserve(
    AppObserveFlutterRunActivation activation,
  ) {
    return ScenarioRunnerFlutterRunActivation(runId: activation.runId);
  }
}

/// Facade совместимости сохраняет вызовы старой app-обвязки при миграции.
final class ScenarioRunnerFlutterRuntime {
  ScenarioRunnerFlutterRuntime._(this._runtime);

  final AppObserveFlutterRuntime _runtime;

  bool get isStarted => _runtime.isStarted;

  int? get port => _runtime.port;

  Future<void> start() => _runtime.start();

  Future<ScenarioRunnerFlutterRunActivation> waitUntilRunActivated() async {
    final activation = await _runtime.waitUntilRunActivated();
    return ScenarioRunnerFlutterRunActivation.fromAppObserve(activation);
  }

  Future<void> close() => _runtime.close();

  Future<void> dispose() => _runtime.dispose();
}

/// Facade совместимости сохраняет двухфазную точку запуска потребителя.
final class ScenarioRunnerFlutterBootstrap {
  ScenarioRunnerFlutterBootstrap._(this._bootstrap);

  final AppObserveFlutterBootstrap _bootstrap;

  static ScenarioRunnerFlutterBootstrap installQuiesced({
    required Iterable<String> requiredApplicationConsumerIds,
  }) {
    return ScenarioRunnerFlutterBootstrap._(
      AppObserveFlutterBootstrap.installQuiesced(
        requiredApplicationConsumerIds: requiredApplicationConsumerIds,
      ),
    );
  }

  ScenarioRunnerFlutterRuntime createRuntime() {
    return ScenarioRunnerFlutterRuntime._(_bootstrap.createRuntime());
  }

  Future<void> uninstallForProcessTeardown() {
    return _bootstrap.uninstallForProcessTeardown();
  }
}

/// Facade совместимости сохраняет выключенную attach-точку.
abstract final class ScenarioRunnerFlutterAttachHost {
  static bool get isEnabled => AppObserveFlutterAttachHost.isEnabled;

  static bool get isRunIsolationRequested =>
      AppObserveFlutterAttachHost.isRunIsolationRequested;

  static Future<void> startIfEnabled() {
    return AppObserveFlutterAttachHost.startIfEnabled();
  }
}

/// Facade совместимости делегирует единственному root adapter.
abstract final class ScenarioRunnerFlutterAnimationPolicy {
  static void installForIsolatedRun() {
    AppObserveFlutterAnimationPolicy.installForIsolatedRun();
  }

  static void uninstallForProcessTeardown() {
    AppObserveFlutterAnimationPolicy.uninstallForProcessTeardown();
  }

  static Widget wrapIsolatedRoot(Widget child) {
    return AppObserveFlutterAnimationPolicy.wrapIsolatedRoot(child);
  }
}

/// Совместимое имя сохраняет существующий screen bridge interface.
abstract interface class ScenarioRunnerFlutterScreenModelProvider
    implements AppObserveFlutterScreenBridge {}

/// Facade совместимости делегирует no-op screen adapter.
final class FlutterScreenModelProvider
    implements ScenarioRunnerFlutterScreenModelProvider {
  const FlutterScreenModelProvider({this.queryMetrics, this.frameWaiter});

  final FlutterScreenModelQueryMetrics? queryMetrics;
  final FlutterScreenModelFrameWaiter? frameWaiter;

  NoopAppObserveScreenBridge get _bridge => NoopAppObserveScreenBridge(
        queryMetrics: queryMetrics,
        frameWaiter: frameWaiter,
      );

  @override
  Future<void> awaitIdle(BridgeExecutionBudget budget) {
    return _bridge.awaitIdle(budget);
  }

  @override
  Future<ScreenModel> currentScreenModel(BridgeExecutionBudget budget) {
    return _bridge.currentScreenModel(budget);
  }

  @override
  Future<ScreenObservationResult> querySelectors(
    ScreenObservationQuery query,
    BridgeExecutionBudget budget,
  ) {
    return _bridge.querySelectors(query, budget);
  }

  @override
  Future<ScreenActionResult> tap(
    ScreenSelector selector,
    BridgeExecutionBudget budget,
  ) {
    return _bridge.tap(selector, budget);
  }

  @override
  Future<ScreenActionResult> setFocusedText(
    String text,
    BridgeExecutionBudget budget,
  ) {
    return _bridge.setFocusedText(text, budget);
  }

  @override
  Future<ScreenScrollToResult> scrollTo(
    ScreenSelector selector,
    ScreenScrollTerminalVisibility terminalVisibility,
    int gestureCap,
    BridgeExecutionBudget budget,
  ) {
    return _bridge.scrollTo(selector, terminalVisibility, gestureCap, budget);
  }
}
