import '../../domain/bridge_error.dart';
import '../../protocol/bridge_protocol.dart';

/// Safety limits for walking the live Flutter [Element] tree.
///
/// These limits intentionally differ from serialized screen-model limits:
/// selector operations inspect the live tree but serialize only matched
/// projections.
abstract final class BridgeElementTraversalPolicy {
  static const selectorMaximumElements = 65536;
  static const selectorMaximumDepth = 1024;
  static const screenModelSourceMaximumElements = 100000;
  static const screenModelSourceMaximumDepth = 512;

  static void ensurePosition({
    required BridgeElementTraversalFunction function,
    required int depth,
    required int elementCount,
  }) {
    final (maximumDepth, maximumElements) = switch (function) {
      BridgeElementTraversalFunction.selector => (
          selectorMaximumDepth,
          selectorMaximumElements
        ),
      BridgeElementTraversalFunction.screenModelSource => (
          screenModelSourceMaximumDepth,
          screenModelSourceMaximumElements
        ),
    };
    if (depth > maximumDepth) {
      _fail(function, 'element tree depth');
    }
    if (elementCount > maximumElements) {
      _fail(function, 'element tree count');
    }
  }

  static Never _fail(
    BridgeElementTraversalFunction function,
    String limit,
  ) {
    throw BridgeFailure(
      category: BridgeFailureCategory.bridgeInternalError,
      message: 'Flutter bridge ${function.wireValue} traversal exceeds '
          'safety policy: $limit',
      statusCode: 500,
    );
  }
}

enum BridgeElementTraversalFunction {
  selector('selector'),
  screenModelSource('screen-model-source');

  const BridgeElementTraversalFunction(this.wireValue);

  final String wireValue;
}
