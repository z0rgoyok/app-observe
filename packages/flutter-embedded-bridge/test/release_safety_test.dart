import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

void main() {
  test('release mode startup returns typed safety failure', () async {
    final result =
        await startScenarioRunnerFlutterBridge(releaseModeOverride: true);

    expect(result, isA<ScenarioRunnerFlutterBridgeStartFailure>());
    final failure = result as ScenarioRunnerFlutterBridgeStartFailure;
    expect(
        failure.error.category, BridgeFailureCategory.releaseSafetyViolation);
  });
}
