import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';

import '../../domain/bridge_error.dart';
import 'bridge_element_traversal_policy.dart';
import '../../domain/bridge_execution_budget.dart';
import '../bridge_payload_shape_policy.dart';
import '../../protocol/bridge_protocol.dart';
import 'flutter_active_route_index.dart';
import '../../domain/screen_model.dart';
import '../../domain/screen_model_provider.dart';

typedef FlutterScreenModelFrameWaiter = Future<void> Function(
  BridgeExecutionBudget budget,
);

/// Bounds target-specific readiness without requiring the whole app to settle.
abstract final class FlutterTargetReadinessPolicy {
  static const int maxPresentationFrames = 64;
  static const int maxBoundsStabilityFrames = 64;
  static const int maxFocusFrames = 16;
  static const double boundsTolerance = 0.01;
}

/// Устойчивое окно исключает краткий разрыв между асинхронным callback и следующим кадром Flutter.
abstract final class FlutterApplicationIdlePolicy {
  static const Duration stableWindow = Duration(milliseconds: 250);
  static const Duration pollInterval = Duration(milliseconds: 10);
}

/// Политика runtime ограничивает материализацию целей в лениво построенных Flutter viewport.
abstract final class FlutterSemanticTraversalPolicy {
  static const double viewportStepFraction = 0.8;
  static const double minimumOffsetDelta = 0.5;
  static const Duration materializationPollInterval = Duration(
    milliseconds: 50,
  );
  static const int maxMaterializationPolls = 40;
}

final class FlutterScreenModelProvider
    implements ScenarioRunnerFlutterScreenModelProvider {
  const FlutterScreenModelProvider({
    @visibleForTesting this.queryMetrics,
    @visibleForTesting this.frameWaiter,
  });

  @visibleForTesting
  final FlutterScreenModelQueryMetrics? queryMetrics;

  @visibleForTesting
  final FlutterScreenModelFrameWaiter? frameWaiter;

  @override
  Future<void> awaitIdle(BridgeExecutionBudget budget) async {
    final binding = WidgetsBinding.instance;
    var stableIdle = Duration.zero;
    while (true) {
      budget.ensureActive('flutter.await-idle');
      if (!binding.hasScheduledFrame &&
          binding.schedulerPhase == SchedulerPhase.idle) {
        if (stableIdle >= FlutterApplicationIdlePolicy.stableWindow) {
          return;
        }
      } else {
        stableIdle = Duration.zero;
      }
      final remaining = budget.remaining('flutter.await-idle.delay');
      final delay = remaining < FlutterApplicationIdlePolicy.pollInterval
          ? remaining
          : FlutterApplicationIdlePolicy.pollInterval;
      await Future<void>.delayed(delay);
      if (!binding.hasScheduledFrame &&
          binding.schedulerPhase == SchedulerPhase.idle) {
        stableIdle += delay;
      }
    }
  }

  @override
  Future<ScreenModel> currentScreenModel(BridgeExecutionBudget budget) async {
    budget.ensureActive('flutter.screen-model.root');
    final root = WidgetsBinding.instance.rootElement;
    if (root == null) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.screenModelAbsent,
        message: 'Flutter root element is absent',
      );
    }
    return ScreenModel(
      source: 'flutter',
      root: _distilledRootFromElement(root, budget),
    );
  }

  @override
  Future<ScreenObservationResult> querySelectors(
    ScreenObservationQuery query,
    BridgeExecutionBudget budget,
  ) async {
    budget.ensureActive('flutter.selector-query.validate');
    final unsupported = query.entries.where(
      (entry) => entry.kind == ScreenObservationKind.resourceId,
    );
    if (unsupported.isNotEmpty) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.selectorUnsupported,
        message: 'Flutter provider cannot reliably match resourceId',
      );
    }
    final root = WidgetsBinding.instance.rootElement;
    if (root == null) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.screenModelAbsent,
        message: 'Flutter root element is absent',
      );
    }
    final matches = <String, List<({Element element, int traversalOrdinal})>>{
      for (final entry in query.entries)
        entry.id: <({Element element, int traversalOrdinal})>[],
    };
    final activeRoutes = FlutterActiveRouteIndex();
    final traversalOrdinals = <Element, int>{};
    var traversalOrdinal = 0;
    _visit(root, budget, (element) {
      traversalOrdinal += 1;
      traversalOrdinals[element] = traversalOrdinal;
      activeRoutes.observe(
        element,
        traversalOrdinal,
        isPresented: _isPresented,
      );
      queryMetrics?.visits += 1;
      final matchView = _matchViewFromElement(element);
      queryMetrics?.matchViews += 1;
      for (final entry in query.entries) {
        if (entry.matches(matchView)) {
          matches[entry.id]!.add((
            element: element,
            traversalOrdinal: traversalOrdinal,
          ));
        }
      }
    });
    final summaries = <Element, ScreenNode>{};
    ScreenNode summary(Element element) => summaries.putIfAbsent(element, () {
          queryMetrics?.summaryBuilds += 1;
          return _projectionSummaryFromElement(element, budget);
        });
    return ScreenObservationResult(
      screenId: null,
      source: 'flutter-selector-query',
      projections: query.entries.map(
        (entry) {
          final eligibleMatches = matches[entry.id]!
              .where(
                (match) =>
                    activeRoutes.includes(
                      match.element,
                      match.traversalOrdinal,
                    ) &&
                    _isWithinPresentedScope(
                      match.element,
                      entry.within,
                      activeRoutes,
                      traversalOrdinals,
                    ),
              )
              .toList(growable: false);
          return ScreenObservationProjection(
            queryId: entry.id,
            matchedCount: eligibleMatches.length,
            nodes: eligibleMatches
                .map((match) => summary(match.element))
                .toList(growable: false),
          );
        },
      ).toList(growable: false),
    );
  }

  bool _isWithinPresentedScope(
    Element element,
    ScreenSelector? within,
    FlutterActiveRouteIndex activeRoutes,
    Map<Element, int> traversalOrdinals,
  ) {
    if (within == null) return true;
    var matched = false;
    element.visitAncestorElements((ancestor) {
      final ordinal = traversalOrdinals[ancestor];
      if (ordinal != null &&
          activeRoutes.includes(ancestor, ordinal) &&
          within.matches(_matchViewFromElement(ancestor))) {
        matched = true;
        return false;
      }
      return true;
    });
    return matched;
  }

  @override
  Future<ScreenActionResult> tap(
    ScreenSelector selector,
    BridgeExecutionBudget budget,
  ) async {
    var element = _singleElement(selector, budget, currentRouteOnly: true);
    if (!_isPresented(element)) {
      element = await _awaitPresentedTarget(
        selector,
        element,
        budget,
        currentRouteOnly: true,
      );
    }
    if (!_isPresented(element)) {
      return _failedAction(
        element,
        budget,
        stopReason: 'TARGET_NOT_PRESENTED',
      );
    }
    final stabilization = await _awaitStableTapTarget(
      selector,
      element,
      budget,
      currentRouteOnly: true,
    );
    element = stabilization.element;
    if (!_isPresented(element)) {
      return _failedAction(
        element,
        budget,
        stopReason: 'TARGET_NOT_PRESENTED',
      );
    }
    if (!stabilization.stable) {
      return _failedAction(
        element,
        budget,
        stopReason: 'TARGET_NOT_STABLE',
      );
    }
    final node = _projectionSummaryFromElement(element, budget);
    final proofModel = ScreenModel(source: 'flutter-action-proof', root: node);
    Future<ScreenActionResult> completeTap() async {
      await Future<void>.microtask(() {});
      if (WidgetsBinding.instance.hasScheduledFrame) {
        await _waitForNextFrame(budget);
      }
      return ScreenActionResult(
        status: 'success',
        stopReason: 'FOUND',
        attempts: 1,
        proofModel: proofModel,
        matchedNodes: <ScreenNode>[node],
      );
    }

    final interactionTarget = _interactionTarget(element, node, budget);
    if (interactionTarget == null) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.targetAbsent,
        message: 'Matched Flutter element is not reachable through hit testing',
      );
    }
    final pointer = DateTime.now().microsecondsSinceEpoch;
    final position = interactionTarget.position;
    final viewId = interactionTarget.viewId;
    budget.ensureActive('flutter.tap.pointer-events');
    GestureBinding.instance.handlePointerEvent(
      PointerAddedEvent(pointer: pointer, position: position, viewId: viewId),
    );
    GestureBinding.instance.handlePointerEvent(
      PointerDownEvent(pointer: pointer, position: position, viewId: viewId),
    );
    GestureBinding.instance.handlePointerEvent(
      PointerUpEvent(pointer: pointer, position: position, viewId: viewId),
    );
    GestureBinding.instance.handlePointerEvent(
      PointerRemovedEvent(pointer: pointer, position: position, viewId: viewId),
    );
    await _awaitTargetFocus(element, budget);
    // Pointer delivery only queues Flutter's gesture recognizers. Returning
    // before that queue is drained lets a following input action race the
    // focus change (especially when the keyboard is already open for another
    // field). Text fields have a stronger readiness contract: wait until the
    // target EditableText owns focus. Non-editable controls keep the cheap
    // microtask boundary below unless their callback scheduled a frame. A
    // button callback may close a sheet or commit controller state in that
    // frame; returning before it runs lets the next authoring step observe the
    // old tree/state and race the mutation.
    return completeTap();
  }

  bool _hitTestContainsTarget(
    Element target,
    Offset position,
    int viewId,
    BridgeExecutionBudget budget,
  ) {
    final targetRenderObjects = <RenderObject>{};
    _visit(target, budget, (element) {
      final renderObject = element.renderObject;
      if (renderObject is RenderObject) targetRenderObjects.add(renderObject);
    });
    final result = HitTestResult();
    GestureBinding.instance.hitTestInView(result, position, viewId);
    return result.path.any(
      (entry) =>
          entry.target is RenderObject &&
          targetRenderObjects.contains(entry.target),
    );
  }

  ({Offset position, int viewId})? _interactionTarget(
    Element element,
    ScreenNode node,
    BridgeExecutionBudget budget,
  ) {
    final bounds = node.bounds;
    final renderObject = element.renderObject;
    if (bounds == null || renderObject is! RenderObject) return null;
    final viewId = _renderViewOf(renderObject)?.flutterView.viewId ?? 0;
    for (final position in _interactionCandidatePositions(bounds)) {
      if (_hitTestContainsTarget(element, position, viewId, budget)) {
        return (position: position, viewId: viewId);
      }
    }
    return null;
  }

  Iterable<Offset> _interactionCandidatePositions(ScreenBounds bounds) sync* {
    final width = bounds.right - bounds.left;
    final height = bounds.bottom - bounds.top;
    yield Offset(bounds.centerX, bounds.centerY);
    yield Offset(bounds.centerX, bounds.top + height * 0.25);
    yield Offset(bounds.centerX, bounds.top + height * 0.75);
    yield Offset(bounds.left + width * 0.25, bounds.centerY);
    yield Offset(bounds.left + width * 0.75, bounds.centerY);
  }

  Future<void> _awaitTargetFocus(
    Element element,
    BridgeExecutionBudget budget,
  ) async {
    final focusNode = _editableFocusNode(element, budget);
    if (focusNode == null || focusNode.hasFocus) return;
    // Give the synthetic pointer one frame to run the regular Flutter gesture
    // path. A test tag can belong to a wrapper whose semantic bounds are wider
    // than the descendant EditableText; in that case the pointer may legally
    // miss the actual input even though the author selected the exact field.
    // The bridge owns semantic interaction, so complete that same intent by
    // requesting focus on the matched descendant instead of reporting a tap
    // that cannot accept the following text action.
    await _waitForNextFrame(budget);
    if (!focusNode.hasFocus) focusNode.requestFocus();
    for (var frame = 0;
        frame < FlutterTargetReadinessPolicy.maxFocusFrames;
        frame += 1) {
      await _waitForNextFrame(budget);
      if (focusNode.hasFocus) return;
    }
    throw const BridgeFailure(
      category: BridgeFailureCategory.actionUnavailable,
      message: 'Matched editable Flutter element did not acquire focus',
    );
  }

  @override
  Future<ScreenActionResult> setFocusedText(
    String text,
    BridgeExecutionBudget budget,
  ) async {
    budget.ensureActive('flutter.set-focused-text.admission');
    final root = WidgetsBinding.instance.rootElement;
    if (root == null) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.screenModelAbsent,
        message: 'Flutter root element is absent',
      );
    }
    final matches = <({Element element, EditableTextState state})>[];
    _visit(root, budget, (element) {
      final widget = element.widget;
      if (widget is! EditableText || !widget.focusNode.hasFocus) return;
      final state = (element is StatefulElement) ? element.state : null;
      if (state is EditableTextState) {
        matches.add((element: element, state: state));
      }
    });
    if (matches.isEmpty) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.actionUnavailable,
        message: 'No focused Flutter EditableText is available',
      );
    }
    if (matches.length > 1) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.multipleMatches,
        message: 'More than one focused Flutter EditableText is available',
      );
    }
    final match = matches.single;
    final value = TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
    match.state.userUpdateTextEditingValue(
      value,
      SelectionChangedCause.keyboard,
    );
    // `userUpdateTextEditingValue` invokes the field callback synchronously,
    // but controller/provider state is committed by the following Flutter
    // frame. Returning at the microtask boundary lets the next authoring step
    // race that commit (the editor can therefore save with hasChanges=false).
    await _waitForNextFrame(budget);
    final appliedText = match.state.currentTextEditingValue.text;
    if (appliedText != text) {
      throw BridgeFailure(
        category: BridgeFailureCategory.actionUnavailable,
        message: 'Focused Flutter EditableText did not apply requested text',
        parameters: <String, String>{
          'requestedLength': '${text.length}',
          'appliedLength': '${appliedText.length}',
        },
      );
    }
    budget.ensureActive('flutter.set-focused-text.response');
    final node = _projectionSummaryFromElement(match.element, budget);
    return ScreenActionResult(
      status: 'success',
      stopReason: 'FOUND',
      attempts: 1,
      proofModel: ScreenModel(source: 'flutter-action-proof', root: node),
      matchedNodes: <ScreenNode>[node],
    );
  }

  FocusNode? _editableFocusNode(
    Element root,
    BridgeExecutionBudget budget,
  ) {
    FocusNode? focusNode;
    _walk(root, budget, (element) {
      final widget = element.widget;
      if (widget is EditableText) {
        focusNode = widget.focusNode;
        return false;
      }
      return true;
    });
    return focusNode;
  }

  @override
  Future<ScreenScrollToResult> scrollTo(
    ScreenSelector selector,
    ScreenScrollTerminalVisibility terminalVisibility,
    int gestureCap,
    BridgeExecutionBudget budget,
  ) async {
    if (gestureCap < 1 || gestureCap > 32) {
      throw ArgumentError('gestureCap must be an integer in range 1..32');
    }
    if (terminalVisibility ==
        ScreenScrollTerminalVisibility.fullInteractionSafe) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.actionUnavailable,
        message:
            'Flutter screen model does not publish canonical interaction-safe geometry',
      );
    }
    final materialization = await _awaitMaterializedTarget(
      selector,
      gestureCap,
      budget,
    );
    var element = materialization.element;
    final performedSwipes = materialization.performedSwipes;
    if (element == null) {
      final outcome = switch ((
        materialization.candidateCount,
        performedSwipes >= gestureCap,
      )) {
        (0, _) => 'no-scrollable',
        (_, true) => 'gesture-cap-exhausted',
        _ => 'materialization-polls-exhausted',
      };
      throw BridgeFailure(
        category: BridgeFailureCategory.targetAbsent,
        message: 'No Flutter element matched '
            '${selector.kind.wireValue}=${selector.value} after '
            '$performedSwipes bounded scroll mutations across '
            '${materialization.candidateCount} current-route scrollables',
        parameters: <String, String>{
          'materializationOutcome': outcome,
          'requestedGestureCap': gestureCap.toString(),
          'performedSwipes': performedSwipes.toString(),
          'candidateCount': materialization.candidateCount.toString(),
          'materializationPolls': materialization.polls.toString(),
        },
      );
    }
    if (!_isPresented(element)) {
      budget.ensureActive('flutter.scroll.reveal');
      await Scrollable.ensureVisible(
        element,
        alignment: 0,
        duration: Duration.zero,
      );
      budget.ensureActive('flutter.scroll.reveal-confirmation');
      // `ensureVisible` mutates one or more ScrollPositions.  The future may
      // complete before the sliver tree has finished the following frame.  A
      // synchronous layout flush leaves RenderSliverMultiBoxAdaptor children
      // between layout and hit-test readiness, so an immediately following
      // semantic tap can fail inside Flutter.  The scroll action owns this
      // readiness boundary: finish a real frame before publishing success.
      await _waitForNextFrame(budget);
      element = _singleElement(selector, budget, currentRouteOnly: true);
    }
    element = await _awaitPresentedTarget(
      selector,
      element,
      budget,
      currentRouteOnly: true,
    );
    var matchedNode = _projectionSummaryFromElement(element, budget);
    if (_isPresented(element) &&
        _interactionTarget(element, matchedNode, budget) == null) {
      // Частично видимая цель может пройти presentation-проверку, хотя её
      // центр остаётся за clip-границей списка. Семантический scroll владеет
      // доведением цели до доступной области до следующего действия.
      await Scrollable.ensureVisible(
        element,
        alignment: 0.5,
        duration: Duration.zero,
      );
      await _waitForNextFrame(budget);
      element = _singleElement(selector, budget, currentRouteOnly: true);
      element = await _awaitPresentedTarget(
        selector,
        element,
        budget,
        currentRouteOnly: true,
      );
      matchedNode = _projectionSummaryFromElement(element, budget);
    }
    final proofModel = ScreenModel(
      source: 'flutter-action-proof',
      root: matchedNode,
    );
    if (!_isPresented(element)) {
      return ScreenScrollToResult(
        status: 'failed',
        stopReason: 'TARGET_CORRECTION_BLOCKED',
        attempts: 1,
        proofModel: proofModel,
        matchedNodes: <ScreenNode>[matchedNode],
        scrollBudget: ScreenScrollBudget(
          requestedGestureCap: gestureCap,
          appliedGestureCap: gestureCap,
          performedSwipes: performedSwipes,
        ),
      );
    }
    return ScreenScrollToResult(
      status: 'success',
      stopReason: 'FOUND',
      attempts: 1,
      proofModel: proofModel,
      matchedNodes: <ScreenNode>[matchedNode],
      scrollBudget: ScreenScrollBudget(
        requestedGestureCap: gestureCap,
        appliedGestureCap: gestureCap,
        performedSwipes: performedSwipes,
      ),
    );
  }

  Future<
      ({
        int candidateCount,
        Element? element,
        int performedSwipes,
        int polls,
      })> _awaitMaterializedTarget(
    ScreenSelector selector,
    int gestureCap,
    BridgeExecutionBudget budget,
  ) async {
    var performedSwipes = 0;
    var observedCandidateCount = 0;
    final traversal = _ScrollableTraversalProgress();
    for (var poll = 0;
        poll <= FlutterSemanticTraversalPolicy.maxMaterializationPolls;
        poll += 1) {
      // Цель и прокручиваемые области принадлежат одному снимку текущего
      // маршрута. Так одна итерация не расходует бюджет на повторные обходы.
      final snapshot = _virtualizedTargetSnapshot(
        selector,
        budget,
      );
      final element = snapshot.element;
      if (snapshot.candidates.length > observedCandidateCount) {
        observedCandidateCount = snapshot.candidates.length;
      }
      if (element != null) {
        return (
          element: element,
          performedSwipes: performedSwipes,
          candidateCount: observedCandidateCount,
          polls: poll + 1,
        );
      }
      if (performedSwipes < gestureCap) {
        final mutation = traversal.nextMutation(
          snapshot.candidates,
          gestureCap,
        );
        if (mutation != null) {
          final applied = await _applyVirtualizedScrollMutation(
            mutation,
            budget,
          );
          performedSwipes += applied;
          if (applied > 0) {
            budget.acceptProgress(
              performedSwipes,
              'flutter.scroll.virtualized-mutation-progress',
            );
            continue;
          }
        }
      }
      if (poll == FlutterSemanticTraversalPolicy.maxMaterializationPolls) break;
      await _waitForMaterializationPoll(budget);
    }
    return (
      element: null,
      performedSwipes: performedSwipes,
      candidateCount: observedCandidateCount,
      polls: FlutterSemanticTraversalPolicy.maxMaterializationPolls + 1,
    );
  }

  Future<int> _applyVirtualizedScrollMutation(
    ({_ScrollableTraversalCandidate candidate, double offset}) mutation,
    BridgeExecutionBudget budget,
  ) async {
    budget.ensureActive('flutter.scroll.virtualized-mutation');
    final candidate = mutation.candidate;
    if (!candidate.state.mounted) return 0;
    final position = candidate.state.position;
    if (!position.hasPixels || !position.hasContentDimensions) return 0;
    position.jumpTo(mutation.offset);
    await _waitForNextFrame(budget);
    RendererBinding.instance.rootPipelineOwner.flushLayout();
    return 1;
  }

  Future<void> _waitForMaterializationPoll(
    BridgeExecutionBudget budget,
  ) async {
    if (frameWaiter == null) {
      final remaining = budget.remaining(
        'flutter.scroll.materialization-poll-delay',
      );
      final interval =
          FlutterSemanticTraversalPolicy.materializationPollInterval;
      if (remaining <= interval) return;
      await Future<void>.delayed(interval);
    }
    await _waitForNextFrame(budget);
  }

  ({
    Element? element,
    List<_ScrollableTraversalCandidate> candidates,
  }) _virtualizedTargetSnapshot(
    ScreenSelector selector,
    BridgeExecutionBudget budget,
  ) {
    final root = _selectorTraversalRoot(selector, budget);
    final matches = <({Element element, int traversalOrdinal})>[];
    final candidates = <_ScrollableTraversalCandidate>[];
    final activeRoutes = FlutterActiveRouteIndex();
    _walkEntries(
      root,
      budget,
      'flutter.scroll.virtualized-snapshot',
      (current, traversalOrdinal) {
        final element = current.element;
        activeRoutes.observe(
          element,
          traversalOrdinal,
          isPresented: _isPresented,
        );
        if (selector.matches(_matchViewFromElement(element))) {
          matches.add((
            element: element,
            traversalOrdinal: traversalOrdinal,
          ));
        }
        if (element is StatefulElement && element.state is ScrollableState) {
          final state = element.state as ScrollableState;
          final position = state.position;
          final bounds = _boundsOf(element);
          if (state.mounted &&
              position.hasPixels &&
              position.hasContentDimensions &&
              position.maxScrollExtent > position.minScrollExtent &&
              bounds != null &&
              _isPresented(element)) {
            candidates.add(
              _ScrollableTraversalCandidate(
                state: state,
                element: element,
                identity: current.path,
                traversalOrdinal: traversalOrdinal,
                depth: current.depth,
                viewportArea:
                    (bounds.right - bounds.left) * (bounds.bottom - bounds.top),
                origin: position.pixels,
                minimum: position.minScrollExtent,
                maximum: position.maxScrollExtent,
                viewportDimension: position.viewportDimension,
              ),
            );
          }
        }
        return true;
      },
      rootPath: 'root',
    );
    final currentRouteMatches = matches
        .where(
          (match) => _isOnActiveRoute(
            activeRoutes,
            match.element,
            match.traversalOrdinal,
          ),
        )
        .toList(growable: false);
    if (currentRouteMatches.length > 1) {
      throw BridgeFailure(
        category: BridgeFailureCategory.multipleMatches,
        message:
            'Multiple Flutter elements matched ${selector.kind.wireValue}=${selector.value}',
      );
    }
    final currentRouteCandidates = candidates
        .where(
          (candidate) => activeRoutes.includes(
              candidate.element, candidate.traversalOrdinal),
        )
        .toList(growable: false);
    currentRouteCandidates.sort((left, right) {
      final depthOrder = right.depth.compareTo(left.depth);
      if (depthOrder != 0) return depthOrder;
      return left.viewportArea.compareTo(right.viewportArea);
    });
    return (
      element: currentRouteMatches.isEmpty
          ? null
          : currentRouteMatches.single.element,
      candidates: currentRouteCandidates,
    );
  }

  Future<Element> _awaitPresentedTarget(
    ScreenSelector selector,
    Element initialElement,
    BridgeExecutionBudget budget, {
    bool currentRouteOnly = false,
  }) async {
    var element = initialElement;
    var presentationFrames = 0;
    while (!_isPresented(element) &&
        presentationFrames <
            FlutterTargetReadinessPolicy.maxPresentationFrames) {
      await _waitForNextFrame(budget);
      presentationFrames += 1;
      element = _singleElement(
        selector,
        budget,
        currentRouteOnly: currentRouteOnly,
      );
    }
    return element;
  }

  Future<({Element element, bool stable})> _awaitStableTapTarget(
      ScreenSelector selector,
      Element initialElement,
      BridgeExecutionBudget budget,
      {bool currentRouteOnly = false}) async {
    final binding = WidgetsBinding.instance;
    if (!binding.hasScheduledFrame &&
        binding.schedulerPhase == SchedulerPhase.idle) {
      return (element: initialElement, stable: true);
    }
    var element = initialElement;
    var previousBounds = _boundsOf(element);
    for (var frame = 0;
        frame < FlutterTargetReadinessPolicy.maxBoundsStabilityFrames;
        frame += 1) {
      await _waitForNextFrame(budget);
      element = _singleElement(
        selector,
        budget,
        currentRouteOnly: currentRouteOnly,
      );
      if (!_isPresented(element)) {
        element = await _awaitPresentedTarget(
          selector,
          element,
          budget,
          currentRouteOnly: currentRouteOnly,
        );
        if (!_isPresented(element)) {
          return (element: element, stable: false);
        }
        previousBounds = _boundsOf(element);
        continue;
      }
      final currentBounds = _boundsOf(element);
      if (_sameBounds(previousBounds, currentBounds)) {
        return (element: element, stable: true);
      }
      previousBounds = currentBounds;
    }
    return (element: element, stable: false);
  }

  Future<void> _waitForNextFrame(BridgeExecutionBudget budget) async {
    final waitForFrame = frameWaiter;
    if (waitForFrame == null) {
      final binding = WidgetsBinding.instance;
      if (!binding.hasScheduledFrame) binding.scheduleFrame();
      final remaining = budget.remaining('flutter.target-readiness.next-frame');
      await binding.endOfFrame.timeout(
        remaining,
        onTimeout: () =>
            throw budget.timeoutFailure('flutter.target-readiness.next-frame'),
      );
    } else {
      await waitForFrame(budget);
    }
    budget.ensureActive('flutter.target-readiness.frame-completion');
  }

  ScreenActionResult _failedAction(
    Element element,
    BridgeExecutionBudget budget, {
    required String stopReason,
  }) {
    final node = _projectionSummaryFromElement(element, budget);
    return ScreenActionResult(
      status: 'failed',
      stopReason: stopReason,
      attempts: 1,
      proofModel: ScreenModel(source: 'flutter-action-proof', root: node),
      matchedNodes: <ScreenNode>[node],
    );
  }

  bool _sameBounds(ScreenBounds? left, ScreenBounds? right) {
    if (left == null || right == null) return left == right;
    final tolerance = FlutterTargetReadinessPolicy.boundsTolerance;
    return (left.left - right.left).abs() <= tolerance &&
        (left.top - right.top).abs() <= tolerance &&
        (left.right - right.right).abs() <= tolerance &&
        (left.bottom - right.bottom).abs() <= tolerance;
  }

  Element _singleElement(
    ScreenSelector selector,
    BridgeExecutionBudget budget, {
    bool currentRouteOnly = false,
  }) {
    final match = _singleElementOrNull(
      selector,
      budget,
      currentRouteOnly: currentRouteOnly,
    );
    if (match != null) return match;
    throw BridgeFailure(
      category: BridgeFailureCategory.targetAbsent,
      message:
          'No Flutter element matched ${selector.kind.wireValue}=${selector.value}',
    );
  }

  Element? _singleElementOrNull(
    ScreenSelector selector,
    BridgeExecutionBudget budget, {
    bool currentRouteOnly = false,
  }) {
    final root = _selectorTraversalRoot(selector, budget);
    final matches = <({Element element, int traversalOrdinal})>[];
    var traversalOrdinal = 0;
    final activeRoutes = FlutterActiveRouteIndex();
    _visit(root, budget, (element) {
      traversalOrdinal += 1;
      if (currentRouteOnly) {
        activeRoutes.observe(
          element,
          traversalOrdinal,
          isPresented: _isPresented,
        );
      }
      if (!selector.matches(_matchViewFromElement(element))) return;
      matches.add((element: element, traversalOrdinal: traversalOrdinal));
    });
    final eligibleMatches = currentRouteOnly
        ? matches
            .where(
              (match) => _isOnActiveRoute(
                activeRoutes,
                match.element,
                match.traversalOrdinal,
              ),
            )
            .toList(growable: false)
        : matches;
    if (eligibleMatches.isEmpty) return null;
    if (eligibleMatches.length > 1) {
      throw BridgeFailure(
        category: BridgeFailureCategory.multipleMatches,
        message:
            'Multiple Flutter elements matched ${selector.kind.wireValue}=${selector.value}',
      );
    }
    return eligibleMatches.single.element;
  }

  bool _isOnActiveRoute(
    FlutterActiveRouteIndex activeRoutes,
    Element element,
    int traversalOrdinal,
  ) => activeRoutes.includes(element, traversalOrdinal);

  Element _selectorTraversalRoot(
    ScreenSelector selector,
    BridgeExecutionBudget budget,
  ) {
    budget.ensureActive('flutter.selector.validate');
    if (selector.kind == ScreenSelectorKind.accessibilityId ||
        selector.kind == ScreenSelectorKind.role) {
      throw BridgeFailure(
        category: BridgeFailureCategory.selectorUnsupported,
        message:
            'Flutter provider cannot reliably match ${selector.kind.wireValue}',
      );
    }
    final root = WidgetsBinding.instance.rootElement;
    if (root == null) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.screenModelAbsent,
        message: 'Flutter root element is absent',
      );
    }
    return root;
  }

  RenderView? _renderViewOf(RenderObject target) {
    RenderObject? current = target;
    while (current != null) {
      if (current is RenderView) return current;
      current = current.parent;
    }
    return null;
  }

  ScreenNode _distilledRootFromElement(
    Element element,
    BridgeExecutionBudget budget,
  ) {
    final outputCounter = _ScreenModelBuildCounter()..enter();
    final visits = <_ScreenModelDistillationVisit>[];
    final childOrdinalsByParent = <int, List<int>>{};
    _walkEntries(
      element,
      budget,
      'flutter.screen-model.node',
      (current, traversalOrdinal) {
        queryMetrics?.fullNodeBuilds += 1;
        visits.add(_ScreenModelDistillationVisit(
          element: current.element,
          traversalOrdinal: traversalOrdinal,
        ));
        final parentOrdinal = current.parentTraversalOrdinal;
        if (parentOrdinal != null) {
          childOrdinalsByParent
              .putIfAbsent(parentOrdinal, () => <int>[])
              .add(traversalOrdinal);
        }
        return true;
      },
      function: BridgeElementTraversalFunction.screenModelSource,
    );
    final outputs = <int, List<ScreenNode>>{};
    for (final visit in visits.reversed) {
      final children = <ScreenNode>[
        for (final childOrdinal
            in childOrdinalsByParent[visit.traversalOrdinal] ?? const <int>[])
          ...outputs[childOrdinal] ?? const <ScreenNode>[],
      ];
      final widget = visit.element.widget;
      if (!_hasScreenModelSignal(widget)) {
        outputs[visit.traversalOrdinal] = children;
        continue;
      }
      outputCounter.enter();
      final bounds = _boundsOf(visit.element);
      final key = widget.key;
      outputs[visit.traversalOrdinal] = <ScreenNode>[
        ScreenNode(
          stableId: identityHashCode(visit.element).toString(),
          testTag: key is ValueKey ? key.value.toString() : null,
          text: _textValue(widget),
          contentDescription: _contentDescriptionValue(widget),
          role: widget.runtimeType.toString(),
          bounds: bounds,
          visible: _isPresented(visit.element),
          scrollable: widget is Scrollable,
          clickable: _isClickableWidget(widget),
          enabled: true,
          source: 'flutter',
          children: children,
        ),
      ];
    }
    return ScreenNode(
      role: 'semantic-root',
      source: 'flutter',
      children: outputs[1] ?? const <ScreenNode>[],
    );
  }

  bool _hasScreenModelSignal(Widget widget) {
    final contentDescription = _contentDescriptionValue(widget);
    return widget.key is ValueKey ||
        _textValue(widget) != null ||
        (contentDescription?.isNotEmpty ?? false) ||
        widget is Scrollable ||
        widget is EditableText ||
        _isClickableWidget(widget);
  }

  bool _isClickableWidget(Widget widget) {
    return widget is ButtonStyleButton ||
        widget is GestureDetector ||
        widget is InkWell;
  }

  ScreenNode _matchViewFromElement(Element element) {
    final widget = element.widget;
    final key = widget.key;
    return ScreenNode(
      stableId: identityHashCode(element).toString(),
      testTag: key is ValueKey ? key.value.toString() : null,
      text: _textValue(widget),
      contentDescription: _contentDescriptionValue(widget),
      clickable: _isClickableWidget(widget),
    );
  }

  ScreenNode _projectionSummaryFromElement(
    Element element,
    BridgeExecutionBudget budget,
  ) {
    budget.ensureActive('flutter.selector-query.summary');
    final matchView = _matchViewFromElement(element);
    final widget = element.widget;
    return ScreenNode(
      stableId: matchView.stableId,
      testTag: matchView.testTag,
      text: matchView.text,
      contentDescription: matchView.contentDescription,
      role: widget.runtimeType.toString(),
      state: <String, String>{
        'widget': widget.runtimeType.toString(),
        'offscreen': (!_isPresented(element)).toString(),
      },
      bounds: _boundsOf(element),
      visible: _isPresented(element),
      scrollable: widget is Scrollable,
      clickable: matchView.clickable,
      enabled: true,
      source: 'flutter',
    );
  }

  String? _contentDescriptionValue(Widget widget) {
    if (widget is Semantics) return widget.properties.label;
    if (widget is Tooltip) return widget.message;
    return null;
  }

  String? _textValue(Widget widget) {
    if (widget is Text) return widget.data;
    if (widget is EditableText) return widget.controller.text;
    return null;
  }

  ScreenBounds? _boundsOf(Element element) {
    final renderObject = element.renderObject;
    if (renderObject is! RenderBox) {
      return null;
    }
    final globalRect = _globalRectOf(renderObject);
    if (globalRect == null) {
      return null;
    }
    return ScreenBounds(
      left: globalRect.left,
      top: globalRect.top,
      right: globalRect.right,
      bottom: globalRect.bottom,
    );
  }

  bool _isPresented(Element element) {
    if (hasInactivePresentationAncestor(element)) return false;
    final target = element.renderObject;
    if (target is! RenderBox) {
      return false;
    }
    final targetBounds = _globalRectOf(target);
    if (targetBounds == null || targetBounds.isEmpty) {
      return false;
    }

    final renderView = _renderViewOf(target);
    final view = renderView?.flutterView;
    if (view == null || view.devicePixelRatio <= 0) {
      return false;
    }
    final physicalInsets = view.viewInsets;
    final viewport = Rect.fromLTRB(
      physicalInsets.left / view.devicePixelRatio,
      physicalInsets.top / view.devicePixelRatio,
      (view.physicalSize.width - physicalInsets.right) / view.devicePixelRatio,
      (view.physicalSize.height - physicalInsets.bottom) /
          view.devicePixelRatio,
    );
    Rect effectiveViewport = viewport;
    RenderObject? ancestor = target.parent;
    while (ancestor != null) {
      if (ancestor is RenderAbstractViewport && ancestor is RenderBox) {
        final viewportBox = ancestor as RenderBox;
        final viewportBounds = _globalRectOf(viewportBox);
        if (viewportBounds != null) {
          effectiveViewport = effectiveViewport.intersect(viewportBounds);
          if (effectiveViewport.isEmpty) {
            return false;
          }
        }
      }
      ancestor = ancestor.parent;
    }
    final intersection = targetBounds.intersect(effectiveViewport);
    return !intersection.isEmpty &&
        intersection.width > 0 &&
        intersection.height > 0;
  }

  Rect? _globalRectOf(RenderBox box) {
    if (!box.attached || !box.hasSize) {
      return null;
    }
    final rect = MatrixUtils.transformRect(
      box.getTransformTo(null),
      Offset.zero & box.size,
    );
    return rect.isFinite ? rect : null;
  }

  void _visit(
    Element element,
    BridgeExecutionBudget budget,
    void Function(Element element) visitor,
  ) {
    _walk(element, budget, (current) {
      visitor(current);
      return true;
    });
  }

  void _walk(
    Element element,
    BridgeExecutionBudget budget,
    bool Function(Element element) visitor,
  ) {
    _walkEntries(
      element,
      budget,
      'flutter.selector.visit',
      (current, _) => visitor(current.element),
    );
  }

  void _walkEntries(
    Element element,
    BridgeExecutionBudget budget,
    String phase,
    bool Function(_ElementAtDepth current, int traversalOrdinal) visitor, {
    String rootPath = '',
    BridgeElementTraversalFunction function =
        BridgeElementTraversalFunction.selector,
  }) {
    final pending = <_ElementAtDepth>[
      _ElementAtDepth(element, 1, rootPath),
    ];
    var elementCount = 0;
    while (pending.isNotEmpty) {
      final current = pending.removeLast();
      elementCount += 1;
      BridgeElementTraversalPolicy.ensurePosition(
        function: function,
        depth: current.depth,
        elementCount: elementCount,
      );
      budget.ensureActive(phase);
      if (!visitor(current, elementCount)) return;
      final children = <Element>[];
      current.element.visitChildren(children.add);
      for (var index = children.length - 1; index >= 0; index -= 1) {
        final path = current.path.isEmpty ? '' : '${current.path}/$index';
        pending.add(_ElementAtDepth(
          children[index],
          current.depth + 1,
          path,
          elementCount,
        ));
      }
    }
  }
}

@visibleForTesting
final class FlutterScreenModelQueryMetrics {
  int visits = 0;
  int matchViews = 0;
  int summaryBuilds = 0;
  int fullNodeBuilds = 0;
}

final class _ScreenModelBuildCounter {
  var _nodes = 0;

  void enter() {
    _nodes += 1;
    BridgeScreenModelShapePolicy.ensureBuildNodeCount(_nodes);
  }
}

final class _ElementAtDepth {
  const _ElementAtDepth(
    this.element,
    this.depth, [
    this.path = '',
    this.parentTraversalOrdinal,
  ]);

  final Element element;
  final int depth;
  final String path;
  final int? parentTraversalOrdinal;
}

final class _ScreenModelDistillationVisit {
  const _ScreenModelDistillationVisit({
    required this.element,
    required this.traversalOrdinal,
  });

  final Element element;
  final int traversalOrdinal;
}

final class _ScrollableTraversalCandidate {
  const _ScrollableTraversalCandidate({
    required this.state,
    required this.element,
    required this.identity,
    required this.traversalOrdinal,
    required this.depth,
    required this.viewportArea,
    required this.origin,
    required this.minimum,
    required this.maximum,
    required this.viewportDimension,
  });

  final ScrollableState state;
  final Element element;
  final String identity;
  final int traversalOrdinal;
  final int depth;
  final double viewportArea;
  final double origin;
  final double minimum;
  final double maximum;
  final double viewportDimension;
}

final class _ScrollableTraversalProgress {
  final Map<String, _ScrollableTraversalPlan> _plans =
      <String, _ScrollableTraversalPlan>{};

  ({_ScrollableTraversalCandidate candidate, double offset})? nextMutation(
    List<_ScrollableTraversalCandidate> candidates,
    int gestureCap,
  ) {
    final ordered = candidates.toList(growable: false)
      ..sort((left, right) {
        final leftSelections = _plans[left.identity]?.selections ?? 0;
        final rightSelections = _plans[right.identity]?.selections ?? 0;
        final selectionOrder = leftSelections.compareTo(rightSelections);
        if (selectionOrder != 0) return selectionOrder;
        final depthOrder = right.depth.compareTo(left.depth);
        if (depthOrder != 0) return depthOrder;
        final areaOrder = left.viewportArea.compareTo(right.viewportArea);
        if (areaOrder != 0) return areaOrder;
        return left.identity.compareTo(right.identity);
      });
    for (final candidate in ordered) {
      final plan = _plans.putIfAbsent(
        candidate.identity,
        () => _ScrollableTraversalPlan.from(candidate),
      );
      plan.selections += 1;
      final offset = plan.nextMutationOffset(candidate, gestureCap);
      if (offset != null) return (candidate: candidate, offset: offset);
    }
    return null;
  }
}

final class _ScrollableTraversalPlan {
  _ScrollableTraversalPlan({
    required this.origin,
    required this.primaryDirection,
  });

  factory _ScrollableTraversalPlan.from(
    _ScrollableTraversalCandidate candidate,
  ) {
    final negativeExtent = candidate.origin - candidate.minimum;
    final positiveExtent = candidate.maximum - candidate.origin;
    return _ScrollableTraversalPlan(
      origin: candidate.origin,
      primaryDirection: negativeExtent >= positiveExtent ? -1 : 1,
    );
  }

  final double origin;
  final int primaryDirection;
  final List<double> _visitedOffsets = <double>[];
  var nextOffsetOrdinal = 1;
  var selections = 0;

  double? nextMutationOffset(
    _ScrollableTraversalCandidate candidate,
    int gestureCap,
  ) {
    if (_visitedOffsets.isEmpty) _visitedOffsets.add(origin);
    final step = candidate.viewportDimension *
        FlutterSemanticTraversalPolicy.viewportStepFraction;
    if (gestureCap <= 0 || step <= 0) return null;
    final maximumOrdinal = gestureCap * 2;
    while (nextOffsetOrdinal <= maximumOrdinal) {
      final ordinal = nextOffsetOrdinal;
      nextOffsetOrdinal += 1;
      final distance = ((ordinal + 1) ~/ 2) * step;
      final direction = ordinal.isOdd ? primaryDirection : -primaryDirection;
      final offset = (origin + direction * distance).clamp(
        candidate.minimum,
        candidate.maximum,
      );
      final alreadyVisited = _visitedOffsets.any(
        (visited) =>
            (visited - offset).abs() <
            FlutterSemanticTraversalPolicy.minimumOffsetDelta,
      );
      if (alreadyVisited ||
          (candidate.state.position.pixels - offset).abs() <
              FlutterSemanticTraversalPolicy.minimumOffsetDelta) {
        continue;
      }
      _visitedOffsets.add(offset);
      return offset;
    }
    return null;
  }
}
