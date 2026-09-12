import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:scenario_runner_flutter_embedded_bridge/src/infrastructure/http/screen_model_json_codec.dart'
    as codec;
import 'package:test/test.dart';

void main() {
  test('health response exposes exact Flutter bridge contract', () {
    final response = codec.healthResponse(
      const ScenarioRunnerFlutterBridgeConfig(),
    );

    expect(protocolVersion, '18');
    expect(response['backend'], bridgeBackend);
    expect(response['modelLevel'], modelLevel);
    expect(response['protocolVersion'], protocolVersion);
    expect(response['protocolVersion'], '18');
    expect(response['bridgeVersion'], '0.7.0');
    expect(response['capabilities'], contains('targetSpecificReadiness'));
    expect(response['scope'], scope);
    expect(response['capabilities'], containsAll(bridgeCapabilities));
    expect(response['failureCategories'], containsAll(bridgeFailureCategories));
  });
}
