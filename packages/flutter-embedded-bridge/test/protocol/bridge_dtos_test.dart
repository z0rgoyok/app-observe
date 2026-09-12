import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

void main() {
  final node = <String, Object?>{
    'stableId': null,
    'testTag': null,
    'accessibilityId': null,
    'text': null,
    'contentDescription': null,
    'role': null,
    'state': <String, Object?>{},
    'bounds': null,
    'visible': null,
    'scrollable': null,
    'clickable': null,
    'enabled': null,
    'source': null,
  };

  test('generated DTO round trips null fields, empty lists and nested nodes',
      () {
    final json = {
      ...node,
      'children': [
        {...node, 'children': <Object?>[]}
      ]
    };
    expect(UiNodeDto.fromJson(json).toJson(), json);
    expect(UiNodeDto.fromJson(node).toJson(), node);
  });

  test(
      'generated DTO rejects missing required fields and explicit null collections',
      () {
    expect(() => UiNodeDto.fromJson({...node}..remove('state')),
        throwsFormatException);
    expect(() => UiNodeDto.fromJson({...node, 'state': null}),
        throwsFormatException);
    expect(() => UiNodeDto.fromJson({...node, 'children': null}),
        throwsFormatException);
  });

  test('generated DTO rejects invalid enums, types and closed request extras',
      () {
    expect(() => SelectorDto.fromJson({'kind': 'unknown', 'value': 'x'}),
        throwsFormatException);
    expect(
        () => NetworkRouteDto.fromJson({'host': 'localhost', 'port': '8080'}),
        throwsFormatException);
    expect(
        () => NetworkStatusRequestDto.fromJson({
              'timeoutMs': 3000,
              'expectedBridgeInstanceId': 'instance',
              'extra': true,
            }),
        throwsFormatException);
  });
}
