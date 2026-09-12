import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';

void main() {
  testWidgets('scrollTo materializes a target in a virtualized grid', (
    tester,
  ) async {
    final controller = ScrollController(initialScrollOffset: 600);
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: SizedBox(
          height: 180,
          child: GridView.builder(
            controller: controller,
            scrollCacheExtent: const ScrollCacheExtent.pixels(0),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 3,
              mainAxisExtent: 60,
            ),
            itemCount: 300,
            itemBuilder: (context, index) => Text(
              'Year $index',
              key: ValueKey<String>('year-$index'),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) => tester.pump(),
    );
    final before = await provider.querySelectors(
      ScreenObservationQuery(
        entries: const <ScreenObservationQueryEntry>[
          ScreenObservationQueryEntry(
            id: 'target',
            kind: ScreenObservationKind.testTag,
            value: 'year-12',
            match: ScreenObservationMatch.exact,
            normalizeWhitespace: false,
          ),
        ],
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );
    expect(before.projections.single.nodes, isEmpty);

    final result = await provider.scrollTo(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'year-12',
      ),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.testTag, 'year-12');
    expect(result.matchedNodes.single.visible, isTrue);
    expect(result.scrollBudget.performedSwipes, inInclusiveRange(1, 8));
  });

  testWidgets('scrollTo uses one tree pass per materialization poll', (
    tester,
  ) async {
    final controller = ScrollController();
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: SizedBox(
          height: 180,
          child: _deepVirtualizedGrid(controller),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final metrics = FlutterScreenModelQueryMetrics();
    final provider = FlutterScreenModelProvider(
      queryMetrics: metrics,
      frameWaiter: (budget) => tester.pump(),
    );
    final before = await provider.querySelectors(
      ScreenObservationQuery(
        entries: <ScreenObservationQueryEntry>[
          for (var index = 0; index < 60; index += 1)
            ScreenObservationQueryEntry(
              id: 'budget-target-$index',
              kind: ScreenObservationKind.testTag,
              value: 'budget-target-$index',
              match: ScreenObservationMatch.exact,
              normalizeWhitespace: false,
            ),
        ],
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );
    final targetTestTag = before.projections
        .firstWhere((projection) => projection.nodes.isEmpty)
        .queryId;
    final elementsPerPass = metrics.visits;
    expect(elementsPerPass, greaterThan(200));

    var clockTicks = 0;
    final result = await provider.scrollTo(
      ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: targetTestTag,
      ),
      ScreenScrollTerminalVisibility.presented,
      1,
      BridgeExecutionBudget.start(
        Duration(microseconds: elementsPerPass * 2 + 64),
        clock: () => Duration(microseconds: clockTicks++),
      ),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.testTag, targetTestTag);
    expect(result.scrollBudget.performedSwipes, 1);
  });

  testWidgets('scrollTo does not spend gestures revisiting a reached boundary', (
    tester,
  ) async {
    final controller = ScrollController();
    addTearDown(controller.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: SizedBox(
          height: 180,
          child: GridView.builder(
            controller: controller,
            scrollCacheExtent: const ScrollCacheExtent.pixels(0),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 3,
              mainAxisExtent: 60,
            ),
            itemCount: 120,
            itemBuilder: (context, index) => Text(
              'Forward target $index',
              key: ValueKey<String>('forward-target-$index'),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) => tester.pump(),
    );
    final result = await provider.scrollTo(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'forward-target-50',
      ),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.testTag, 'forward-target-50');
    expect(result.scrollBudget.performedSwipes, inInclusiveRange(1, 8));
  });

  testWidgets('scrollTo waits for asynchronously populated target content', (
    tester,
  ) async {
    late StateSetter setContentState;
    var populated = false;
    await tester.pumpWidget(
      MaterialApp(
        home: StatefulBuilder(
          builder: (context, setState) {
            setContentState = setState;
            return ListView.builder(
              itemCount: populated ? 1 : 0,
              itemBuilder: (context, index) => const Text(
                'Festival',
                key: ValueKey<String>('festival-1'),
              ),
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    var readinessPolls = 0;
    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) async {
        readinessPolls += 1;
        if (readinessPolls == 2) {
          setContentState(() => populated = true);
        }
        await tester.pump(
          FlutterSemanticTraversalPolicy.materializationPollInterval,
        );
      },
    );
    final result = await provider.scrollTo(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'festival-1',
      ),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.testTag, 'festival-1');
    expect(result.matchedNodes.single.visible, isTrue);
    expect(result.scrollBudget.performedSwipes, 0);
    expect(readinessPolls, 2);
  });

  testWidgets('scrollTo shares the gesture budget across current scrollables', (
    tester,
  ) async {
    final irrelevantController = ScrollController();
    final targetController = ScrollController();
    var irrelevantMoved = false;
    var targetMoved = false;
    irrelevantController.addListener(() {
      irrelevantMoved = irrelevantMoved || irrelevantController.offset > 0;
    });
    targetController.addListener(() {
      targetMoved = targetMoved || targetController.offset > 0;
    });
    addTearDown(irrelevantController.dispose);
    addTearDown(targetController.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: SizedBox(
          height: 180,
          child: Row(
            children: <Widget>[
              Expanded(
                child: _deepIrrelevantScrollable(irrelevantController),
              ),
              Expanded(
                child: GridView.builder(
                  controller: targetController,
                  scrollCacheExtent: const ScrollCacheExtent.pixels(0),
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 3,
                    mainAxisExtent: 60,
                  ),
                  itemCount: 120,
                  itemBuilder: (context, index) => Text(
                    'Target $index',
                    key: ValueKey<String>('fair-target-$index'),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) => tester.pump(),
    );
    late BridgeFailure failure;
    try {
      await provider.scrollTo(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'absent-from-both-viewports',
        ),
        ScreenScrollTerminalVisibility.presented,
        8,
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      fail('Expected bounded materialization failure');
    } on BridgeFailure catch (error) {
      failure = error;
    }

    expect(
        failure.parameters['materializationOutcome'], 'gesture-cap-exhausted');
    expect(failure.parameters['performedSwipes'], '8');
    expect(failure.parameters['candidateCount'], '2');
    expect(irrelevantMoved, isTrue);
    expect(targetMoved, isTrue);
  });

  testWidgets('scrollTo continues after a lazy viewport replaces its state', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: SizedBox(
          height: 180,
          child: _RecreatingVirtualGrid(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) => tester.pump(),
    );
    final result = await provider.scrollTo(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'recreated-90',
      ),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.testTag, 'recreated-90');
    expect(result.scrollBudget.performedSwipes, inInclusiveRange(2, 8));
  });

  testWidgets('scrollTo reports bounded materialization diagnostics', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(home: Text('No scrollable target')),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) => tester.pump(),
    );
    late BridgeFailure failure;
    try {
      await provider.scrollTo(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'absent-target',
        ),
        ScreenScrollTerminalVisibility.presented,
        8,
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      fail('Expected bounded materialization failure');
    } on BridgeFailure catch (error) {
      failure = error;
    }

    expect(failure.parameters['materializationOutcome'], 'no-scrollable');
    expect(failure.parameters['requestedGestureCap'], '8');
    expect(failure.parameters['performedSwipes'], '0');
    expect(failure.parameters['candidateCount'], '0');
    expect(failure.parameters['materializationPolls'], '41');
  });
}

Widget _deepIrrelevantScrollable(ScrollController controller) {
  Widget child = ListView.builder(
    controller: controller,
    itemCount: 500,
    itemBuilder: (context, index) => SizedBox(
      height: 80,
      child: Text('Irrelevant $index'),
    ),
  );
  for (var depth = 0; depth < 80; depth += 1) {
    child = Padding(padding: EdgeInsets.zero, child: child);
  }
  return child;
}

Widget _deepVirtualizedGrid(ScrollController controller) {
  Widget child = GridView.builder(
    controller: controller,
    scrollCacheExtent: const ScrollCacheExtent.pixels(0),
    gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
      crossAxisCount: 3,
      mainAxisExtent: 60,
    ),
    itemCount: 120,
    itemBuilder: (context, index) => Text(
      'Budget target $index',
      key: ValueKey<String>('budget-target-$index'),
    ),
  );
  for (var depth = 0; depth < 220; depth += 1) {
    child = Padding(padding: EdgeInsets.zero, child: child);
  }
  return child;
}

class _RecreatingVirtualGrid extends StatefulWidget {
  const _RecreatingVirtualGrid();

  @override
  State<_RecreatingVirtualGrid> createState() => _RecreatingVirtualGridState();
}

class _RecreatingVirtualGridState extends State<_RecreatingVirtualGrid> {
  final ScrollController _controller = ScrollController();
  var _generation = 0;
  var _rebuildScheduled = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return NotificationListener<ScrollUpdateNotification>(
      onNotification: (notification) {
        if (!_rebuildScheduled) {
          _rebuildScheduled = true;
          setState(() => _generation += 1);
          WidgetsBinding.instance.addPostFrameCallback((_) {
            _rebuildScheduled = false;
          });
        }
        return false;
      },
      child: KeyedSubtree(
        key: ValueKey<int>(_generation),
        child: GridView.builder(
          key: const PageStorageKey<String>('recreating-grid'),
          controller: _controller,
          scrollCacheExtent: const ScrollCacheExtent.pixels(0),
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 3,
            mainAxisExtent: 60,
          ),
          itemCount: 300,
          itemBuilder: (context, index) => Text(
            'Item $index',
            key: ValueKey<String>('recreated-$index'),
          ),
        ),
      ),
    );
  }
}
