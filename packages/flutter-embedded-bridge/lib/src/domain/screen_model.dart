import 'package:meta/meta.dart';

@immutable
final class ScreenModel {
  ScreenModel({
    this.screenId,
    required this.source,
    required this.root,
    int? capturedAtEpochMs,
  }) : capturedAtEpochMs =
            capturedAtEpochMs ?? DateTime.now().millisecondsSinceEpoch;

  final String? screenId;
  final String source;
  final ScreenNode root;
  final int capturedAtEpochMs;

  List<ScreenNode> flatten() => root.flatten();
}

@immutable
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

  List<ScreenNode> flatten() => <ScreenNode>[
        this,
        for (final child in children) ...child.flatten(),
      ];
}

@immutable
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

  double get centerX => (left + right) / 2;
  double get centerY => (top + bottom) / 2;
}

@immutable
final class ScreenSelector {
  const ScreenSelector({required this.kind, required this.value});

  final ScreenSelectorKind kind;
  final String value;

  bool matches(ScreenNode node) {
    return switch (kind) {
      ScreenSelectorKind.stableId => node.stableId == value,
      ScreenSelectorKind.testTag => node.testTag == value,
      ScreenSelectorKind.accessibilityId => node.accessibilityId == value,
      ScreenSelectorKind.text => node.text == value,
      ScreenSelectorKind.contentDescription => node.contentDescription == value,
      ScreenSelectorKind.role => node.role == value,
    };
  }
}

@immutable
final class ScreenObservationQuery {
  const ScreenObservationQuery({required this.entries})
      : assert(entries.length > 0);

  final List<ScreenObservationQueryEntry> entries;
}

@immutable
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

  bool matches(ScreenNode node) {
    final actual = switch (kind) {
      ScreenObservationKind.text => node.text,
      ScreenObservationKind.contentDescription => node.contentDescription,
      ScreenObservationKind.testTag => node.testTag,
      ScreenObservationKind.resourceId => null,
      ScreenObservationKind.clickable => node.clickable?.toString(),
    };
    if (actual == null) return false;
    final expectedValue = _normalized(value);
    final actualValue = _normalized(actual);
    return switch (match) {
      ScreenObservationMatch.exact => actualValue == expectedValue,
      ScreenObservationMatch.contains => actualValue.contains(expectedValue),
    };
  }

  String _normalized(String value) {
    if (!normalizeWhitespace) return value;
    return value.trim().replaceAll(RegExp(r'\s+'), ' ');
  }
}

enum ScreenObservationKind {
  text('text'),
  contentDescription('contentDescription'),
  testTag('testTag'),
  resourceId('resourceId'),
  clickable('clickable');

  const ScreenObservationKind(this.wireValue);

  final String wireValue;

  static ScreenObservationKind fromWireValue(String value) {
    return ScreenObservationKind.values.firstWhere(
      (kind) => kind.wireValue == value,
      orElse: () => throw ArgumentError('Unsupported observation kind: $value'),
    );
  }
}

enum ScreenObservationMatch {
  exact('exact'),
  contains('contains');

  const ScreenObservationMatch(this.wireValue);

  final String wireValue;

  static ScreenObservationMatch fromWireValue(String value) {
    return ScreenObservationMatch.values.firstWhere(
      (match) => match.wireValue == value,
      orElse: () =>
          throw ArgumentError('Unsupported observation match: $value'),
    );
  }
}

@immutable
final class ScreenObservationResult {
  ScreenObservationResult({
    required this.screenId,
    required this.source,
    required this.projections,
    int? capturedAtEpochMs,
  }) : capturedAtEpochMs =
            capturedAtEpochMs ?? DateTime.now().millisecondsSinceEpoch;

  final int capturedAtEpochMs;
  final String? screenId;
  final String source;
  final List<ScreenObservationProjection> projections;
}

@immutable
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

enum ScreenSelectorKind {
  stableId('stableId'),
  testTag('testTag'),
  accessibilityId('accessibilityId'),
  text('text'),
  contentDescription('contentDescription'),
  role('role');

  const ScreenSelectorKind(this.wireValue);

  final String wireValue;

  static ScreenSelectorKind fromWireValue(String value) {
    return ScreenSelectorKind.values.firstWhere(
      (kind) => kind.wireValue == value,
      orElse: () => throw ArgumentError('Unsupported selector kind: $value'),
    );
  }
}

enum ScreenScrollTerminalVisibility {
  presented('presented'),
  fullInteractionSafe('fullInteractionSafe');

  const ScreenScrollTerminalVisibility(this.wireValue);

  final String wireValue;

  static ScreenScrollTerminalVisibility fromWireValue(String value) {
    return ScreenScrollTerminalVisibility.values.firstWhere(
      (visibility) => visibility.wireValue == value,
      orElse: () =>
          throw ArgumentError('Unsupported terminal visibility: $value'),
    );
  }
}

@immutable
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

@immutable
final class ScreenScrollBudget {
  const ScreenScrollBudget({
    required this.requestedGestureCap,
    required this.appliedGestureCap,
    required this.performedSwipes,
  })  : assert(requestedGestureCap > 0),
        assert(appliedGestureCap == requestedGestureCap),
        assert(performedSwipes >= 0),
        assert(performedSwipes <= appliedGestureCap);

  final int requestedGestureCap;
  final int appliedGestureCap;
  final int performedSwipes;
}

@immutable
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
