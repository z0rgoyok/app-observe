import 'dart:io';

import '../application/application_network_binding.dart';
import '../infrastructure/http/bridge_config.dart';
import 'scenario_runner_flutter_bootstrap.dart';
import 'scenario_runner_flutter_runtime.dart';

/// Process-wide bridge host for a Flutter application controlled in attach mode.
///
/// The host is installed before product bootstrap, but deliberately does not
/// wait for a ScenarioSession. The already opened application keeps running;
/// each Authoring run later replaces the startup route with its exact
/// run-scoped route and restores the boundary after completion.
abstract final class ScenarioRunnerFlutterAttachHost {
  /// Runtime-provided marker for a fresh, run-isolated application launch.
  ///
  /// The marker is intentionally read only here. Product applications should
  /// not parse it or decide whether they are in attach mode themselves.
  static const runIsolationStrategyEnvironment =
      'POTS_FLUTTER_BRIDGE_START_BARRIER';
  static const applicationRelaunchRunIsolationStrategy = 'application-relaunch';

  static const _enabled = bool.fromEnvironment(
    'POTS_FLUTTER_BRIDGE_ENABLED',
    defaultValue: false,
  );
  static const _proxyEnabled = bool.fromEnvironment(
    'APP_PROXY_ENABLED',
    defaultValue: false,
  );
  static const _proxyHost = String.fromEnvironment('APP_PROXY_HOST');
  static const _proxyPort = int.fromEnvironment('APP_PROXY_PORT');

  static ScenarioRunnerFlutterBootstrap? _bootstrap;
  static ScenarioRunnerFlutterRuntime? _runtime;
  static ScenarioRunnerFlutterAttachHostStartPlan? _startPlan;

  static bool get isEnabled => _enabled;

  /// Whether this process was launched for an isolated Scenario Runner run.
  ///
  /// The decision is made once by this bridge-owned host from the launch
  /// marker. Applications use this result to choose their root wrapper; they
  /// must not parse the marker or duplicate the launch policy themselves.
  static bool get isRunIsolationRequested =>
      _startPlan?.waitForRunActivation ?? false;

  /// Starts the bridge once and returns immediately after it becomes reachable.
  /// No application lifecycle operation and no start-barrier activation occurs.
  static Future<void> startIfEnabled({
    ScenarioRunnerFlutterBridgeConfig config =
        const ScenarioRunnerFlutterBridgeConfig(),
  }) async {
    if (!_enabled) return;
    if (_runtime != null) return;
    final startPlan = scenarioRunnerFlutterAttachHostStartPlan(
      environment: Platform.environment,
      executableArguments: Platform.executableArguments,
      // iOS Simulator launchd variables are the reliable delivery channel
      // for the relaunch barrier. `simctl launch` argv is not preserved by
      // every Flutter/iOS launch path, so keep the exact marker available via
      // Platform.environment as well. A marker-less launch remains attach.
      allowEnvironmentFallback: true,
      proxyEnabled: _proxyEnabled,
      proxyHost: _proxyHost,
      proxyPort: _proxyPort,
    );
    _startPlan = startPlan;
    final bootstrap =
        _bootstrap ??= ScenarioRunnerFlutterBootstrap.installQuiesced(
      requiredApplicationConsumerIds: const <String>[],
      config: config,
      // A relaunch must remain fail-closed until the exact ScenarioSession is
      // activated. Attach/admin mode keeps its existing immediate startup
      // route so an operator can reach an already-running application.
      startupRoute: startPlan.startupRoute,
    );
    final runtime = bootstrap.createRuntime();
    _runtime = runtime;
    try {
      await runtime.start();
      if (startPlan.waitForRunActivation) {
        await runtime.waitUntilRunActivated();
      }
    } catch (_) {
      _runtime = null;
      _startPlan = null;
      await bootstrap.uninstallForProcessTeardown();
      _bootstrap = null;
      rethrow;
    }
  }
}

/// The host decision is kept as one pure plan so relaunch and attach cannot
/// silently drift in their route and activation behavior.
final class ScenarioRunnerFlutterAttachHostStartPlan {
  const ScenarioRunnerFlutterAttachHostStartPlan({
    required this.waitForRunActivation,
    required this.startupRoute,
  });

  final bool waitForRunActivation;
  final ApplicationNetworkRoute? startupRoute;
}

ScenarioRunnerFlutterAttachHostStartPlan
    scenarioRunnerFlutterAttachHostStartPlan({
  required Map<String, String> environment,
  Iterable<String> executableArguments = const <String>[],
  bool allowEnvironmentFallback = true,
  required bool proxyEnabled,
  required String proxyHost,
  required int proxyPort,
}) {
  final waitForRunActivation = scenarioRunnerFlutterShouldWaitForRunActivation(
    environment,
    executableArguments: executableArguments,
    allowEnvironmentFallback: allowEnvironmentFallback,
  );
  final startupRoute = waitForRunActivation ||
          !proxyEnabled ||
          proxyHost.isEmpty ||
          proxyPort <= 0
      ? null
      : ApplicationNetworkRoute(host: proxyHost, port: proxyPort);
  return ScenarioRunnerFlutterAttachHostStartPlan(
    waitForRunActivation: waitForRunActivation,
    startupRoute: startupRoute,
  );
}

/// Returns whether the current process was launched for an isolated run.
///
/// Keeping this policy pure makes the relaunch/attach distinction testable
/// without changing process-wide environment state.
bool scenarioRunnerFlutterShouldWaitForRunActivation(
  Map<String, String> environment, {
  Iterable<String> executableArguments = const <String>[],
  bool allowEnvironmentFallback = true,
}) {
  final markerName =
      ScenarioRunnerFlutterAttachHost.runIsolationStrategyEnvironment;
  final argumentPrefix = '--$markerName=';
  final markerArguments = executableArguments
      .where((argument) => argument.startsWith(argumentPrefix))
      .toList(growable: false);
  if (markerArguments.length > 1) {
    throw StateError(
        'Duplicate Scenario Runner application start-barrier marker');
  }
  final malformedArgument = executableArguments.any(
    (argument) =>
        argument == '--$markerName' ||
        (argument.startsWith('--$markerName') &&
            !argument.startsWith(argumentPrefix)),
  );
  if (malformedArgument) {
    throw StateError(
        'Malformed Scenario Runner application start-barrier marker');
  }
  final environmentValue = environment[markerName];
  if (!allowEnvironmentFallback && environmentValue != null) {
    // iOS admission is argv-owned, but an observed launchd marker must still
    // be valid so a stale/forged value cannot silently downgrade the process.
    _isApplicationRelaunchMarker(environmentValue);
  }
  final argumentValue = markerArguments.isEmpty
      ? null
      : markerArguments.single.substring(argumentPrefix.length);
  if (argumentValue != null) {
    if (environmentValue != null && environmentValue != argumentValue) {
      throw StateError(
          'Conflicting Scenario Runner application start-barrier markers');
    }
    return _isApplicationRelaunchMarker(argumentValue);
  }
  if (!allowEnvironmentFallback || environmentValue == null) {
    return false;
  }
  return _isApplicationRelaunchMarker(environmentValue);
}

bool _isApplicationRelaunchMarker(String? value) {
  if (value ==
      ScenarioRunnerFlutterAttachHost.applicationRelaunchRunIsolationStrategy) {
    return true;
  }
  throw StateError(
      'Unsupported Scenario Runner application start-barrier marker: $value');
}
