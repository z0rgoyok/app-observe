import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:meta/meta.dart';

import 'app_embedded_bridge_contract.generated.dart';
import 'bridge_error.dart';
import 'bridge_protocol.dart';

/// A target-reachable proxy route. The target provider owns any tunnel that
/// makes this host and port reachable from the application process.
final class ApplicationNetworkRoute {
  const ApplicationNetworkRoute({
    required this.host,
    required this.port,
  })  : assert(host != ''),
        assert(port > 0 && port <= 65535);

  final String host;
  final int port;

  Map<String, Object?> toJson() => _checkedNetworkBindingWireMap(
          AppEmbeddedBridgeWireShapes.networkBindingRoute, <String, Object?>{
        'host': host,
        'port': port,
      });
}

/// Exact ScenarioSession activation selected after environment publication.
final class ApplicationNetworkSessionBinding {
  const ApplicationNetworkSessionBinding({
    required this.proxyInstanceId,
    required this.sessionId,
    required this.leaseId,
    required this.fencingToken,
    required this.activationId,
  });

  final String proxyInstanceId;
  final String sessionId;
  final String leaseId;
  final int fencingToken;
  final String activationId;

  Map<String, Object?> toJson() => _checkedNetworkBindingWireMap(
          AppEmbeddedBridgeWireShapes.networkBindingSession, <String, Object?>{
        'proxyInstanceId': proxyInstanceId,
        'sessionId': sessionId,
        'leaseId': leaseId,
        'fencingToken': fencingToken,
        'activationId': activationId,
      });
}

/// Exact run authority. Proxy identities are opaque and are never compared as
/// a global sequence; fencing is provided by the target-local epoch instead.
final class ApplicationNetworkBindingAuthority {
  const ApplicationNetworkBindingAuthority({
    required this.runId,
    required this.bindingId,
    required this.proxyInstanceId,
  });

  final String runId;
  final String bindingId;
  final String proxyInstanceId;

  Map<String, Object?> toJson() => _checkedNetworkBindingWireMap(
          AppEmbeddedBridgeWireShapes.networkBindingAuthority,
          <String, Object?>{
            'runId': runId,
            'bindingId': bindingId,
            'proxyInstanceId': proxyInstanceId,
          });

  @override
  bool operator ==(Object other) =>
      other is ApplicationNetworkBindingAuthority &&
      other.runId == runId &&
      other.bindingId == bindingId &&
      other.proxyInstanceId == proxyInstanceId;

  @override
  int get hashCode => Object.hash(runId, bindingId, proxyInstanceId);
}

/// A cancellable preparation whose asynchronous work cannot publish a route.
///
/// [commit] and [cancel] are synchronous ownership transfers. Once [cancel]
/// returns, a late [ready] completion must have no externally visible effect.
abstract interface class ApplicationNetworkBindingConsumerMutation {
  Future<void> get ready;

  void commit();

  void cancel();
}

/// Declared worst-case timings for one networking subsystem.
///
/// The registry adds every preparation bound because consumer preparation is
/// invoked sequentially, then adds commit, cancellation and fail-closed
/// quiescence. This covers a late commit failure after earlier consumers were
/// already published. The resulting duration is the complete serialized
/// mutation bound advertised to the lease owner.
final class ApplicationNetworkBindingConsumerTiming {
  const ApplicationNetworkBindingConsumerTiming({
    required this.maxPreparationDuration,
    required this.maxCommitDuration,
    required this.maxCancellationDuration,
    required this.maxForceQuiesceDuration,
  });

  final Duration maxPreparationDuration;
  final Duration maxCommitDuration;
  final Duration maxCancellationDuration;
  final Duration maxForceQuiesceDuration;

  bool get isValid =>
      maxPreparationDuration > Duration.zero &&
      maxCommitDuration >= Duration.zero &&
      maxCancellationDuration >= Duration.zero &&
      maxForceQuiesceDuration >= Duration.zero;
}

final class ApplicationNetworkBindingPreparedMutation
    implements ApplicationNetworkBindingConsumerMutation {
  ApplicationNetworkBindingPreparedMutation({
    required this.ready,
    required void Function() commit,
    required void Function() cancel,
  })  : _commit = commit,
        _cancel = cancel;

  @override
  final Future<void> ready;
  final void Function() _commit;
  final void Function() _cancel;
  var _completed = false;

  @override
  void commit() {
    if (_completed) {
      throw StateError('network binding mutation is already completed');
    }
    _completed = true;
    _commit();
  }

  @override
  void cancel() {
    if (_completed) return;
    _completed = true;
    _cancel();
  }
}

/// One real application networking subsystem: HTTP, WebSocket, gRPC, or
/// another client owner.
///
/// Preparation may drain or build clients asynchronously, but it stays
/// fail-closed until the bridge invokes synchronous [commit]. [forceQuiesce]
/// is the synchronous, idempotent terminal boundary for every partial commit
/// and bridge shutdown. Repeated calls must preserve the quiesced state.
abstract interface class ApplicationNetworkBindingConsumer {
  ApplicationNetworkBindingConsumerTiming get timing;

  ApplicationNetworkBindingConsumerMutation prepareQuiesce();

  ApplicationNetworkBindingConsumerMutation prepareBind(
    ApplicationNetworkRoute route,
  );

  ApplicationNetworkBindingConsumerMutation prepareRestore();

  void forceQuiesce();
}

/// Reusable transactional adapter for application-owned networking runtimes.
///
/// Product integrations implement their transition primitives while this
/// class keeps protocol mapping and exactly-once mutation completion uniform.
abstract base class TransactionalApplicationNetworkBindingConsumer
    implements ApplicationNetworkBindingConsumer {
  const TransactionalApplicationNetworkBindingConsumer({
    required this.timing,
  });

  @override
  final ApplicationNetworkBindingConsumerTiming timing;

  Future<void> prepareTransition();

  void commitQuiescedTransition();

  void commitRouteTransition(ApplicationNetworkRoute route);

  void cancelTransition();

  @override
  ApplicationNetworkBindingConsumerMutation prepareQuiesce() =>
      _prepare(commitQuiescedTransition);

  @override
  ApplicationNetworkBindingConsumerMutation prepareBind(
    ApplicationNetworkRoute route,
  ) =>
      _prepare(() => commitRouteTransition(route));

  @override
  ApplicationNetworkBindingConsumerMutation prepareRestore() =>
      _prepare(commitQuiescedTransition);

  ApplicationNetworkBindingConsumerMutation _prepare(void Function() commit) {
    return ApplicationNetworkBindingPreparedMutation(
      ready: prepareTransition(),
      commit: commit,
      cancel: cancelTransition,
    );
  }
}

/// Declared-slot registry prevents the bridge from advertising readiness while
/// an application networking subsystem is still absent.
final class ApplicationNetworkBindingConsumerRegistry {
  ApplicationNetworkBindingConsumerRegistry({
    required Iterable<String> requiredConsumerIds,
    @visibleForTesting
    ApplicationNetworkBindingMutationTimeout? mutationTimeout,
  })  : _requiredConsumerIds = List.unmodifiable(requiredConsumerIds),
        _mutationTimeout = mutationTimeout ?? _defaultMutationTimeout {
    if (_requiredConsumerIds.isEmpty ||
        _requiredConsumerIds.toSet().length != _requiredConsumerIds.length ||
        _requiredConsumerIds.any((id) => !_consumerIdPattern.hasMatch(id))) {
      throw ArgumentError(
        'requiredConsumerIds must contain unique stable identifiers',
      );
    }
  }

  final List<String> _requiredConsumerIds;
  final ApplicationNetworkBindingMutationTimeout _mutationTimeout;
  final Map<String, ApplicationNetworkBindingConsumer> _consumers =
      <String, ApplicationNetworkBindingConsumer>{};
  bool _sealed = false;
  Duration? _preparationDuration;
  Duration? _maxSerializedMutationDuration;

  bool get isSealed => _sealed;

  List<String> get requiredConsumerIds => _requiredConsumerIds;

  Duration get maxSerializedMutationDuration {
    final duration = _maxSerializedMutationDuration;
    if (!_sealed || duration == null) {
      throw StateError('network binding consumer registry is not sealed');
    }
    return duration;
  }

  void register(
    String consumerId,
    ApplicationNetworkBindingConsumer consumer,
  ) {
    if (_sealed) {
      throw StateError('network binding consumer registry is already sealed');
    }
    if (!_requiredConsumerIds.contains(consumerId)) {
      throw ArgumentError.value(consumerId, 'consumerId', 'undeclared slot');
    }
    if (_consumers.containsKey(consumerId)) {
      throw StateError('network binding consumer already registered');
    }
    _consumers[consumerId] = consumer;
  }

  void sealRegistration() {
    if (_sealed) return;
    final missing = _requiredConsumerIds
        .where((id) => !_consumers.containsKey(id))
        .toList(growable: false);
    if (missing.isNotEmpty) {
      throw StateError(
        'network binding consumers are missing: ${missing.join(', ')}',
      );
    }
    final consumers = _orderedConsumers.toList(growable: false);
    if (consumers.any((consumer) => !consumer.timing.isValid)) {
      throw StateError('network binding consumer timing is invalid');
    }
    final preparationDuration = _sumDurations(
      consumers.map((consumer) => consumer.timing.maxPreparationDuration),
    );
    final commitDuration = _sumDurations(
      consumers.map((consumer) => consumer.timing.maxCommitDuration),
    );
    final compensationDuration = _sumDurations(
      consumers.expand(
        (consumer) => <Duration>[
          consumer.timing.maxCancellationDuration,
          consumer.timing.maxForceQuiesceDuration,
        ],
      ),
    );
    final maxSerializedMutationDuration =
        preparationDuration + commitDuration + compensationDuration;
    if (maxSerializedMutationDuration >
        ApplicationNetworkBindingTimingPolicy
            .maximumSerializedMutationDuration) {
      throw StateError(
        'network binding consumer transition exceeds bridge mutation budget',
      );
    }
    _preparationDuration = preparationDuration;
    _maxSerializedMutationDuration = maxSerializedMutationDuration;
    _sealed = true;
  }

  _PreparedApplicationNetworkMutation prepareQuiesce() => _prepare(
        operation: 'quiesce',
        prepare: (consumer) => consumer.prepareQuiesce(),
      );

  _PreparedApplicationNetworkMutation prepareBind(
    ApplicationNetworkRoute route,
  ) =>
      _prepare(
        operation: 'bind',
        prepare: (consumer) => consumer.prepareBind(route),
      );

  _PreparedApplicationNetworkMutation prepareRestore() => _prepare(
        operation: 'restore',
        consumers: _orderedConsumers.toList(growable: false).reversed,
        prepare: (consumer) => consumer.prepareRestore(),
      );

  void _forceQuiesceAll() {
    if (!_sealed) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.networkBindingNotReady,
        message: 'Application network binding consumers are not sealed',
        statusCode: 503,
      );
    }
    final failures = <Object>[];
    for (final consumer in _orderedConsumers) {
      _invokeBounded(
        operation: 'terminal forceQuiesce',
        bound: consumer.timing.maxForceQuiesceDuration,
        action: consumer.forceQuiesce,
        failures: failures,
      );
    }
    if (failures.isNotEmpty) {
      throw BridgeFailure(
        category: BridgeFailureCategory.networkBindingConsumerFailure,
        message: 'Application network terminal quiescence failed: '
            '${failures.join('; ')}',
      );
    }
  }

  Iterable<ApplicationNetworkBindingConsumer> get _orderedConsumers =>
      _requiredConsumerIds.map((id) => _consumers[id]!);

  _PreparedApplicationNetworkMutation _prepare({
    required String operation,
    Iterable<ApplicationNetworkBindingConsumer>? consumers,
    required ApplicationNetworkBindingConsumerMutation Function(
      ApplicationNetworkBindingConsumer,
    ) prepare,
  }) {
    if (!_sealed) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.networkBindingNotReady,
        message: 'Application network binding consumers are not sealed',
        statusCode: 503,
      );
    }
    final selected = (consumers ?? _orderedConsumers).toList(growable: false);
    final lifecycle = Stopwatch()..start();
    final prepared = <_PreparedConsumerMutation>[];
    try {
      for (final consumer in selected) {
        final mutation = prepare(consumer);
        prepared.add(
          _PreparedConsumerMutation(
            consumer: consumer,
            mutation: mutation,
          ),
        );
      }
      final remainingPreparation = _preparationDuration! - lifecycle.elapsed;
      if (remainingPreparation <= Duration.zero) {
        throw TimeoutException(
          'Application network mutation preparation exceeded its '
          'declared bound',
        );
      }
      return _PreparedApplicationNetworkMutation(
        operation: operation,
        prepared: prepared,
        lifecycle: lifecycle,
        maxSerializedDuration: maxSerializedMutationDuration,
        timeout: _mutationTimeout(remainingPreparation),
      );
    } catch (error, stackTrace) {
      final compensationFailures = _cancelAndForceQuiesce(prepared);
      Error.throwWithStackTrace(
        BridgeFailure(
          category: BridgeFailureCategory.networkBindingConsumerFailure,
          message: 'Application network consumer failed to prepare '
              '$operation: $error${_failureSuffix(compensationFailures)}',
        ),
        stackTrace,
      );
    }
  }

  List<Object> _cancelAndForceQuiesce(
    List<_PreparedConsumerMutation> prepared,
  ) {
    final failures = <Object>[];
    for (final entry in prepared) {
      _invokeBounded(
        operation: 'cancel',
        bound: entry.consumer.timing.maxCancellationDuration,
        action: entry.mutation.cancel,
        failures: failures,
      );
    }
    for (final consumer in _orderedConsumers) {
      _invokeBounded(
        operation: 'forceQuiesce',
        bound: consumer.timing.maxForceQuiesceDuration,
        action: consumer.forceQuiesce,
        failures: failures,
      );
    }
    return failures;
  }

  static Future<void> _defaultMutationTimeout(Duration duration) =>
      Future<void>.delayed(duration);

  static final _consumerIdPattern =
      RegExp(r'^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$');
}

/// Cross-platform protocol timing envelope for one embedded application target.
///
/// Platform adapters may publish a lower serialized mutation bound. The
/// maximum leaves an explicit two-second envelope inside the protocol request
/// timeout for receipt projection, response transport and scheduler jitter.
abstract final class ApplicationNetworkBindingTimingPolicy {
  static const endpointRequestMilliseconds = 10000;
  static const endpointRequestDuration = Duration(
    milliseconds: endpointRequestMilliseconds,
  );
  static const responseCompletionReserve = Duration(seconds: 2);
  static const maximumSerializedMutationDuration = Duration(seconds: 8);
}

final class _PreparedConsumerMutation {
  const _PreparedConsumerMutation({
    required this.consumer,
    required this.mutation,
  });

  final ApplicationNetworkBindingConsumer consumer;
  final ApplicationNetworkBindingConsumerMutation mutation;
}

final class _PreparedApplicationNetworkMutation {
  _PreparedApplicationNetworkMutation({
    required this.operation,
    required this.prepared,
    required this.lifecycle,
    required this.maxSerializedDuration,
    required Future<void> timeout,
  }) : _timeout = timeout;

  final String operation;
  final List<_PreparedConsumerMutation> prepared;
  final Stopwatch lifecycle;
  final Duration maxSerializedDuration;
  final Future<void> _timeout;
  bool _closed = false;

  Future<void> awaitReady() async {
    try {
      final completed = await Future.any<bool>(<Future<bool>>[
        Future.wait<void>(prepared.map((entry) => entry.mutation.ready))
            .then((_) => true),
        _timeout.then((_) => false),
      ]);
      if (!completed) {
        throw TimeoutException(
          'Application network mutation exceeded its declared bound',
        );
      }
    } catch (error, stackTrace) {
      Error.throwWithStackTrace(
        BridgeFailure(
          category: BridgeFailureCategory.networkBindingConsumerFailure,
          message: 'Application network consumer failed during '
              '$operation: $error',
        ),
        stackTrace,
      );
    }
  }

  void commit() {
    if (_closed) {
      throw StateError('application network mutation is already closed');
    }
    try {
      for (final entry in prepared) {
        final failures = <Object>[];
        _invokeBounded(
          operation: 'commit',
          bound: entry.consumer.timing.maxCommitDuration,
          action: entry.mutation.commit,
          failures: failures,
        );
        if (failures.isNotEmpty) {
          throw StateError(failures.join('; '));
        }
      }
      _requireLifecycleBound();
      _closed = true;
    } catch (error, stackTrace) {
      Error.throwWithStackTrace(
        BridgeFailure(
          category: BridgeFailureCategory.networkBindingConsumerFailure,
          message: 'Application network consumer commit failed during '
              '$operation: $error',
        ),
        stackTrace,
      );
    }
  }

  void cancelAndQuiesce() {
    if (_closed) return;
    _closed = true;
    final failures = <Object>[];
    for (final entry in prepared) {
      _invokeBounded(
        operation: 'cancel',
        bound: entry.consumer.timing.maxCancellationDuration,
        action: entry.mutation.cancel,
        failures: failures,
      );
    }
    for (final entry in prepared) {
      _invokeBounded(
        operation: 'forceQuiesce',
        bound: entry.consumer.timing.maxForceQuiesceDuration,
        action: entry.consumer.forceQuiesce,
        failures: failures,
      );
    }
    if (lifecycle.elapsed > maxSerializedDuration) {
      failures.add(
        TimeoutException(
          'Application network mutation exceeded its complete serialized '
          'bound',
        ),
      );
    }
    if (failures.isNotEmpty) {
      throw BridgeFailure(
        category: BridgeFailureCategory.networkBindingConsumerFailure,
        message: 'Application network mutation compensation failed: '
            '${failures.join('; ')}',
      );
    }
  }

  void _requireLifecycleBound() {
    if (lifecycle.elapsed > maxSerializedDuration) {
      throw TimeoutException(
        'Application network mutation exceeded its complete serialized bound',
      );
    }
  }
}

Duration _sumDurations(Iterable<Duration> durations) => durations.fold(
      Duration.zero,
      (total, duration) => total + duration,
    );

void _invokeBounded({
  required String operation,
  required Duration bound,
  required void Function() action,
  required List<Object> failures,
}) {
  final stopwatch = Stopwatch()..start();
  try {
    action();
  } catch (error) {
    failures.add(error);
  } finally {
    stopwatch.stop();
  }
  if (stopwatch.elapsed > bound) {
    failures.add(
      TimeoutException(
        'Application network $operation exceeded its declared bound',
      ),
    );
  }
}

String _failureSuffix(List<Object> failures) =>
    failures.isEmpty ? '' : '; compensation failed: ${failures.join('; ')}';

typedef ApplicationNetworkBindingMutationTimeout = Future<void> Function(
  Duration duration,
);

enum ApplicationNetworkBindingState {
  base,
  quiesced,
  bound,
  terminalQuiesced,
  restoreFailed,
  terminalizationFailed,
  terminated,
}

@immutable
final class ApplicationNetworkBindingTerminalReceipt {
  const ApplicationNetworkBindingTerminalReceipt(this.payload);

  final Map<String, Object?> payload;
}

/// Target-local state machine for Network Binding Protocol v1.
///
/// Route and lease revisions are intentionally independent: Console renewals
/// cannot invalidate Runner route CAS.
final class ApplicationNetworkBindingController {
  ApplicationNetworkBindingController({
    required this.registry,
    @visibleForTesting ApplicationNetworkBindingMonotonicClock? clock,
    @visibleForTesting Duration restoreRetryDelay = const Duration(seconds: 1),
  })  : _clock = clock ?? _newMonotonicClock(),
        _restoreRetryDelay = restoreRetryDelay {
    if (restoreRetryDelay <= Duration.zero ||
        restoreRetryDelay > const Duration(minutes: 1)) {
      throw ArgumentError.value(
        restoreRetryDelay,
        'restoreRetryDelay',
        'must be between zero and one minute',
      );
    }
  }

  final ApplicationNetworkBindingConsumerRegistry registry;
  final ApplicationNetworkBindingMonotonicClock _clock;
  final Duration _restoreRetryDelay;
  final _serial = _ApplicationNetworkBindingSerialGate();

  String? _bridgeInstanceId;
  ApplicationNetworkBindingAuthority? _authority;
  ApplicationNetworkRoute? _route;
  ApplicationNetworkSessionBinding? _sessionBinding;
  ApplicationNetworkBindingState _state = ApplicationNetworkBindingState.base;
  int _targetLocalFencingEpoch = 0;
  int _routeRevision = 0;
  int _leaseRevision = 0;
  Duration? _leaseDeadline;
  Timer? _watchdog;
  String _transitionHash = _genesisTransitionHash;
  Map<String, Object?>? _tombstone;
  bool _terminalizationRequested = false;

  bool get isReady => registry.isSealed && _bridgeInstanceId != null;

  Duration get maxSerializedMutationDuration =>
      registry.maxSerializedMutationDuration;

  int get maxSerializedMutationMilliseconds {
    final microseconds = maxSerializedMutationDuration.inMicroseconds;
    return (microseconds + Duration.microsecondsPerMillisecond - 1) ~/
        Duration.microsecondsPerMillisecond;
  }

  void bindBridgeInstance(String bridgeInstanceId) {
    if (_bridgeInstanceId != null && _bridgeInstanceId != bridgeInstanceId) {
      throw StateError(
          'network binding controller already belongs to a bridge');
    }
    _bridgeInstanceId = bridgeInstanceId;
  }

  Future<Map<String, Object?>> status() => _serial.run(_status);

  /// Возвращает точный прогон, которому принадлежит сетевая граница процесса.
  ///
  /// Чтение через шлюз изменений не позволяет bootstrap увидеть authority,
  /// пока переход сетевой привязки ещё не зафиксирован.
  Future<String?> activeRunId() => _serial.run(() async => _authority?.runId);

  Future<Map<String, Object?>> register(
    ApplicationNetworkBindingAuthority authority,
    Duration ttl,
  ) {
    _requireMutationAdmission();
    return _serial.run(() async {
      _requireReady();
      _requireTtl(ttl);
      if (_authority != null) {
        throw const BridgeFailure(
          category: BridgeFailureCategory.networkBindingConflict,
          message: 'Another application network binding authority is active',
        );
      }
      _targetLocalFencingEpoch += 1;
      _authority = authority;
      _route = null;
      _sessionBinding = null;
      _state = ApplicationNetworkBindingState.base;
      _leaseRevision += 1;
      _setDeadline(ttl);
      _recordRouteTransition('register');
      _tombstone = null;
      return _receipt('register');
    });
  }

  Future<Map<String, Object?>> renew({
    required ApplicationNetworkBindingAuthority authority,
    required int targetLocalFencingEpoch,
    required Duration ttl,
  }) {
    _requireMutationAdmission();
    return _serial.run(() async {
      _requireReady();
      _requireTtl(ttl);
      _requireAuthority(authority, targetLocalFencingEpoch);
      _requireLiveLease();
      if (_state == ApplicationNetworkBindingState.restoreFailed) {
        throw const BridgeFailure(
          category: BridgeFailureCategory.networkBindingConsumerFailure,
          message: 'Application network binding restore must be retried',
        );
      }
      _leaseRevision += 1;
      _setDeadline(ttl);
      return _receipt('renew');
    });
  }

  Future<Map<String, Object?>> quiesce({
    required ApplicationNetworkBindingAuthority authority,
    required int targetLocalFencingEpoch,
    required int expectedRouteRevision,
  }) {
    _requireMutationAdmission();
    return _serial.run(() async {
      _requireTransition(
        authority,
        targetLocalFencingEpoch,
        expectedRouteRevision,
        expectedState: ApplicationNetworkBindingState.base,
      );
      final mutation = registry.prepareQuiesce();
      try {
        await mutation.awaitReady();
        _requireTransition(
          authority,
          targetLocalFencingEpoch,
          expectedRouteRevision,
          expectedState: ApplicationNetworkBindingState.base,
        );
        mutation.commit();
      } catch (error, stackTrace) {
        _abortMutation(mutation, error, stackTrace);
      }
      _state = ApplicationNetworkBindingState.quiesced;
      _recordRouteTransition('quiesce');
      return _receipt('quiesce');
    });
  }

  Future<Map<String, Object?>> bind({
    required ApplicationNetworkBindingAuthority authority,
    required int targetLocalFencingEpoch,
    required int expectedRouteRevision,
    required ApplicationNetworkRoute route,
    required ApplicationNetworkSessionBinding sessionBinding,
  }) {
    _requireMutationAdmission();
    return _serial.run(() async {
      _requireTransition(
        authority,
        targetLocalFencingEpoch,
        expectedRouteRevision,
        expectedState: ApplicationNetworkBindingState.quiesced,
      );
      final mutation = registry.prepareBind(route);
      try {
        await mutation.awaitReady();
        _requireTransition(
          authority,
          targetLocalFencingEpoch,
          expectedRouteRevision,
          expectedState: ApplicationNetworkBindingState.quiesced,
        );
        mutation.commit();
      } catch (error, stackTrace) {
        _abortMutation(mutation, error, stackTrace);
      }
      _route = route;
      _sessionBinding = sessionBinding;
      _state = ApplicationNetworkBindingState.bound;
      _recordRouteTransition('bind');
      return _receipt('bind');
    });
  }

  Future<Map<String, Object?>> terminalQuiesce({
    required ApplicationNetworkBindingAuthority authority,
    required int targetLocalFencingEpoch,
    required int expectedRouteRevision,
  }) {
    _requireMutationAdmission();
    return _serial.run(() async {
      _requireTransition(
        authority,
        targetLocalFencingEpoch,
        expectedRouteRevision,
        expectedState: ApplicationNetworkBindingState.bound,
      );
      final mutation = registry.prepareQuiesce();
      try {
        await mutation.awaitReady();
        _requireTransition(
          authority,
          targetLocalFencingEpoch,
          expectedRouteRevision,
          expectedState: ApplicationNetworkBindingState.bound,
        );
        mutation.commit();
      } catch (error, stackTrace) {
        _abortMutation(mutation, error, stackTrace);
      }
      _state = ApplicationNetworkBindingState.terminalQuiesced;
      _recordRouteTransition('terminal-quiesce');
      return _receipt('terminal-quiesce');
    });
  }

  Future<Map<String, Object?>> restore({
    required ApplicationNetworkBindingAuthority authority,
    required int targetLocalFencingEpoch,
    required int expectedRouteRevision,
  }) {
    _requireMutationAdmission();
    return _serial.run(() async {
      _requireAuthority(authority, targetLocalFencingEpoch);
      _requireRouteRevision(expectedRouteRevision);
      return _restoreOwned('restore');
    });
  }

  /// Permanently fences this bridge instance and forces every registered
  /// consumer into its idempotent fail-closed state.
  ///
  /// A failed attempt remains fenced and may be retried. Authority and route
  /// identity are cleared only after every consumer confirms quiescence.
  Future<ApplicationNetworkBindingTerminalReceipt> terminalize() {
    _terminalizationRequested = true;
    _watchdog?.cancel();
    return _serial.run(() async {
      _watchdog?.cancel();
      if (_state == ApplicationNetworkBindingState.terminated) {
        return ApplicationNetworkBindingTerminalReceipt(
          _receipt('terminalize'),
        );
      }
      final authority = _authority;
      final sessionBinding = _sessionBinding;
      try {
        registry._forceQuiesceAll();
      } catch (error, stackTrace) {
        _state = ApplicationNetworkBindingState.terminalizationFailed;
        _recordRouteTransition('terminalize-failed');
        Error.throwWithStackTrace(error, stackTrace);
      }
      _state = ApplicationNetworkBindingState.terminated;
      _route = null;
      _leaseDeadline = null;
      _recordRouteTransition('terminalize');
      _tombstone = <String, Object?>{
        'authority': authority?.toJson(),
        'targetLocalFencingEpoch': _targetLocalFencingEpoch,
        'sessionBinding': sessionBinding?.toJson(),
        'cause': 'bridge-terminalized',
        'routeRevision': _routeRevision,
        'transitionHash': _transitionHash,
      };
      _sessionBinding = null;
      _authority = null;
      return ApplicationNetworkBindingTerminalReceipt(
        _receipt('terminalize'),
      );
    });
  }

  Future<Map<String, Object?>> _status() async {
    if (_authority != null && _isExpired) {
      await _restoreOwned('watchdog-expired');
    }
    return _receipt('status');
  }

  Future<Map<String, Object?>> _restoreOwned(String cause) async {
    final authority = _authority;
    final epoch = _targetLocalFencingEpoch;
    if (authority == null) {
      return _receipt(cause);
    }
    _watchdog?.cancel();
    Object? restoreFailure;
    _PreparedApplicationNetworkMutation? mutation;
    try {
      mutation = registry.prepareRestore();
      await mutation.awaitReady();
      _requireAuthority(authority, epoch);
      mutation.commit();
    } catch (error) {
      try {
        mutation?.cancelAndQuiesce();
        restoreFailure = error;
      } catch (compensationError) {
        restoreFailure = BridgeFailure(
          category: BridgeFailureCategory.networkBindingConsumerFailure,
          message: 'Application network restore failed: $error; '
              'compensation failed: $compensationError',
        );
      }
    }
    if (restoreFailure != null) {
      _state = ApplicationNetworkBindingState.restoreFailed;
      _recordRouteTransition('$cause-failed');
      _scheduleRestoreRetry();
      throw BridgeFailure(
        category: BridgeFailureCategory.networkBindingConsumerFailure,
        message: 'Application network restore failed: $restoreFailure',
      );
    }
    _state = ApplicationNetworkBindingState.base;
    _route = null;
    _leaseDeadline = null;
    _recordRouteTransition(cause);
    _tombstone = <String, Object?>{
      'authority': authority.toJson(),
      'targetLocalFencingEpoch': epoch,
      'sessionBinding': _sessionBinding?.toJson(),
      'cause': cause,
      'routeRevision': _routeRevision,
      'transitionHash': _transitionHash,
    };
    _sessionBinding = null;
    _authority = null;
    final receipt = _receipt(cause);
    return receipt;
  }

  void _setDeadline(Duration ttl) {
    _watchdog?.cancel();
    _leaseDeadline = _clock() + ttl;
    _watchdog = Timer(ttl, () {
      unawaited(
        _serial.run(() async {
          if (_authority != null && _isExpired) {
            try {
              await _restoreOwned('watchdog-expired');
            } catch (_) {
              // State and tombstone remain observable even if restore failed.
            }
          }
        }),
      );
    });
  }

  void _scheduleRestoreRetry() {
    _watchdog?.cancel();
    _leaseDeadline = _clock() + _restoreRetryDelay;
    _watchdog = Timer(_restoreRetryDelay, () {
      unawaited(
        _serial.run(() async {
          if (_authority == null ||
              _state != ApplicationNetworkBindingState.restoreFailed) {
            return;
          }
          try {
            await _restoreOwned('restore-retry');
          } catch (_) {
            // _restoreOwned schedules the next bounded retry under the same
            // target-local authority and fencing epoch.
          }
        }),
      );
    });
  }

  bool get _isExpired {
    final deadline = _leaseDeadline;
    return deadline != null && _clock() >= deadline;
  }

  void _requireTransition(
    ApplicationNetworkBindingAuthority authority,
    int targetLocalFencingEpoch,
    int expectedRouteRevision, {
    required ApplicationNetworkBindingState expectedState,
  }) {
    _requireReady();
    _requireAuthority(authority, targetLocalFencingEpoch);
    _requireLiveLease();
    _requireRouteRevision(expectedRouteRevision);
    if (_state != expectedState) {
      throw BridgeFailure(
        category: BridgeFailureCategory.networkBindingConflict,
        message: 'Expected ${expectedState.name}, actual ${_state.name}',
      );
    }
  }

  void _requireReady() {
    if (!isReady) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.networkBindingNotReady,
        message: 'Application network binding consumers are not ready',
        statusCode: 503,
      );
    }
  }

  void _requireMutationAdmission() {
    if (_terminalizationRequested) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.networkBindingConflict,
        message: 'Application network binding is terminalizing',
        statusCode: 503,
      );
    }
  }

  void _requireTtl(Duration ttl) {
    if (ttl < const Duration(seconds: 1) || ttl > const Duration(minutes: 10)) {
      throw ArgumentError('ttlMs must be between 1000 and 600000');
    }
  }

  Never _abortMutation(
    _PreparedApplicationNetworkMutation mutation,
    Object error,
    StackTrace stackTrace,
  ) {
    try {
      mutation.cancelAndQuiesce();
    } catch (compensationError) {
      Error.throwWithStackTrace(
        BridgeFailure(
          category: BridgeFailureCategory.networkBindingConsumerFailure,
          message: 'Application network mutation failed: $error; '
              'compensation failed: $compensationError',
        ),
        stackTrace,
      );
    }
    Error.throwWithStackTrace(error, stackTrace);
  }

  void _requireAuthority(
    ApplicationNetworkBindingAuthority authority,
    int targetLocalFencingEpoch,
  ) {
    if (_authority != authority ||
        _targetLocalFencingEpoch != targetLocalFencingEpoch) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.networkBindingStale,
        message: 'Application network binding authority is stale',
      );
    }
  }

  void _requireRouteRevision(int expectedRouteRevision) {
    if (_routeRevision != expectedRouteRevision) {
      throw BridgeFailure(
        category: BridgeFailureCategory.networkBindingStale,
        message: 'Expected routeRevision $expectedRouteRevision, '
            'actual $_routeRevision',
      );
    }
  }

  void _requireLiveLease() {
    if (_isExpired) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.networkBindingExpired,
        message: 'Application network binding lease expired',
      );
    }
  }

  void _recordRouteTransition(String operation) {
    final previousRevision = _routeRevision;
    _routeRevision += 1;
    final canonical = jsonEncode(<String, Object?>{
      'previousHash': _transitionHash,
      'bridgeInstanceId': _bridgeInstanceId,
      'operation': operation,
      'previousRouteRevision': previousRevision,
      'routeRevision': _routeRevision,
      'leaseRevision': _leaseRevision,
      'state': _state.name,
      'authority': _authority?.toJson(),
      'targetLocalFencingEpoch': _targetLocalFencingEpoch,
      'route': _route?.toJson(),
      'sessionBinding': _sessionBinding?.toJson(),
    });
    _transitionHash = sha256.convert(utf8.encode(canonical)).toString();
  }

  Map<String, Object?> _receipt(String operation) =>
      _checkedNetworkBindingReceiptPayload(<String, Object?>{
        'protocol': applicationNetworkBindingCapability,
        'operation': operation,
        'ready': isReady,
        'state': _state.name,
        'authority': _authority?.toJson(),
        'targetLocalFencingEpoch': _targetLocalFencingEpoch,
        'routeRevision': _routeRevision,
        'leaseRevision': _leaseRevision,
        'leaseRemainingMs': _leaseDeadline == null
            ? null
            : (_leaseDeadline! - _clock()).inMilliseconds.clamp(0, 600000),
        'route': _route?.toJson(),
        'sessionBinding': _sessionBinding?.toJson(),
        'transitionHash': _transitionHash,
        'tombstone': _tombstone,
      });

  static const _genesisTransitionHash =
      '0000000000000000000000000000000000000000000000000000000000000000';
}

typedef ApplicationNetworkBindingMonotonicClock = Duration Function();

Map<String, Object?> _checkedNetworkBindingWireMap(
  AppEmbeddedBridgeWireShape shape,
  Map<String, Object?> value,
) {
  if (!shape.accepts(value.keys)) {
    throw StateError('Application network binding wire shape is invalid');
  }
  return value;
}

Map<String, Object?> _checkedNetworkBindingReceiptPayload(
  Map<String, Object?> value,
) {
  _checkedNetworkBindingWireMap(
    AppEmbeddedBridgeWireShapes.networkBindingReceiptPayload,
    value,
  );
  for (final entry in <(String, AppEmbeddedBridgeWireShape)>[
    ('authority', AppEmbeddedBridgeWireShapes.networkBindingAuthority),
    ('route', AppEmbeddedBridgeWireShapes.networkBindingRoute),
    ('sessionBinding', AppEmbeddedBridgeWireShapes.networkBindingSession),
  ]) {
    final nested = value[entry.$1];
    if (nested != null && nested is! Map<String, Object?>) {
      throw StateError('Application network binding ${entry.$1} is invalid');
    }
    if (nested is Map<String, Object?>) {
      _checkedNetworkBindingWireMap(entry.$2, nested);
    }
  }
  final tombstone = value['tombstone'];
  if (tombstone != null && tombstone is! Map<String, Object?>) {
    throw StateError('Application network binding tombstone is invalid');
  }
  if (tombstone is Map<String, Object?>) {
    _checkedNetworkBindingWireMap(
      AppEmbeddedBridgeWireShapes.networkBindingTombstone,
      tombstone,
    );
    final tombstoneAuthority = tombstone['authority'];
    if (tombstoneAuthority is Map<String, Object?>) {
      _checkedNetworkBindingWireMap(
        AppEmbeddedBridgeWireShapes.networkBindingAuthority,
        tombstoneAuthority,
      );
    }
    final tombstoneSession = tombstone['sessionBinding'];
    if (tombstoneSession is Map<String, Object?>) {
      _checkedNetworkBindingWireMap(
        AppEmbeddedBridgeWireShapes.networkBindingSession,
        tombstoneSession,
      );
    }
  }
  return value;
}

ApplicationNetworkBindingMonotonicClock _newMonotonicClock() {
  final stopwatch = Stopwatch()..start();
  return () => stopwatch.elapsed;
}

final class _ApplicationNetworkBindingSerialGate {
  Future<void> _tail = Future<void>.value();

  Future<T> run<T>(Future<T> Function() operation) async {
    final predecessor = _tail;
    final completion = Completer<void>();
    _tail = completion.future;
    await predecessor;
    try {
      return await operation();
    } finally {
      completion.complete();
    }
  }
}
