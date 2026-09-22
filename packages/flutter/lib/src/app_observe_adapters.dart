import 'package:flutter/widgets.dart';

import 'app_observe_contracts.dart';

typedef FlutterScreenModelFrameWaiter = Future<void> Function(
    BridgeExecutionBudget budget);

/// Сохраняет lifecycle seam без запуска наблюдения и внешних эффектов.
final class NoopAppObserveLifecycle implements AppObserveLifecycle {
  const NoopAppObserveLifecycle();

  @override
  Future<void> start() async {}

  @override
  Future<AppObserveFlutterRunActivation> waitUntilRunActivated() {
    return Future<AppObserveFlutterRunActivation>.error(
      const AppObserveBridgeUnavailableException('waitUntilRunActivated'),
    );
  }

  @override
  Future<void> dispose() async {}
}

/// Единственный seam изменения корневого Widget приложения.
abstract interface class AppObserveFlutterRootAdapter {
  void installForIsolatedRun();

  void uninstallForProcessTeardown();

  Widget wrapApplication(Widget child);
}

/// Сохраняет корень приложения и не устанавливает Flutter hooks.
final class NoopAppObserveFlutterRootAdapter
    implements AppObserveFlutterRootAdapter {
  const NoopAppObserveFlutterRootAdapter();

  @override
  void installForIsolatedRun() {}

  @override
  void uninstallForProcessTeardown() {}

  @override
  Widget wrapApplication(Widget child) => child;
}

/// Инкапсулирует attach-поведение процесса приложения.
abstract interface class AppObserveFlutterAttachAdapter {
  bool get isEnabled;

  bool get isRunIsolationRequested;

  Future<void> startIfEnabled();
}

/// Оставляет attach-точку выключенной и не запускает bridge.
final class NoopAppObserveFlutterAttachAdapter
    implements AppObserveFlutterAttachAdapter {
  const NoopAppObserveFlutterAttachAdapter();

  @override
  bool get isEnabled => false;

  @override
  bool get isRunIsolationRequested => false;

  @override
  Future<void> startIfEnabled() async {}
}

/// Хранит только диагностические счётчики будущей реализации bridge.
final class FlutterScreenModelQueryMetrics {
  int visits = 0;
  int matchViews = 0;
  int summaryBuilds = 0;
  int fullNodeBuilds = 0;
}

/// No-op adapter активных screen-команд с явной семантикой недоступности.
final class NoopAppObserveScreenBridge
    implements AppObserveFlutterScreenBridge {
  const NoopAppObserveScreenBridge({this.queryMetrics, this.frameWaiter});

  final FlutterScreenModelQueryMetrics? queryMetrics;
  final FlutterScreenModelFrameWaiter? frameWaiter;

  @override
  Future<void> awaitIdle(BridgeExecutionBudget budget) {
    return _unavailable<void>('awaitIdle');
  }

  @override
  Future<ScreenModel> currentScreenModel(BridgeExecutionBudget budget) {
    return _unavailable<ScreenModel>('currentScreenModel');
  }

  @override
  Future<ScreenObservationResult> querySelectors(
    ScreenObservationQuery query,
    BridgeExecutionBudget budget,
  ) {
    return _unavailable<ScreenObservationResult>('querySelectors');
  }

  @override
  Future<ScreenActionResult> tap(
    ScreenSelector selector,
    BridgeExecutionBudget budget,
  ) {
    return _unavailable<ScreenActionResult>('tap');
  }

  @override
  Future<ScreenActionResult> setFocusedText(
    String text,
    BridgeExecutionBudget budget,
  ) {
    return _unavailable<ScreenActionResult>('setFocusedText');
  }

  @override
  Future<ScreenScrollToResult> scrollTo(
    ScreenSelector selector,
    ScreenScrollTerminalVisibility terminalVisibility,
    int gestureCap,
    BridgeExecutionBudget budget,
  ) {
    return _unavailable<ScreenScrollToResult>('scrollTo');
  }

  Future<T> _unavailable<T>(String operation) {
    return Future<T>.error(AppObserveBridgeUnavailableException(operation));
  }
}
