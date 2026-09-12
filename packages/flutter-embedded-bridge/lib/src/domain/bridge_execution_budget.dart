import 'dart:async';

import 'bridge_error.dart';
import '../protocol/bridge_protocol.dart';

typedef BridgeMonotonicClock = Duration Function();

/// One monotonic execution budget shared by every phase of a bridge request.
///
/// Narrowing preserves this budget's original timestamp. The HTTP owner creates
/// a fresh product-operation budget after admitting and parsing the request body.
final class BridgeExecutionBudget {
  BridgeExecutionBudget._({
    required BridgeMonotonicClock clock,
    required Duration startedAt,
    required Duration hardDeadline,
    required Duration deadline,
    Duration? progressWindow,
  })  : _clock = clock,
        _startedAt = startedAt,
        _hardDeadline = hardDeadline,
        _deadline = deadline,
        _progressWindow = progressWindow;

  factory BridgeExecutionBudget.start(
    Duration timeout, {
    BridgeMonotonicClock? clock,
  }) {
    if (timeout <= Duration.zero) {
      throw ArgumentError.value(timeout, 'timeout', 'must be positive');
    }
    if (clock != null) {
      final startedAt = clock();
      return BridgeExecutionBudget._(
        clock: clock,
        startedAt: startedAt,
        hardDeadline: startedAt + timeout,
        deadline: startedAt + timeout,
      );
    }
    final stopwatch = Stopwatch()..start();
    return BridgeExecutionBudget._(
      clock: () => stopwatch.elapsed,
      startedAt: Duration.zero,
      hardDeadline: timeout,
      deadline: timeout,
    );
  }

  final BridgeMonotonicClock _clock;
  final Duration _startedAt;
  final Duration _hardDeadline;
  Duration _deadline;
  final Duration? _progressWindow;
  var _acceptedProgressSequence = 0;

  BridgeExecutionBudget narrowedTo(Duration timeout) {
    if (timeout <= Duration.zero) {
      throw ArgumentError.value(timeout, 'timeout', 'must be positive');
    }
    final requestedDeadline = _startedAt + timeout;
    final narrowedHardDeadline =
        requestedDeadline < _hardDeadline ? requestedDeadline : _hardDeadline;
    final narrowedDeadline =
        narrowedHardDeadline < _deadline ? narrowedHardDeadline : _deadline;
    return BridgeExecutionBudget._(
      clock: _clock,
      startedAt: _startedAt,
      hardDeadline: narrowedHardDeadline,
      deadline: narrowedDeadline,
    );
  }

  /// Начинает ожидание смыслового прогресса внутри уже принятого запроса.
  /// Повторное наблюдение не продлевает окно: владелец операции обязан явно
  /// подтвердить новую последовательную единицу прогресса через [acceptProgress].
  BridgeExecutionBudget awaitingProgress(Duration progressWindow) {
    if (progressWindow <= Duration.zero) {
      throw ArgumentError.value(
        progressWindow,
        'progressWindow',
        'must be positive',
      );
    }
    ensureActive('bridge progress lease admission');
    final now = _clock();
    final progressDeadline = now + progressWindow;
    return BridgeExecutionBudget._(
      clock: _clock,
      startedAt: now,
      hardDeadline: _deadline,
      deadline: progressDeadline < _deadline ? progressDeadline : _deadline,
      progressWindow: progressWindow,
    );
  }

  bool acceptProgress(int sequence, String phase) {
    final progressWindow = _progressWindow;
    if (progressWindow == null) return false;
    if (sequence <= _acceptedProgressSequence) return false;
    if (sequence != _acceptedProgressSequence + 1) {
      throw StateError(
        'Bridge progress sequence must be contiguous: '
        'expected=${_acceptedProgressSequence + 1}, actual=$sequence',
      );
    }
    ensureActive(phase);
    final renewedDeadline = _clock() + progressWindow;
    _deadline =
        renewedDeadline < _hardDeadline ? renewedDeadline : _hardDeadline;
    _acceptedProgressSequence = sequence;
    return true;
  }

  /// Ждёт завершения операции и перечитывает дедлайн после каждого пробуждения.
  /// Поэтому подтверждённый прогресс продлевает ожидание, а зависшая операция
  /// завершается после текущего окна без периодического heartbeat.
  Future<T> awaitOperation<T>(Future<T> operation, String phase) async {
    if (_progressWindow == null) {
      final waitWindow = remaining('$phase admission');
      try {
        final result = await operation.timeout(waitWindow);
        ensureActive('$phase completion');
        return result;
      } on TimeoutException {
        throw timeoutFailure(phase);
      }
    }
    late T result;
    Object? failure;
    StackTrace? failureStackTrace;
    var completed = false;
    final completion = Completer<void>();
    operation.then<void>(
      (value) {
        result = value;
        completed = true;
        completion.complete();
      },
      onError: (Object error, StackTrace stackTrace) {
        failure = error;
        failureStackTrace = stackTrace;
        completed = true;
        completion.complete();
      },
    );
    while (!completed) {
      final waitWindow = remaining('$phase wait');
      final windowElapsed = Completer<void>();
      final timer = Timer(waitWindow, windowElapsed.complete);
      await Future.any<void>(<Future<void>>[
        completion.future,
        windowElapsed.future,
      ]);
      timer.cancel();
      if (!completed) ensureActive(phase);
    }
    if (failure != null) {
      Error.throwWithStackTrace(failure!, failureStackTrace!);
    }
    ensureActive('$phase completion');
    return result;
  }

  Duration remaining(String phase) {
    final remaining = _deadline - _clock();
    if (remaining <= Duration.zero) {
      throw _expired(phase);
    }
    return remaining;
  }

  void ensureActive(String phase) {
    remaining(phase);
  }

  Never rejectExpired(String phase) {
    throw _expired(phase);
  }

  BridgeFailure timeoutFailure(String phase) {
    return _expired(phase);
  }

  BridgeFailure _expired(String phase) {
    return BridgeFailure(
      category: BridgeFailureCategory.operationTimeout,
      message: 'Flutter bridge request exceeded its execution budget during '
          '$phase',
    );
  }
}
