import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:scenario_runner_flutter_embedded_bridge/src/infrastructure/bridge_payload_shape_policy.dart';
import 'package:test/test.dart';

void main() {
  test('repeated producer-owned JSON keys do not consume the value budget', () {
    final repeated = List<Object?>.generate(
      BridgePayloadSizePolicy.maximumJsonContainerEntries,
      (_) => <String, Object?>{'${'k' * 255}': null},
    );

    expect(
      () =>
          BridgeJsonShapePolicy.validate(<String, Object?>{'nodes': repeated}),
      returnsNormally,
    );
  });

  test('JSON string values still share one cumulative UTF-8 budget', () {
    final values = List<Object?>.filled(17, 'v' * (32 * 1024));

    expect(
      () => BridgeJsonShapePolicy.validate(<String, Object?>{'values': values}),
      throwsA(isA<Exception>()),
    );
  });

  test('JSON depth admits the maximum structurally valid screen tree', () {
    Object? node = <String, Object?>{'children': <Object?>[]};
    for (var depth = 1;
        depth < BridgePayloadSizePolicy.maximumScreenModelDepth;
        depth += 1) {
      node = <String, Object?>{
        'children': <Object?>[node],
      };
    }

    expect(
      () => BridgeJsonShapePolicy.validate(<String, Object?>{
        'snapshot': <String, Object?>{'root': node},
      }),
      returnsNormally,
    );
  });

  test('serialized screen model owns a stricter bound than its response', () {
    final modelJson = <String, Object?>{
      'chunks': List<Object?>.filled(16, 'v' * (32 * 1024)),
    };

    expect(
      () => BridgeScreenModelShapePolicy.validateSerializedJson(modelJson),
      throwsA(
        isA<BridgeFailure>().having(
          (failure) => failure.parameters['payloadPolicyReason'],
          'reason',
          'serialized-screen-model-bytes',
        ),
      ),
    );
    expect(
      BridgePayloadSizePolicy.maximumSerializedScreenModelBytes,
      lessThan(BridgePayloadSizePolicy.maximumSerializedResponseBytes),
    );
  });

  test('shape failures expose a stable machine-readable reason', () {
    Object? value = null;
    for (var depth = 0;
        depth <= BridgePayloadSizePolicy.maximumJsonDepth;
        depth += 1) {
      value = <Object?>[value];
    }

    expect(
      () => BridgeJsonShapePolicy.validate(<String, Object?>{'value': value}),
      throwsA(
        isA<BridgeFailure>().having(
          (failure) => failure.parameters['payloadPolicyReason'],
          'reason',
          'response-json-depth',
        ),
      ),
    );
  });
}
