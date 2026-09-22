import 'app_observe_contracts.dart';

/// Владеет переходами lifecycle внутри одного процесса приложения.
final class AppObserveRuntimeOrchestrator {
  AppObserveRuntimeOrchestrator(this._lifecycle);

  final AppObserveLifecycle _lifecycle;
  bool _started = false;
  bool _closed = false;

  bool get isStarted => _started && !_closed;

  int? get port => null;

  Future<void> start() async {
    if (_closed) {
      throw StateError('App-observe runtime уже закрыт.');
    }
    if (_started) {
      throw StateError('App-observe runtime можно запустить только один раз.');
    }
    await _lifecycle.start();
    _started = true;
  }

  Future<AppObserveFlutterRunActivation> waitUntilRunActivated() {
    if (!isStarted) {
      throw StateError(
        'App-observe runtime должен быть запущен до ожидания прогона.',
      );
    }
    return _lifecycle.waitUntilRunActivated();
  }

  Future<void> close() async {
    if (_closed) return;
    await _lifecycle.dispose();
    _closed = true;
  }

  Future<void> dispose() => close();
}

/// Собирает lifecycle orchestration без платформенных эффектов.
final class AppObserveBootstrapComposition {
  AppObserveBootstrapComposition(this._lifecycle);

  final AppObserveLifecycle _lifecycle;
  AppObserveRuntimeOrchestrator? _runtime;
  bool _disposed = false;

  AppObserveRuntimeOrchestrator createRuntime() {
    if (_disposed) {
      throw StateError('App-observe bootstrap уже освобождён.');
    }
    if (_runtime != null) {
      throw StateError('App-observe runtime уже создан.');
    }
    return _runtime = AppObserveRuntimeOrchestrator(_lifecycle);
  }

  Future<void> uninstallForProcessTeardown() async {
    if (_disposed) return;
    await _runtime?.dispose();
    _disposed = true;
  }

  Future<void> dispose() => uninstallForProcessTeardown();
}
