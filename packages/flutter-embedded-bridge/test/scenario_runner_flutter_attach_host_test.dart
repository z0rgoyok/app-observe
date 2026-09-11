import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

void main() {
  test('relaunch marker requires exact run activation', () {
    expect(
      scenarioRunnerFlutterShouldWaitForRunActivation({
        ScenarioRunnerFlutterAttachHost.runIsolationStrategyEnvironment:
            ScenarioRunnerFlutterAttachHost
                .applicationRelaunchRunIsolationStrategy,
      }),
      isTrue,
    );
    final plan = scenarioRunnerFlutterAttachHostStartPlan(
      environment: {
        ScenarioRunnerFlutterAttachHost.runIsolationStrategyEnvironment:
            ScenarioRunnerFlutterAttachHost
                .applicationRelaunchRunIsolationStrategy,
      },
      proxyEnabled: true,
      proxyHost: '127.0.0.1',
      proxyPort: 18081,
    );
    expect(plan.waitForRunActivation, isTrue);
    expect(plan.startupRoute, isNull);

    expect(
      scenarioRunnerFlutterShouldWaitForRunActivation(
        const <String, String>{},
        executableArguments: <String>[
          '--POTS_FLUTTER_BRIDGE_START_BARRIER=application-relaunch',
        ],
        allowEnvironmentFallback: false,
      ),
      isTrue,
    );
    final argvPlan = scenarioRunnerFlutterAttachHostStartPlan(
      environment: const <String, String>{},
      executableArguments: const <String>[
        '--POTS_FLUTTER_BRIDGE_START_BARRIER=application-relaunch',
      ],
      allowEnvironmentFallback: false,
      proxyEnabled: true,
      proxyHost: '127.0.0.1',
      proxyPort: 18081,
    );
    expect(argvPlan.waitForRunActivation, isTrue);
    expect(argvPlan.startupRoute, isNull);
  });

  test('marker-less attach/admin startup does not wait for a run', () {
    expect(scenarioRunnerFlutterShouldWaitForRunActivation({}), isFalse);
    final plan = scenarioRunnerFlutterAttachHostStartPlan(
      environment: const {},
      proxyEnabled: true,
      proxyHost: '127.0.0.1',
      proxyPort: 18081,
    );
    expect(plan.waitForRunActivation, isFalse);
    expect(plan.startupRoute, isNotNull);
  });

  test('start plan is the single isolation decision exposed to the app', () {
    final isolated = scenarioRunnerFlutterAttachHostStartPlan(
      environment: const {
        'POTS_FLUTTER_BRIDGE_START_BARRIER': 'application-relaunch',
      },
      proxyEnabled: true,
      proxyHost: '127.0.0.1',
      proxyPort: 18081,
    );
    expect(isolated.waitForRunActivation, isTrue);
    final attached = scenarioRunnerFlutterAttachHostStartPlan(
      environment: const {},
      proxyEnabled: true,
      proxyHost: '127.0.0.1',
      proxyPort: 18081,
    );
    expect(attached.waitForRunActivation, isFalse);
  });

  test('an invalid marker fails closed instead of becoming attach mode', () {
    // Каждый источник запуска обязан отклонять неоднозначный marker, иначе приложение выберет неверный режим изоляции.
    final invalidMarkers = <bool Function()>[
      () => scenarioRunnerFlutterShouldWaitForRunActivation({
        ScenarioRunnerFlutterAttachHost.runIsolationStrategyEnvironment:
            'unknown',
      }),
      () => scenarioRunnerFlutterShouldWaitForRunActivation(
        const <String, String>{},
        executableArguments: <String>[
          '--POTS_FLUTTER_BRIDGE_START_BARRIER=unknown',
        ],
        allowEnvironmentFallback: false,
      ),
      () => scenarioRunnerFlutterShouldWaitForRunActivation(
        const <String, String>{},
        executableArguments: <String>[
          '--POTS_FLUTTER_BRIDGE_START_BARRIER=application-relaunch',
          '--POTS_FLUTTER_BRIDGE_START_BARRIER=application-relaunch',
        ],
        allowEnvironmentFallback: false,
      ),
      () => scenarioRunnerFlutterShouldWaitForRunActivation(
        const <String, String>{},
        executableArguments: <String>['--POTS_FLUTTER_BRIDGE_START_BARRIER'],
        allowEnvironmentFallback: false,
      ),
    ];
    invalidMarkers.forEach((marker) => expect(marker, throwsStateError));
  });

  test('launchd marker is accepted when argv is unavailable', () {
    expect(
      scenarioRunnerFlutterShouldWaitForRunActivation(const <String, String>{
        'POTS_FLUTTER_BRIDGE_START_BARRIER': 'application-relaunch',
      }),
      isTrue,
    );
    expect(
      () => scenarioRunnerFlutterShouldWaitForRunActivation(
        const <String, String>{'POTS_FLUTTER_BRIDGE_START_BARRIER': 'unknown'},
      ),
      throwsStateError,
    );
  });
}
