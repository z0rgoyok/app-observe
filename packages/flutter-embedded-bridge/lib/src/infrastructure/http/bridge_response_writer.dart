import 'dart:async';
import 'dart:convert';

import '../../domain/bridge_error.dart';
import '../../domain/bridge_execution_budget.dart';
import '../bridge_payload_shape_policy.dart';

abstract interface class BridgeResponseTransport {
  void prepare({
    required int statusCode,
    required int contentLength,
  });

  void armDeadline(Duration remaining);

  void add(List<int> bytes);

  Future<void> flush();

  Future<void> close();

  void abort();
}

final class BridgeResponseWriter {
  const BridgeResponseWriter();

  static const maximumBodyBytes =
      BridgePayloadSizePolicy.maximumSerializedResponseBytes;

  Future<void> write({
    required BridgeResponseTransport transport,
    required int statusCode,
    required Map<String, Object?> body,
    required Map<String, Object?> oversizedBody,
    Map<String, Object?> Function(BridgeFailure failure)? shapeFailureBody,
    required BridgeExecutionBudget budget,
  }) async {
    late final _EncodedResponse response;
    try {
      final encoded = _encode(body, budget);
      response = encoded.length <= maximumBodyBytes
          ? _EncodedResponse(statusCode, encoded)
          : _EncodedResponse(500, _encode(oversizedBody, budget));
    } on BridgeFailure catch (failure) {
      response = _EncodedResponse(
        failure.statusCode,
        _encode(shapeFailureBody?.call(failure) ?? oversizedBody, budget),
      );
    }
    if (response.bytes.length > maximumBodyBytes) {
      throw StateError('Oversized-response fallback exceeds response limit');
    }

    budget.ensureActive('response transport admission');
    transport.prepare(
      statusCode: response.statusCode,
      contentLength: response.bytes.length,
    );
    final remaining = budget.remaining('response transport deadline');
    transport.armDeadline(remaining);
    transport.add(response.bytes);

    try {
      await (() async {
        await transport.flush();
        budget.ensureActive('response flush');
        await transport.close();
        budget.ensureActive('response close');
      })()
          .timeout(remaining);
    } on TimeoutException {
      transport.abort();
      budget.rejectExpired('response transport');
    } catch (_) {
      transport.abort();
      rethrow;
    }
  }

  List<int> _encode(Map<String, Object?> body, BridgeExecutionBudget budget) {
    budget.ensureActive('response JSON encode');
    BridgeJsonShapePolicy.validate(body);
    final bytes = utf8.encode(jsonEncode(body));
    budget.ensureActive('response JSON encoded');
    return bytes;
  }
}

final class _EncodedResponse {
  const _EncodedResponse(this.statusCode, this.bytes);

  final int statusCode;
  final List<int> bytes;
}
