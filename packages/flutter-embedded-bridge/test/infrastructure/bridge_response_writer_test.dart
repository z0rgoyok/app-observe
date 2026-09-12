import 'dart:async';
import 'dart:convert';

import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:scenario_runner_flutter_embedded_bridge/src/infrastructure/http/bridge_response_writer.dart';
import 'package:test/test.dart';

void main() {
  test('non-reading transport is aborted by the remaining request budget',
      () async {
    final transport = _BlockedResponseTransport();
    final budget = BridgeExecutionBudget.start(
      const Duration(milliseconds: 20),
    );

    await expectLater(
      const BridgeResponseWriter().write(
        transport: transport,
        statusCode: 200,
        body: const <String, Object?>{'status': 'ok'},
        oversizedBody: const <String, Object?>{'status': 'too-large'},
        budget: budget,
      ),
      throwsA(
        isA<BridgeFailure>().having(
          (error) => error.category,
          'category',
          BridgeFailureCategory.operationTimeout,
        ),
      ),
    );

    expect(transport.deadline, isNotNull);
    expect(transport.aborted, isTrue);
    expect(transport.closeStarted, isFalse);
  });

  test('oversized body is replaced before transport write', () async {
    final transport = _RecordingResponseTransport();
    final budget = BridgeExecutionBudget.start(const Duration(seconds: 3));

    await const BridgeResponseWriter().write(
      transport: transport,
      statusCode: 200,
      body: <String, Object?>{
        'screenModel': 'x' * (BridgeResponseWriter.maximumBodyBytes + 1),
      },
      oversizedBody: const <String, Object?>{'error': 'response-too-large'},
      budget: budget,
    );

    expect(transport.statusCode, 500);
    expect(
      transport.bytes.length,
      lessThanOrEqualTo(BridgeResponseWriter.maximumBodyBytes),
    );
  });

  test('unsupported response value is rejected before JSON encoding', () async {
    final transport = _RecordingResponseTransport();
    final budget = BridgeExecutionBudget.start(const Duration(seconds: 3));
    final explosive = _ExplosiveJsonValue();

    await const BridgeResponseWriter().write(
      transport: transport,
      statusCode: 200,
      body: <String, Object?>{'payload': explosive},
      oversizedBody: const <String, Object?>{'error': 'invalid-shape'},
      budget: budget,
    );

    expect(explosive.toJsonCalled, isFalse);
    expect(transport.statusCode, 500);
    expect(transport.bytes, isNotEmpty);
  });

  test('shape failure can retain its exact bounded diagnostic', () async {
    final transport = _RecordingResponseTransport();
    final budget = BridgeExecutionBudget.start(const Duration(seconds: 3));

    await const BridgeResponseWriter().write(
      transport: transport,
      statusCode: 200,
      body: <String, Object?>{'payload': _ExplosiveJsonValue()},
      oversizedBody: const <String, Object?>{'error': 'response-too-large'},
      shapeFailureBody: (failure) => <String, Object?>{
        'category': failure.category,
        'message': failure.message,
      },
      budget: budget,
    );

    final body =
        jsonDecode(utf8.decode(transport.bytes)) as Map<String, Object?>;
    expect(transport.statusCode, 500);
    expect(body['message'], contains('response JSON value type'));
  });
}

class _RecordingResponseTransport implements BridgeResponseTransport {
  int? statusCode;
  int? contentLength;
  Duration? deadline;
  final List<int> bytes = <int>[];
  bool aborted = false;
  bool closeStarted = false;

  @override
  void prepare({required int statusCode, required int contentLength}) {
    this.statusCode = statusCode;
    this.contentLength = contentLength;
  }

  @override
  void armDeadline(Duration remaining) {
    deadline = remaining;
  }

  @override
  void add(List<int> bytes) {
    this.bytes.addAll(bytes);
  }

  @override
  Future<void> flush() async {}

  @override
  Future<void> close() async {
    closeStarted = true;
  }

  @override
  void abort() {
    aborted = true;
  }
}

final class _BlockedResponseTransport extends _RecordingResponseTransport {
  final Completer<void> _flush = Completer<void>();

  @override
  Future<void> flush() {
    return _flush.future;
  }
}

final class _ExplosiveJsonValue {
  bool toJsonCalled = false;

  Object toJson() {
    toJsonCalled = true;
    throw StateError('jsonEncode must not inspect unsupported response values');
  }
}
