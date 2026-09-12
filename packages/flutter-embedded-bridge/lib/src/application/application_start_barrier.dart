import '../protocol/generated/bridge_dtos.dart';
import 'dart:async';

import 'package:flutter/foundation.dart';

const applicationStartBarrierCapability =
    'run-scoped-application-start-barrier-v1';

/// Process-local gate that keeps application startup behind the exact
/// run-scoped network binding selected by Console and Runner.
final class ApplicationStartBarrierController {
  ApplicationStartBarrierController() {
    unawaited(_activation.future.catchError((Object _) {}));
  }

  final Completer<void> _activation = Completer<void>();
  String? _bridgeInstanceId;
  ApplicationStartBarrierActivation? _activated;
  ApplicationStartBarrierTerminalException? _terminalError;

  bool get isReady => _bridgeInstanceId != null;
  bool get isActivated => _activated != null;
  bool get isClosed => _terminalError != null;

  @visibleForTesting
  ApplicationStartBarrierActivation? get activationForTest => _activated;

  void bindBridgeInstance(String bridgeInstanceId) {
    if (isClosed) throw StateError('start barrier is closed');
    if (_bridgeInstanceId != null && _bridgeInstanceId != bridgeInstanceId) {
      throw StateError('start barrier already belongs to another bridge');
    }
    _bridgeInstanceId = bridgeInstanceId;
  }

  Future<void> waitUntilActivated() => _activation.future;

  Map<String, Object?> status() => _receipt('status');

  void close({
    required String bridgeInstanceId,
    required String reason,
  }) {
    if (_bridgeInstanceId != bridgeInstanceId) return;
    final existing = _terminalError;
    if (existing != null) return;
    final terminal = ApplicationStartBarrierTerminalException(reason);
    _terminalError = terminal;
    if (!_activation.isCompleted) {
      _activation.completeError(terminal, StackTrace.current);
    }
  }

  Map<String, Object?> activate({
    required String baselineId,
    required String adapterId,
    required String mappingDigest,
    required String networkTransitionHash,
  }) {
    _requireReady();
    if (isClosed) throw StateError('start barrier is closed');
    final requested = ApplicationStartBarrierActivation(
      baselineId: _identifier(baselineId, 'baselineId'),
      adapterId: _identifier(adapterId, 'adapterId'),
      mappingDigest: _digest(mappingDigest, 'mappingDigest'),
      networkTransitionHash:
          _digest(networkTransitionHash, 'networkTransitionHash'),
    );
    final active = _activated;
    if (active != null && active != requested) {
      throw StateError('start barrier is already activated by another mapping');
    }
    if (active == null) {
      _activated = requested;
      _activation.complete();
    }
    return _receipt('activate');
  }

  void _requireReady() {
    if (!isReady) throw StateError('start barrier is not bound to a bridge');
  }

  Map<String, Object?> _receipt(String operation) => <String, Object?>{
        'protocol': applicationStartBarrierCapability,
        'operation': operation,
        'ready': isReady,
        'state': isClosed
            ? 'closed'
            : isActivated
                ? 'activated'
                : 'waiting',
        'bridgeInstanceId': _bridgeInstanceId,
        'activation': _activated?.toJson(),
      };
}

final class ApplicationStartBarrierTerminalException implements Exception {
  const ApplicationStartBarrierTerminalException(this.reason);

  final String reason;

  @override
  String toString() =>
      'Scenario Runner application start barrier closed: $reason';
}

@immutable
final class ApplicationStartBarrierActivation {
  const ApplicationStartBarrierActivation({
    required this.baselineId,
    required this.adapterId,
    required this.mappingDigest,
    required this.networkTransitionHash,
  });

  final String baselineId;
  final String adapterId;
  final String mappingDigest;
  final String networkTransitionHash;

  Map<String, Object?> toJson() => StartBarrierActivationDto(
        baselineId: baselineId,
        adapterId: adapterId,
        mappingDigest: mappingDigest,
        networkTransitionHash: networkTransitionHash,
      ).toJson();

  @override
  bool operator ==(Object other) =>
      other is ApplicationStartBarrierActivation &&
      other.baselineId == baselineId &&
      other.adapterId == adapterId &&
      other.mappingDigest == mappingDigest &&
      other.networkTransitionHash == networkTransitionHash;

  @override
  int get hashCode =>
      Object.hash(baselineId, adapterId, mappingDigest, networkTransitionHash);
}

String _identifier(String value, String field) {
  if (!RegExp(r'^[a-z0-9][a-z0-9._-]{0,127}$').hasMatch(value)) {
    throw ArgumentError('$field is invalid');
  }
  return value;
}

String _digest(String value, String field) {
  if (!RegExp(r'^[a-f0-9]{64}$').hasMatch(value)) {
    throw ArgumentError('$field must be a lowercase SHA-256 digest');
  }
  return value;
}
