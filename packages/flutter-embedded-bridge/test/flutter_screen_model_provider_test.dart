import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';

void main() {
  testWidgets('awaitIdle confirms a stable idle window', (tester) async {
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpAndSettle();

    var completed = false;
    final idle = const FlutterScreenModelProvider()
        .awaitIdle(BridgeExecutionBudget.start(const Duration(seconds: 1)))
        .then((_) => completed = true);

    for (var poll = 0; poll < 24; poll += 1) {
      await tester.pump(const Duration(milliseconds: 10));
    }
    expect(completed, isFalse);
    await tester.pump(const Duration(milliseconds: 20));
    await idle;

    expect(completed, isTrue);
  });

  testWidgets(
    'setFocusedText updates the Flutter editing controller and onChanged',
    (tester) async {
      final controller = TextEditingController(text: 'native-only');
      final focusNode = FocusNode();
      final changes = <String>[];
      addTearDown(controller.dispose);
      addTearDown(focusNode.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: TextField(
              key: const ValueKey<String>('focused-input'),
              controller: controller,
              focusNode: focusNode,
              onChanged: changes.add,
            ),
          ),
        ),
      );
      focusNode.requestFocus();
      await tester.pump();

      final result = await FlutterScreenModelProvider(
        frameWaiter: (_) async => tester.pump(),
      ).setFocusedText(
        'operator corrected',
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );

      expect(result.status, 'success');
      expect(controller.text, 'operator corrected');
      expect(changes, <String>['operator corrected']);
    },
  );

  testWidgets(
    'setTextSelector resolves the tagged field and updates it through onChanged',
    (tester) async {
      final controller = TextEditingController(text: 'old');
      final changes = <String>[];
      addTearDown(controller.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: TextField(
              key: const ValueKey<String>('auth.email'),
              controller: controller,
              onChanged: changes.add,
            ),
          ),
        ),
      );

      final result = await FlutterScreenModelProvider(
        frameWaiter: (_) async => tester.pump(),
      ).setTextSelector(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'auth.email',
        ),
        'pots.push.recipient@proclever.test',
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );

      expect(result.status, 'success');
      expect(result.matchedNodes.single.testTag, 'auth.email');
      expect(controller.text, 'pots.push.recipient@proclever.test');
      expect(changes, <String>['pots.push.recipient@proclever.test']);
    },
  );

  testWidgets(
    'default provider exposes keys text semantics and logical bounds',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: SingleChildScrollView(
            child: Column(
              children: <Widget>[
                Text('Checkout', key: ValueKey<String>('title')),
                SizedBox(height: 1200),
                Semantics(
                  label: 'Pay now action',
                  child: ElevatedButton(
                    key: ValueKey<String>('pay'),
                    onPressed: null,
                    child: Text('Pay'),
                  ),
                ),
              ],
            ),
          ),
        ),
      );

      final provider = const FlutterScreenModelProvider();
      final model = await provider.currentScreenModel(
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      final nodes = model.flatten();

      expect(
        nodes.any((node) => node.testTag == 'title' && node.text == 'Checkout'),
        isTrue,
      );
      final payNode = nodes.singleWhere((node) => node.testTag == 'pay');
      expect(payNode.visible, isFalse);
      expect(nodes.where((node) => node.bounds != null), isNotEmpty);
    },
  );

  testWidgets(
    'standard close button tag dismisses a snackbar without localized text',
    (tester) async {
      final messengerKey = GlobalKey<ScaffoldMessengerState>();
      await tester.pumpWidget(
        MaterialApp(
          scaffoldMessengerKey: messengerKey,
          home: const Scaffold(body: SizedBox.shrink()),
        ),
      );
      messengerKey.currentState!.showSnackBar(
        const SnackBar(content: Text('Saved'), showCloseIcon: true),
      );
      await tester.pumpAndSettle();

      final provider = FlutterScreenModelProvider(
        frameWaiter: (_) async => tester.pump(),
      );
      final model = await provider.currentScreenModel(
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );

      expect(
        model.flatten().where(
              (node) => node.testTag == 'StandardComponentType.closeButton',
            ),
        hasLength(1),
      );
      final result = await provider.tap(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'StandardComponentType.closeButton',
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      await tester.pumpAndSettle();

      expect(result.status, 'success');
      expect(find.byType(SnackBar), findsNothing);
    },
  );

  testWidgets(
    'selector query excludes a retained snackbar after visual dismissal',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SnackBar(
              key: const ValueKey<String>('message.snackbar'),
              animation: const AlwaysStoppedAnimation<double>(0),
              content: const Text('Saved'),
            ),
          ),
        ),
      );
      await tester.pump();

      expect(
        find.byKey(const ValueKey<String>('message.snackbar')),
        findsOneWidget,
      );
      expect(
        tester
            .widget<SnackBar>(
              find.byKey(const ValueKey<String>('message.snackbar')),
            )
            .animation
            ?.value,
        0,
      );
      final observation =
          await const FlutterScreenModelProvider().querySelectors(
        ScreenObservationQuery(
          entries: const <ScreenObservationQueryEntry>[
            ScreenObservationQueryEntry(
              id: 'snackbar',
              kind: ScreenObservationKind.testTag,
              value: 'message.snackbar',
              match: ScreenObservationMatch.exact,
              normalizeWhitespace: false,
            ),
          ],
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 1)),
      );

      expect(observation.projections.single.matchedCount, 0);
      expect(observation.projections.single.nodes, isEmpty);
    },
  );

  testWidgets(
    'scoped selector query excludes a target in a retained container',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SnackBar(
              key: const ValueKey<String>('message.snackbar'),
              animation: const AlwaysStoppedAnimation<double>(0),
              content: IconButton(
                key: const ValueKey<String>('message.close'),
                onPressed: () {},
                icon: const Icon(Icons.close),
              ),
            ),
          ),
        ),
      );
      await tester.pump();

      final observation =
          await const FlutterScreenModelProvider().querySelectors(
        ScreenObservationQuery(
          entries: const <ScreenObservationQueryEntry>[
            ScreenObservationQueryEntry(
              id: 'close',
              kind: ScreenObservationKind.testTag,
              value: 'message.close',
              match: ScreenObservationMatch.exact,
              normalizeWhitespace: false,
              within: ScreenSelector(
                kind: ScreenSelectorKind.testTag,
                value: 'message.snackbar',
              ),
            ),
          ],
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 1)),
      );

      expect(observation.projections.single.matchedCount, 0);
      expect(observation.projections.single.nodes, isEmpty);
    },
  );

  testWidgets(
    'default provider exposes EditableText controller value for readback',
    (tester) async {
      final controller = TextEditingController(text: 'operator corrected');
      final focusNode = FocusNode();
      addTearDown(controller.dispose);
      addTearDown(focusNode.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: TextField(
              key: const ValueKey<String>('comment'),
              controller: controller,
              focusNode: focusNode,
            ),
          ),
        ),
      );
      focusNode.requestFocus();
      await tester.pump();

      final nodes =
          (await const FlutterScreenModelProvider().currentScreenModel(
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      ))
              .flatten();

      expect(
        nodes.any(
          (node) =>
              node.role == 'EditableText' && node.text == 'operator corrected',
        ),
        isTrue,
      );
    },
  );

  testWidgets('offstage targets are not observable or tappable', (
    tester,
  ) async {
    var hiddenTaps = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Stack(
          children: <Widget>[
            Offstage(
              offstage: true,
              child: GestureDetector(
                key: const ValueKey<String>('hidden-action'),
                onTap: () => hiddenTaps += 1,
                child: const SizedBox(width: 100, height: 100),
              ),
            ),
            const SizedBox.expand(),
          ],
        ),
      ),
    );

    final provider = FlutterScreenModelProvider(
      frameWaiter: (_) async => tester.pump(),
    );
    final observation = await provider.querySelectors(
      ScreenObservationQuery(
        entries: const <ScreenObservationQueryEntry>[
          ScreenObservationQueryEntry(
            id: 'hidden',
            kind: ScreenObservationKind.testTag,
            value: 'hidden-action',
            match: ScreenObservationMatch.exact,
            normalizeWhitespace: false,
          ),
        ],
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 1)),
    );

    expect(observation.projections.single.matchedCount, 0);
    expect(observation.projections.single.nodes, isEmpty);
    await expectLater(
      provider.tap(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'hidden-action',
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 1)),
      ),
      throwsA(
        isA<BridgeFailure>().having(
          (failure) => failure.category,
          'category',
          BridgeFailureCategory.targetAbsent,
        ),
      ),
    );
    expect(hiddenTaps, 0);
  });

  testWidgets('selector query publishes only the foreground overlay route', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Overlay(
          initialEntries: <OverlayEntry>[
            OverlayEntry(
              builder: (_) => const Center(child: Text('Same result')),
            ),
            OverlayEntry(
              builder: (_) => const ModalBarrier(
                color: Color(0x11000000),
                dismissible: false,
              ),
            ),
            OverlayEntry(
              builder: (_) => const Align(
                alignment: Alignment.topCenter,
                child: Text('Same result'),
              ),
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();

    final observation = await const FlutterScreenModelProvider().querySelectors(
      ScreenObservationQuery(
        entries: const <ScreenObservationQueryEntry>[
          ScreenObservationQueryEntry(
            id: 'result',
            kind: ScreenObservationKind.text,
            value: 'Same result',
            match: ScreenObservationMatch.exact,
            normalizeWhitespace: false,
          ),
        ],
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 1)),
    );

    expect(observation.projections.single.matchedCount, 1);
    expect(observation.projections.single.nodes, hasLength(1));
    expect(observation.projections.single.nodes.single.visible, isTrue);
  });

  testWidgets('selector query preserves active-route offscreen existence', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: SingleChildScrollView(
          child: Column(
            children: <Widget>[
              SizedBox(height: 1200),
              Text('Materialized later', key: ValueKey<String>('later')),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final observation = await const FlutterScreenModelProvider().querySelectors(
      ScreenObservationQuery(
        entries: const <ScreenObservationQueryEntry>[
          ScreenObservationQueryEntry(
            id: 'later',
            kind: ScreenObservationKind.testTag,
            value: 'later',
            match: ScreenObservationMatch.exact,
            normalizeWhitespace: false,
          ),
        ],
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 1)),
    );

    expect(observation.projections.single.matchedCount, 1);
    expect(observation.projections.single.nodes.single.visible, isFalse);
  });

  testWidgets(
    'compact query visits the element tree once and builds only unique match summaries',
    (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Column(
            children: <Widget>[
              Text('Checkout', key: ValueKey<String>('title')),
              Text('Other'),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();
      final root = WidgetsBinding.instance.rootElement!;
      final expectedVisits = _elementCount(root);
      final metrics = FlutterScreenModelQueryMetrics();
      final provider = FlutterScreenModelProvider(queryMetrics: metrics);

      final result = await provider.querySelectors(
        ScreenObservationQuery(
          entries: const <ScreenObservationQueryEntry>[
            ScreenObservationQueryEntry(
              id: 'exact',
              kind: ScreenObservationKind.text,
              value: 'Checkout',
              match: ScreenObservationMatch.exact,
              normalizeWhitespace: false,
            ),
            ScreenObservationQueryEntry(
              id: 'contains',
              kind: ScreenObservationKind.text,
              value: 'Check',
              match: ScreenObservationMatch.contains,
              normalizeWhitespace: false,
            ),
            ScreenObservationQueryEntry(
              id: 'tag',
              kind: ScreenObservationKind.testTag,
              value: 'title',
              match: ScreenObservationMatch.exact,
              normalizeWhitespace: false,
            ),
          ],
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 1)),
      );

      expect(
        result.projections.map((projection) => projection.nodes.length),
        <int>[1, 1, 1],
      );
      expect(metrics.visits, expectedVisits);
      expect(metrics.matchViews, expectedVisits);
      expect(metrics.summaryBuilds, 1);
      expect(metrics.fullNodeBuilds, 0);
      expect(
        result.projections
            .expand((projection) => projection.nodes)
            .every((node) => node.children.isEmpty),
        isTrue,
      );
    },
  );

  testWidgets('compact query preserves pre-order across matching siblings', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Column(
          children: <Widget>[
            Text('match', key: ValueKey<String>('first')),
            Text('match', key: ValueKey<String>('second')),
            Text('match', key: ValueKey<String>('third')),
          ],
        ),
      ),
    );

    final result = await const FlutterScreenModelProvider().querySelectors(
      ScreenObservationQuery(
        entries: const <ScreenObservationQueryEntry>[
          ScreenObservationQueryEntry(
            id: 'matches',
            kind: ScreenObservationKind.text,
            value: 'match',
            match: ScreenObservationMatch.exact,
            normalizeWhitespace: false,
          ),
        ],
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 1)),
    );

    expect(
      result.projections.single.nodes.map((node) => node.testTag),
      <String?>['first', 'second', 'third'],
    );
  });

  testWidgets(
    'screen snapshot distills structural wrappers before wire limits',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: SingleChildScrollView(
            child: Column(
              children: <Widget>[
                for (var index = 0; index < 2100; index += 1)
                  const SizedBox(height: 1),
                ElevatedButton(
                  key: const ValueKey<String>('large-target'),
                  onPressed: () {},
                  child: const Text('Large target'),
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        _elementCount(WidgetsBinding.instance.rootElement!),
        greaterThan(2048),
      );

      final provider = FlutterScreenModelProvider(
        frameWaiter: (_) async => tester.pump(),
      );
      final observe = await provider.querySelectors(
        ScreenObservationQuery(
          entries: const <ScreenObservationQueryEntry>[
            ScreenObservationQueryEntry(
              id: 'target',
              kind: ScreenObservationKind.testTag,
              value: 'large-target',
              match: ScreenObservationMatch.exact,
              normalizeWhitespace: false,
            ),
          ],
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      final scroll = await provider.scrollTo(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'large-target',
        ),
        ScreenScrollTerminalVisibility.presented,
        8,
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      await tester.pump();
      final tap = await provider.tap(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'large-target',
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );

      expect(observe.projections.single.matchedCount, 1);
      expect(observe.projections.single.nodes, hasLength(1));
      expect(observe.projections.single.nodes.single.visible, isFalse);
      for (final proof in <ScreenModel>[scroll.proofModel, tap.proofModel]) {
        expect(proof.root.testTag, 'large-target');
        expect(proof.flatten(), hasLength(1));
      }
      final snapshot = await provider.currentScreenModel(
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      expect(snapshot.flatten().length, lessThan(32));
      expect(
        snapshot.flatten().any((node) => node.testTag == 'large-target'),
        isTrue,
      );
    },
  );

  testWidgets(
    'scrollTo owns frame completion and returns a target ready for tap',
    (tester) async {
      var presses = 0;
      // Scroll proof должен описывать ту же готовую цель, которую следующий tap реально активирует.
      await _installScrollableTapTarget(
        tester,
        key: 'pay',
        onPressed: () => presses += 1,
        includeTitle: true,
      );

      final provider = FlutterScreenModelProvider(
        frameWaiter: (_) async => tester.pump(),
      );
      final result = await provider.scrollTo(
        const ScreenSelector(kind: ScreenSelectorKind.testTag, value: 'pay'),
        ScreenScrollTerminalVisibility.presented,
        8,
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );

      expect(result.stopReason, 'FOUND');
      expect(result.matchedNodes.single.testTag, 'pay');
      expect(result.scrollBudget.requestedGestureCap, 8);
      expect(result.scrollBudget.appliedGestureCap, 8);
      expect(result.scrollBudget.performedSwipes, 0);
      expect(result.matchedNodes.single.visible, isTrue);

      final tap = await provider.tap(
        const ScreenSelector(kind: ScreenSelectorKind.testTag, value: 'pay'),
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      await tester.pump();

      expect(tap.stopReason, 'FOUND');
      expect(presses, 1);
    },
  );

  testWidgets('default scrollTo schedules and awaits the readiness frame', (
    tester,
  ) async {
    var presses = 0;
    // Default frame owner обязан явно запланировать readiness-кадр до возврата scroll и tap.
    await _installScrollableTapTarget(
      tester,
      key: 'default-pay',
      onPressed: () => presses += 1,
    );

    final provider = const FlutterScreenModelProvider();
    final scrollFuture = provider.scrollTo(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'default-pay',
      ),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );
    await tester.idle();
    expect(WidgetsBinding.instance.hasScheduledFrame, isTrue);
    await tester.pump();
    final scroll = await scrollFuture;

    final tapFuture = provider.tap(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'default-pay',
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );
    await tester.idle();
    expect(WidgetsBinding.instance.hasScheduledFrame, isTrue);
    await tester.pump();
    final tap = await tapFuture;

    expect(scroll.stopReason, 'FOUND');
    expect(tap.stopReason, 'FOUND');
    expect(presses, 1);
  });

  testWidgets(
    'scrollTo treats the keyboard inset as outside the semantic viewport',
    (tester) async {
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        MaterialApp(
          home: SingleChildScrollView(
            child: Column(
              children: <Widget>[
                const SizedBox(height: 500),
                ElevatedButton(
                  key: const ValueKey<String>('confirm'),
                  onPressed: () {},
                  child: const Text('Confirm'),
                ),
                const SizedBox(height: 500),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      tester.view.viewInsets = const FakeViewPadding(bottom: 300);
      await tester.pump();

      final result = await FlutterScreenModelProvider(
        frameWaiter: (_) async => tester.pump(),
      ).scrollTo(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'confirm',
        ),
        ScreenScrollTerminalVisibility.presented,
        8,
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );

      expect(result.status, 'success');
      expect(result.matchedNodes.single.visible, isTrue);
      expect(result.matchedNodes.single.bounds!.bottom, lessThanOrEqualTo(500));
    },
  );

  testWidgets('scrollTo reveals a target through every enclosing scrollable', (
    tester,
  ) async {
    final outerController = ScrollController();
    final innerController = ScrollController();
    addTearDown(outerController.dispose);
    addTearDown(innerController.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: SingleChildScrollView(
          controller: outerController,
          child: Column(
            children: <Widget>[
              SizedBox(height: 900),
              SizedBox(
                height: 240,
                child: SingleChildScrollView(
                  controller: innerController,
                  child: Column(
                    children: <Widget>[
                      SizedBox(height: 700),
                      ElevatedButton(
                        key: ValueKey<String>('nested-pay'),
                        onPressed: null,
                        child: Text('Nested pay'),
                      ),
                      SizedBox(height: 300),
                    ],
                  ),
                ),
              ),
              SizedBox(height: 300),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (_) async => tester.pump(),
    );
    final result = await provider.scrollTo(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'nested-pay',
      ),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.visible, isTrue);
    expect(result.scrollBudget.performedSwipes, 0);
    expect(innerController.offset, greaterThan(0));
    expect(outerController.offset, greaterThan(0));
  });

  testWidgets(
    'scrollTo waits for pending layout before correcting an offscreen target',
    (tester) async {
      final scheduledFrame = _ScheduledFrameMarker(tester);
      late StateSetter setLayoutState;
      var targetOffscreen = true;
      await tester.pumpWidget(
        MaterialApp(
          home: Stack(
            fit: StackFit.expand,
            children: [
              scheduledFrame.widget,
              StatefulBuilder(
                builder: (context, setState) {
                  setLayoutState = setState;
                  return Transform.translate(
                    offset:
                        targetOffscreen ? const Offset(0, 1000) : Offset.zero,
                    child: const Center(
                      child: ElevatedButton(
                        key: ValueKey<String>('transitioning-pay'),
                        onPressed: null,
                        child: Text('Transitioning pay'),
                      ),
                    ),
                  );
                },
              ),
            ],
          ),
        ),
      );
      await tester.pump();

      var frameWaits = 0;
      final provider = _framePumpingProvider(
        tester,
        onFrame: () {
          frameWaits += 1;
          if (frameWaits == 3) {
            setLayoutState(() {
              targetOffscreen = false;
            });
          }
        },
      );
      ScreenScrollToResult? result;
      var frameRemainedScheduled = false;
      try {
        result = await provider.scrollTo(
          const ScreenSelector(
            kind: ScreenSelectorKind.testTag,
            value: 'transitioning-pay',
          ),
          ScreenScrollTerminalVisibility.presented,
          8,
          BridgeExecutionBudget.start(const Duration(seconds: 3)),
        );
        frameRemainedScheduled = scheduledFrame.remainsScheduled;
      } finally {
        scheduledFrame.dispose();
      }

      expect(frameWaits, 3);
      expect(frameRemainedScheduled, isTrue);
      expect(result.stopReason, 'FOUND');
      expect(result.matchedNodes.single.visible, isTrue);
      expect(result.scrollBudget.performedSwipes, 0);
    },
  );

  testWidgets('scrollTo bounds an unreachable materialized target', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Transform.translate(
          offset: Offset(0, 1000),
          child: Center(
            child: ElevatedButton(
              key: ValueKey<String>('unreachable-pay'),
              onPressed: null,
              child: Text('Unreachable pay'),
            ),
          ),
        ),
      ),
    );
    await tester.pump();

    var frameWaits = 0;
    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) async {
        frameWaits += 1;
      },
    );
    final result = await provider.scrollTo(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'unreachable-pay',
      ),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(frameWaits, FlutterTargetReadinessPolicy.maxPresentationFrames + 1);
    expect(result.stopReason, 'TARGET_CORRECTION_BLOCKED');
    expect(result.matchedNodes.single.visible, isFalse);
  });

  testWidgets('scrollTo accepts a presented non-interactive container', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: ListView(
          children: <Widget>[
            const SizedBox(height: 500),
            const Padding(
              key: ValueKey<String>('object-card'),
              padding: EdgeInsets.all(16),
              child: Text('Мюсли'),
            ),
            const SizedBox(height: 500),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (_) async => tester.pump(),
    );
    final result = await provider.scrollTo(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'object-card',
      ),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.testTag, 'object-card');
    expect(result.matchedNodes.single.clickable, isFalse);
  });

  testWidgets(
    'scrollTo corrects a partially clipped button before the following tap',
    (tester) async {
      var presses = 0;
      final controller = ScrollController(initialScrollOffset: 120);
      addTearDown(controller.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: Align(
            alignment: Alignment.topCenter,
            child: SizedBox(
              height: 200,
              child: ListView(
                controller: controller,
                children: <Widget>[
                  const SizedBox(height: 300),
                  ElevatedButton(
                    key: const ValueKey<String>('clipped-action'),
                    onPressed: () => presses += 1,
                    child: const Text('Continue'),
                  ),
                  const SizedBox(height: 300),
                ],
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final provider = FlutterScreenModelProvider(
        frameWaiter: (_) async => tester.pump(),
      );
      final selector = const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'clipped-action',
      );
      final scroll = await provider.scrollTo(
        selector,
        ScreenScrollTerminalVisibility.presented,
        8,
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      final tap = await provider.tap(
        selector,
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      await tester.pump();

      expect(scroll.stopReason, 'FOUND');
      expect(tap.stopReason, 'FOUND');
      expect(presses, 1);
    },
  );

  testWidgets('full interaction-safe scroll is unavailable before mutation', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(home: Text('Checkout', key: ValueKey<String>('title'))),
    );
    await tester.pumpAndSettle();

    final provider = const FlutterScreenModelProvider();
    expect(
      () => provider.scrollTo(
        const ScreenSelector(kind: ScreenSelectorKind.testTag, value: 'title'),
        ScreenScrollTerminalVisibility.fullInteractionSafe,
        8,
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      ),
      throwsA(
        isA<BridgeFailure>().having(
          (failure) => failure.category,
          'category',
          BridgeFailureCategory.actionUnavailable,
        ),
      ),
    );
  });

  testWidgets('tap waits for the callback frame before returning', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: ElevatedButton(
          key: ValueKey<String>('pay'),
          onPressed: () {},
          child: Text('Pay'),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (_) async => tester.pump(),
    );
    final result = await provider.tap(
      const ScreenSelector(kind: ScreenSelectorKind.testTag, value: 'pay'),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.testTag, 'pay');
    expect(result.proofModel.flatten(), hasLength(1));
  });

  testWidgets('tap invokes a keyed GestureDetector semantic callback', (
    tester,
  ) async {
    var taps = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: GestureDetector(
          key: const ValueKey<String>('semantic-action'),
          behavior: HitTestBehavior.opaque,
          onTap: () => taps += 1,
          child: const SizedBox(width: 100, height: 100),
        ),
      ),
    );

    final result = await FlutterScreenModelProvider(
      frameWaiter: (_) async => tester.pump(),
    ).tap(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'semantic-action',
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 1)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.clickable, isTrue);
    expect(taps, 1);
  });

  testWidgets('tap commits one frame before the next active-route lookup', (
    tester,
  ) async {
    late BuildContext pageContext;
    var pageTaps = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) {
            pageContext = context;
            return ElevatedButton(
              key: const ValueKey<String>('page-action'),
              onPressed: () => pageTaps += 1,
              child: const Text('Page action'),
            );
          },
        ),
      ),
    );
    showModalBottomSheet<void>(
      context: pageContext,
      builder: (context) => Semantics(
        key: const ValueKey<String>('modal-option'),
        identifier: 'modal-option',
        child: ListTile(
          title: const Text('Option'),
          onTap: () => Navigator.of(context).pop(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) async {
        budget.ensureActive('test.frame');
        await tester.pump(const Duration(milliseconds: 16));
      },
    );
    final result = await provider.tap(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'modal-option',
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    await tester.pumpAndSettle();

    final pageResult = await provider.tap(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'page-action',
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );
    expect(pageResult.stopReason, 'FOUND');
    expect(pageTaps, 1);
  });

  testWidgets('tap waits until an editable target owns focus', (tester) async {
    final focusNode = FocusNode();
    addTearDown(focusNode.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: TextField(
            key: const ValueKey<String>('field'),
            focusNode: focusNode,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) async {
        budget.ensureActive('test.frame');
        await tester.pump();
      },
    );
    final result = await provider.tap(
      const ScreenSelector(kind: ScreenSelectorKind.testTag, value: 'field'),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(focusNode.hasFocus, isTrue);
  });

  testWidgets(
    'tap rejects a wrapper whose center misses the editable descendant',
    (tester) async {
      final focusNode = FocusNode();
      addTearDown(focusNode.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SizedBox(
              key: const ValueKey<String>('field-wrapper'),
              width: 320,
              child: Align(
                alignment: Alignment.centerLeft,
                child: SizedBox(
                  width: 80,
                  child: TextField(focusNode: focusNode),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final provider = FlutterScreenModelProvider(
        frameWaiter: (budget) async {
          budget.ensureActive('test.frame');
          await tester.pump();
        },
      );
      await expectLater(
        provider.tap(
          const ScreenSelector(
            kind: ScreenSelectorKind.testTag,
            value: 'field-wrapper',
          ),
          BridgeExecutionBudget.start(const Duration(seconds: 3)),
        ),
        throwsA(
          isA<BridgeFailure>().having(
            (failure) => failure.category,
            'category',
            BridgeFailureCategory.targetAbsent,
          ),
        ),
      );

      expect(focusNode.hasFocus, isFalse);
    },
  );

  testWidgets('tap re-resolves a moving target until its bounds become stable',
      (
    tester,
  ) async {
    // Стабилизация обязана повторно находить цель по identity; старые bounds привели бы к нажатию мимо кнопки.
    final outcome = await _runMovingTapScenario(
      tester,
      key: 'moving-pay',
      initialOffset: 30,
      keepFrameScheduled: true,
      nextOffset: (frame, current) => switch (frame) {
        1 => 20,
        2 => 10,
        _ => 0,
      },
    );

    expect(outcome.frameWaits, 5);
    expect(outcome.frameRemainedScheduled, isTrue);
    expect(outcome.result.stopReason, 'FOUND');
    expect(outcome.result.matchedNodes.single.visible, isTrue);
    expect(outcome.pressCount, 1);
  });

  testWidgets('tap uses fully transformed global bounds while scale settles', (
    tester,
  ) async {
    late StateSetter setLayoutState;
    var targetScale = 0.6;
    var pressCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: StatefulBuilder(
          builder: (context, setState) {
            setLayoutState = setState;
            return Align(
              alignment: Alignment.topLeft,
              child: Transform.scale(
                alignment: Alignment.topLeft,
                scale: targetScale,
                child: ElevatedButton(
                  key: const ValueKey<String>('scaling-pay'),
                  onPressed: () {
                    pressCount += 1;
                  },
                  child: const Text('Scaling pay'),
                ),
              ),
            );
          },
        ),
      ),
    );
    await tester.pump();
    setLayoutState(() {
      targetScale = 0.7;
    });

    var frameWaits = 0;
    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) async {
        frameWaits += 1;
        setLayoutState(() {
          targetScale = switch (frameWaits) {
            1 => 0.8,
            2 => 0.9,
            _ => 1,
          };
        });
        await tester.pump();
      },
    );
    final result = await provider.tap(
      const ScreenSelector(
        kind: ScreenSelectorKind.testTag,
        value: 'scaling-pay',
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(frameWaits, 5);
    expect(result.status, 'success');
    expect(result.stopReason, 'FOUND');
    final bounds = result.matchedNodes.single.bounds!;
    expect(bounds.right - bounds.left, greaterThan(100));
    expect(pressCount, 1);
  });

  testWidgets('tap supports a standard transition longer than sixteen frames', (
    tester,
  ) async {
    // Обычная длительная анимация должна завершиться до конечной policy-границы и сохранить действие пользователя.
    final outcome = await _runMovingTapScenario(
      tester,
      key: 'long-transition-pay',
      initialOffset: 0,
      offsetBeforeAction: 1,
      nextOffset: (frame, current) => frame <= 24 ? current + 1 : current,
    );

    expect(outcome.frameWaits, 26);
    expect(
      outcome.frameWaits,
      lessThan(FlutterTargetReadinessPolicy.maxBoundsStabilityFrames),
    );
    expect(outcome.result.status, 'success');
    expect(outcome.result.stopReason, 'FOUND');
    expect(outcome.pressCount, 1);
  });

  testWidgets('tap requires adjacent presented frames after target returns', (
    tester,
  ) async {
    // Одного возвращения во viewport недостаточно: соседние presented-кадры защищают от transient-нажатия.
    final outcome = await _runMovingTapScenario(
      tester,
      key: 'returning-pay',
      initialOffset: 0,
      offsetBeforeAction: 0,
      nextOffset: (frame, current) => switch (frame) {
        1 => 1000,
        2 => 0,
        _ => current,
      },
    );

    expect(outcome.frameWaits, 4);
    expect(outcome.result.status, 'success');
    expect(outcome.result.stopReason, 'FOUND');
    expect(outcome.pressCount, 1);
  });

  testWidgets(
    'tap bounds stability observation for a continuously moving target',
    (tester) async {
      // Нестабильная цель должна исчерпать конечный frame cap без pointer dispatch и побочного эффекта.
      final outcome = await _runMovingTapScenario(
        tester,
        key: 'continuous-pay',
        initialOffset: 0,
        offsetBeforeAction: 1,
        nextOffset: (frame, current) => current + 1,
      );

      expect(
        outcome.frameWaits,
        FlutterTargetReadinessPolicy.maxBoundsStabilityFrames,
      );
      expect(outcome.result.status, 'failed');
      expect(outcome.result.stopReason, 'TARGET_NOT_STABLE');
      expect(outcome.result.matchedNodes.single.visible, isTrue);
      expect(outcome.pressCount, 0);
    },
  );

  testWidgets(
    'tap captures proof before the pointer dispatch replaces target',
    (tester) async {
      var targetVisible = true;
      await tester.pumpWidget(
        MaterialApp(
          home: StatefulBuilder(
            builder: (context, setState) => targetVisible
                ? ElevatedButton(
                    key: const ValueKey<String>('replace-target'),
                    onPressed: () => setState(() => targetVisible = false),
                    child: const Text('Replace'),
                  )
                : const Text('Replaced'),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final result = await FlutterScreenModelProvider(
        frameWaiter: (_) async => tester.pump(),
      ).tap(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'replace-target',
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 3)),
      );
      await tester.pump();

      expect(
        find.byKey(const ValueKey<String>('replace-target')),
        findsNothing,
      );
      expect(result.proofModel.root.testTag, 'replace-target');
      expect(result.proofModel.root.children, isEmpty);
    },
  );

  testWidgets('tap respects IgnorePointer hit testing', (tester) async {
    var taps = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: IgnorePointer(
          child: GestureDetector(
            key: const ValueKey<String>('blocked-action'),
            onTap: () => taps += 1,
            child: const SizedBox(width: 100, height: 100),
          ),
        ),
      ),
    );

    await expectLater(
      const FlutterScreenModelProvider(frameWaiter: _noOpFrameWait).tap(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'blocked-action',
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 1)),
      ),
      throwsA(
        isA<BridgeFailure>().having(
          (failure) => failure.category,
          'category',
          BridgeFailureCategory.targetAbsent,
        ),
      ),
    );
    await tester.pump();

    expect(taps, 0);
  });

  testWidgets(
    'tap uses an interaction-safe part when an overlay covers the target center',
    (tester) async {
      var buttonTaps = 0;
      var overlayTaps = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: Stack(
            alignment: Alignment.center,
            children: <Widget>[
              SizedBox(
                width: 240,
                height: 100,
                child: ElevatedButton(
                  key: const ValueKey<String>('partially-covered-action'),
                  onPressed: () => buttonTaps += 1,
                  child: const Text('Continue'),
                ),
              ),
              Transform.translate(
                offset: const Offset(0, 25),
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => overlayTaps += 1,
                  child: const SizedBox(width: 260, height: 50),
                ),
              ),
            ],
          ),
        ),
      );
      await tester.pumpAndSettle();

      final result = await FlutterScreenModelProvider(
        frameWaiter: (_) async => tester.pump(),
      ).tap(
        const ScreenSelector(
          kind: ScreenSelectorKind.testTag,
          value: 'partially-covered-action',
        ),
        BridgeExecutionBudget.start(const Duration(seconds: 1)),
      );
      await tester.pump();

      expect(result.stopReason, 'FOUND');
      expect(buttonTaps, 1);
      expect(overlayTaps, 0);
    },
  );
}

Future<_MovingTapOutcome> _runMovingTapScenario(
  WidgetTester tester, {
  required String key,
  required double initialOffset,
  required double Function(int frame, double current) nextOffset,
  double? offsetBeforeAction,
  bool keepFrameScheduled = false,
}) async {
  final scheduledFrame =
      keepFrameScheduled ? _ScheduledFrameMarker(tester) : null;
  late StateSetter setLayoutState;
  var targetOffset = initialOffset;
  var pressCount = 0;
  await tester.pumpWidget(
    MaterialApp(
      home: Stack(
        children: <Widget>[
          if (scheduledFrame != null) scheduledFrame.widget,
          StatefulBuilder(
            builder: (context, setState) {
              setLayoutState = setState;
              return Transform.translate(
                offset: Offset(0, targetOffset),
                child: Center(
                  child: ElevatedButton(
                    key: ValueKey<String>(key),
                    onPressed: () => pressCount += 1,
                    child: Text(key),
                  ),
                ),
              );
            },
          ),
        ],
      ),
    ),
  );
  await tester.pump();
  if (offsetBeforeAction != null) {
    setLayoutState(() => targetOffset = offsetBeforeAction);
  }

  var frameWaits = 0;
  final provider = _framePumpingProvider(
    tester,
    onFrame: () {
      frameWaits += 1;
      setLayoutState(() {
        targetOffset = nextOffset(frameWaits, targetOffset);
      });
    },
  );
  late ScreenActionResult result;
  var frameRemainedScheduled = false;
  try {
    result = await provider.tap(
      ScreenSelector(kind: ScreenSelectorKind.testTag, value: key),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );
    frameRemainedScheduled = scheduledFrame?.remainsScheduled ?? false;
  } finally {
    scheduledFrame?.dispose();
  }
  await tester.pump();
  return _MovingTapOutcome(
    result: result,
    frameWaits: frameWaits,
    pressCount: pressCount,
    frameRemainedScheduled: frameRemainedScheduled,
  );
}

Future<void> _installScrollableTapTarget(
  WidgetTester tester, {
  required String key,
  required VoidCallback onPressed,
  bool includeTitle = false,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      home: SingleChildScrollView(
        child: Column(
          children: <Widget>[
            if (includeTitle)
              const Text('Checkout', key: ValueKey<String>('title')),
            const SizedBox(height: 1200),
            ElevatedButton(
              key: ValueKey<String>(key),
              onPressed: onPressed,
              child: const Text('Pay'),
            ),
          ],
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

final class _MovingTapOutcome {
  const _MovingTapOutcome({
    required this.result,
    required this.frameWaits,
    required this.pressCount,
    required this.frameRemainedScheduled,
  });

  final ScreenActionResult result;
  final int frameWaits;
  final int pressCount;
  final bool frameRemainedScheduled;
}

FlutterScreenModelProvider _framePumpingProvider(
  WidgetTester tester, {
  required void Function() onFrame,
}) =>
    FlutterScreenModelProvider(
      frameWaiter: (budget) async {
        onFrame();
        await tester.pump();
      },
    );

final class _ScheduledFrameMarker {
  _ScheduledFrameMarker(WidgetTester tester)
      : _tester = tester,
        _controller = AnimationController(
          vsync: tester,
          duration: const Duration(seconds: 1),
        )..repeat();

  final WidgetTester _tester;
  final AnimationController _controller;

  Widget get widget => Positioned(
        left: 0,
        top: 0,
        child: RotationTransition(
          turns: _controller,
          child: const SizedBox(width: 10, height: 10),
        ),
      );

  bool get remainsScheduled => _tester.binding.hasScheduledFrame;

  void dispose() => _controller.dispose();
}

int _elementCount(Element root) {
  var count = 1;
  root.visitChildren((child) {
    count += _elementCount(child);
  });
  return count;
}

Future<void> _noOpFrameWait(BridgeExecutionBudget budget) async {
  budget.ensureActive('test.frame');
}
