import 'dart:io';

import '../application/application_network_binding.dart';
import '../infrastructure/http/bridge_config.dart';
import '../infrastructure/network/run_scoped_dart_io_http_boundary.dart';
import 'scenario_runner_flutter_runtime.dart';
import '../domain/screen_model_provider.dart';

/// Two-phase integration boundary for one Scenario Runner Flutter process.
///
/// [installQuiesced] must run before application SDK, dependency injection, or
/// widget initialization can create a `dart:io` HTTP client. Application
/// consumers are then registered after their product runtimes exist.
final class ScenarioRunnerFlutterBootstrap {
  ScenarioRunnerFlutterBootstrap._({
    required this.dartIoHttpBoundary,
    required ApplicationNetworkBindingConsumerRegistry registry,
    required ScenarioRunnerFlutterBridgeConfig config,
    required ScenarioRunnerFlutterScreenModelProvider? screenModelProvider,
  })  : _registry = registry,
        _config = config,
        _screenModelProvider = screenModelProvider;

  static const dartIoHttpConsumerId = 'scenario-runner.dart-io-http';

  final RunScopedDartIoHttpBoundary dartIoHttpBoundary;
  final ApplicationNetworkBindingConsumerRegistry _registry;
  final ScenarioRunnerFlutterBridgeConfig _config;
  final ScenarioRunnerFlutterScreenModelProvider? _screenModelProvider;
  ScenarioRunnerFlutterRuntime? _runtime;
  var _uninstalled = false;

  /// Installs the isolate-wide HTTP boundary immediately in a fail-closed
  /// state and reserves every application-owned consumer slot.
  static ScenarioRunnerFlutterBootstrap installQuiesced({
    required Iterable<String> requiredApplicationConsumerIds,
    ScenarioRunnerFlutterBridgeConfig config =
        const ScenarioRunnerFlutterBridgeConfig(),
    ScenarioRunnerFlutterScreenModelProvider? screenModelProvider,
    ApplicationNetworkRoute? startupRoute,
  }) {
    final applicationIds =
        List<String>.unmodifiable(requiredApplicationConsumerIds);
    if (applicationIds.contains(dartIoHttpConsumerId)) {
      throw ArgumentError.value(
        dartIoHttpConsumerId,
        'requiredApplicationConsumerIds',
        'reserved by Scenario Runner',
      );
    }
    final boundary = RunScopedDartIoHttpBoundary.installQuiesced(
      startupRoute: startupRoute,
    );
    try {
      final registry = ApplicationNetworkBindingConsumerRegistry(
        requiredConsumerIds: <String>[
          dartIoHttpConsumerId,
          ...applicationIds,
        ],
      )..register(dartIoHttpConsumerId, boundary);
      return ScenarioRunnerFlutterBootstrap._(
        dartIoHttpBoundary: boundary,
        registry: registry,
        config: config,
        screenModelProvider: screenModelProvider,
      );
    } catch (_) {
      boundary.dispose();
      rethrow;
    }
  }

  void registerApplicationConsumer(
    String consumerId,
    ApplicationNetworkBindingConsumer consumer,
  ) {
    _requireInstalled();
    if (_runtime != null) {
      throw StateError(
        'Application network consumers must be registered before runtime '
        'creation.',
      );
    }
    if (consumerId == dartIoHttpConsumerId) {
      throw ArgumentError.value(
        consumerId,
        'consumerId',
        'reserved by Scenario Runner',
      );
    }
    _registry.register(consumerId, consumer);
  }

  /// Seals the complete network boundary and creates the process runtime once.
  ScenarioRunnerFlutterRuntime createRuntime() {
    _requireInstalled();
    if (_runtime != null) {
      throw StateError('Scenario Runner Flutter runtime is already created.');
    }
    _registry.sealRegistration();
    return _runtime = ScenarioRunnerFlutterRuntime(
      networkBindingRegistry: _registry,
      config: _config,
      screenModelProvider: _screenModelProvider,
    );
  }

  /// Explicit full-process teardown.
  ///
  /// Bridge shutdown alone deliberately keeps the `dart:io` boundary installed
  /// and quiesced. Restoring the previous [HttpOverrides] while product code is
  /// still alive would reopen an uncontrolled egress path.
  Future<void> uninstallForProcessTeardown() async {
    if (_uninstalled) return;
    await _runtime?.close();
    dartIoHttpBoundary.dispose();
    _uninstalled = true;
  }

  void _requireInstalled() {
    if (_uninstalled) {
      throw StateError('Scenario Runner Flutter bootstrap is uninstalled.');
    }
  }
}
