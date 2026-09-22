/// Сигнализирует, что точка интеграции сохранена, а активный bridge ещё не подключён.
final class AppObserveBridgeUnavailableException implements Exception {
  const AppObserveBridgeUnavailableException(this.operation);

  final String operation;

  @override
  String toString() =>
      'App-observe bridge недоступен для операции «$operation».';
}

/// Идентифицирует активированный тестовый прогон после появления bridge.
final class AppObserveFlutterRunActivation {
  const AppObserveFlutterRunActivation({required this.runId});

  final String runId;
}

/// Нейтральный lifecycle-порт процесса приложения.
abstract interface class AppObserveLifecycle {
  Future<void> start();

  Future<AppObserveFlutterRunActivation> waitUntilRunActivated();

  Future<void> dispose();
}

/// Ограничивает операцию тем же явным бюджетом, который использует потребитель.
final class BridgeExecutionBudget {
  BridgeExecutionBudget._(this.timeout);

  factory BridgeExecutionBudget.start(Duration timeout) {
    if (timeout <= Duration.zero) {
      throw ArgumentError.value(timeout, 'timeout', 'must be positive');
    }
    return BridgeExecutionBudget._(timeout);
  }

  final Duration timeout;
}

final class ScreenBounds {
  const ScreenBounds({
    required this.left,
    required this.top,
    required this.right,
    required this.bottom,
  });

  final double left;
  final double top;
  final double right;
  final double bottom;
}

final class ScreenNode {
  const ScreenNode({
    this.stableId,
    this.testTag,
    this.accessibilityId,
    this.text,
    this.contentDescription,
    this.role,
    this.state = const <String, String>{},
    this.bounds,
    this.visible,
    this.scrollable,
    this.clickable,
    this.enabled,
    this.source,
    this.children = const <ScreenNode>[],
  });

  final String? stableId;
  final String? testTag;
  final String? accessibilityId;
  final String? text;
  final String? contentDescription;
  final String? role;
  final Map<String, String> state;
  final ScreenBounds? bounds;
  final bool? visible;
  final bool? scrollable;
  final bool? clickable;
  final bool? enabled;
  final String? source;
  final List<ScreenNode> children;
}

final class ScreenModel {
  const ScreenModel({
    this.screenId,
    required this.source,
    required this.root,
    required this.capturedAtEpochMs,
  });

  final String? screenId;
  final String source;
  final ScreenNode root;
  final int capturedAtEpochMs;
}

enum ScreenSelectorKind {
  stableId('stableId'),
  testTag('testTag'),
  accessibilityId('accessibilityId'),
  text('text'),
  contentDescription('contentDescription'),
  role('role');

  const ScreenSelectorKind(this.wireValue);

  final String wireValue;
}

final class ScreenSelector {
  const ScreenSelector({required this.kind, required this.value});

  final ScreenSelectorKind kind;
  final String value;
}

enum ScreenObservationKind {
  text('text'),
  contentDescription('contentDescription'),
  testTag('testTag'),
  resourceId('resourceId'),
  clickable('clickable');

  const ScreenObservationKind(this.wireValue);

  final String wireValue;
}

enum ScreenObservationMatch {
  exact('exact'),
  contains('contains');

  const ScreenObservationMatch(this.wireValue);

  final String wireValue;
}

final class ScreenObservationQueryEntry {
  const ScreenObservationQueryEntry({
    required this.id,
    required this.kind,
    required this.value,
    required this.match,
    required this.normalizeWhitespace,
    this.within,
  });

  final String id;
  final ScreenObservationKind kind;
  final String value;
  final ScreenObservationMatch match;
  final bool normalizeWhitespace;
  final ScreenSelector? within;
}

final class ScreenObservationQuery {
  const ScreenObservationQuery({required this.entries})
      : assert(entries.length > 0);

  final List<ScreenObservationQueryEntry> entries;
}

final class ScreenObservationProjection {
  const ScreenObservationProjection({
    required this.queryId,
    required this.matchedCount,
    required this.nodes,
  });

  final String queryId;
  final int matchedCount;
  final List<ScreenNode> nodes;
}

final class ScreenObservationResult {
  const ScreenObservationResult({
    required this.capturedAtEpochMs,
    required this.screenId,
    required this.source,
    required this.projections,
  });

  final int capturedAtEpochMs;
  final String? screenId;
  final String source;
  final List<ScreenObservationProjection> projections;
}

enum ScreenScrollTerminalVisibility {
  presented('presented'),
  fullInteractionSafe('fullInteractionSafe');

  const ScreenScrollTerminalVisibility(this.wireValue);

  final String wireValue;
}

final class ScreenActionResult {
  const ScreenActionResult({
    required this.status,
    required this.stopReason,
    required this.attempts,
    required this.proofModel,
    required this.matchedNodes,
  });

  final String status;
  final String stopReason;
  final int attempts;
  final ScreenModel proofModel;
  final List<ScreenNode> matchedNodes;
}

final class ScreenScrollBudget {
  const ScreenScrollBudget({
    required this.requestedGestureCap,
    required this.appliedGestureCap,
    required this.performedSwipes,
  });

  final int requestedGestureCap;
  final int appliedGestureCap;
  final int performedSwipes;
}

final class ScreenScrollToResult {
  const ScreenScrollToResult({
    required this.status,
    required this.stopReason,
    required this.attempts,
    required this.proofModel,
    required this.matchedNodes,
    required this.scrollBudget,
  });

  final String status;
  final String stopReason;
  final int attempts;
  final ScreenModel proofModel;
  final List<ScreenNode> matchedNodes;
  final ScreenScrollBudget scrollBudget;
}

/// Задаёт bridge-контракт без привязки к Flutter, серверу и транспорту.
abstract interface class AppObserveFlutterScreenBridge {
  Future<void> awaitIdle(BridgeExecutionBudget budget);

  Future<ScreenModel> currentScreenModel(BridgeExecutionBudget budget);

  Future<ScreenObservationResult> querySelectors(
    ScreenObservationQuery query,
    BridgeExecutionBudget budget,
  );

  Future<ScreenActionResult> tap(
    ScreenSelector selector,
    BridgeExecutionBudget budget,
  );

  Future<ScreenActionResult> setFocusedText(
    String text,
    BridgeExecutionBudget budget,
  );

  Future<ScreenScrollToResult> scrollTo(
    ScreenSelector selector,
    ScreenScrollTerminalVisibility terminalVisibility,
    int gestureCap,
    BridgeExecutionBudget budget,
  );
}
