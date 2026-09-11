import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';

void main() {
  testWidgets('scrollTo materializes an earlier year in Material YearPicker', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: SizedBox(
          height: 620,
          child: YearPicker(
            firstDate: DateTime(1900),
            lastDate: DateTime(2100),
            selectedDate: DateTime(2000, 6, 15),
            currentDate: DateTime(2026, 8, 1),
            onChanged: (_) {},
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
            id: 'target-year',
            kind: ScreenObservationKind.text,
            value: '1966',
            match: ScreenObservationMatch.exact,
            normalizeWhitespace: false,
          ),
        ],
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );
    expect(before.projections.single.nodes, isEmpty);

    final result = await provider.scrollTo(
      const ScreenSelector(kind: ScreenSelectorKind.text, value: '1966'),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.text, '1966');
    expect(result.matchedNodes.single.visible, isTrue);
    expect(result.scrollBudget.performedSwipes, inInclusiveRange(1, 8));
  });

  testWidgets('scrollTo materializes an earlier year in DatePicker dialog', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(402, 874));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final firstBackgroundController = ScrollController();
    final secondBackgroundController = ScrollController();
    addTearDown(firstBackgroundController.dispose);
    addTearDown(secondBackgroundController.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Stack(
          children: <Widget>[
            _deepBackgroundScrollable(firstBackgroundController),
            _deepBackgroundScrollable(secondBackgroundController),
            const Align(
              alignment: Alignment.topLeft,
              child: Text(
                '1966',
                key: ValueKey<String>('background-1966'),
              ),
            ),
            Center(
              child: Builder(
                builder: (context) => ElevatedButton(
                  onPressed: () => showDatePicker(
                    context: context,
                    initialDate: DateTime(2000, 6, 15),
                    firstDate: DateTime(1900),
                    lastDate: DateTime(2026, 8, 1),
                    currentDate: DateTime(2026, 8, 1),
                  ),
                  child: const Text('Open picker'),
                ),
              ),
            ),
          ],
        ),
      ),
    );
    await tester.tap(find.text('Open picker'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('June 2000'));
    await tester.pumpAndSettle();

    final provider = FlutterScreenModelProvider(
      frameWaiter: (budget) => tester.pump(),
    );
    final before = await provider.querySelectors(
      ScreenObservationQuery(
        entries: const <ScreenObservationQueryEntry>[
          ScreenObservationQueryEntry(
            id: 'target-year',
            kind: ScreenObservationKind.text,
            value: '1966',
            match: ScreenObservationMatch.exact,
            normalizeWhitespace: false,
          ),
        ],
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );
    expect(before.projections.single.nodes, isEmpty);
    final result = await provider.scrollTo(
      const ScreenSelector(kind: ScreenSelectorKind.text, value: '1966'),
      ScreenScrollTerminalVisibility.presented,
      8,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.text, '1966');
    expect(result.matchedNodes.single.testTag, isNot('background-1966'));
    expect(result.matchedNodes.single.visible, isTrue);
    expect(result.scrollBudget.performedSwipes, inInclusiveRange(1, 8));
    expect(firstBackgroundController.offset, 0);
    expect(secondBackgroundController.offset, 0);

    Navigator.of(tester.element(find.byType(DatePickerDialog))).pop();
    await tester.pumpAndSettle();
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('scrollTo ignores a modal barrier retained in Offstage', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Stack(
          children: <Widget>[
            Text(
              'Active target',
              key: ValueKey<String>('active-route-target'),
            ),
            Offstage(
              offstage: true,
              child: SizedBox.expand(
                child: ModalBarrier(dismissible: false),
              ),
            ),
          ],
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
        value: 'active-route-target',
      ),
      ScreenScrollTerminalVisibility.presented,
      1,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.testTag, 'active-route-target');
    expect(result.scrollBudget.performedSwipes, 0);
  });

  testWidgets('outer dialog excludes a duplicate inside a nested Overlay', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Stack(
          key: const ValueKey<String>('nested-overlay-host'),
          children: <Widget>[
            Positioned.fill(
              child: Overlay(
                initialEntries: <OverlayEntry>[
                  OverlayEntry(
                    builder: (context) => const Align(
                      alignment: Alignment.topLeft,
                      child: Text(
                        'Overlay duplicate',
                        key: ValueKey<String>('nested-overlay-background'),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    final dialog = showDialog<void>(
      context: tester.element(
        find.byKey(const ValueKey<String>('nested-overlay-host')),
      ),
      builder: (context) => const AlertDialog(
        content: Text(
          'Overlay duplicate',
          key: ValueKey<String>('outer-dialog-target'),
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
            id: 'duplicate',
            kind: ScreenObservationKind.text,
            value: 'Overlay duplicate',
            match: ScreenObservationMatch.exact,
            normalizeWhitespace: false,
          ),
        ],
      ),
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );
    expect(before.projections.single.nodes, hasLength(1));
    expect(
      before.projections.single.nodes.single.testTag,
      'outer-dialog-target',
    );

    final result = await provider.scrollTo(
      const ScreenSelector(
        kind: ScreenSelectorKind.text,
        value: 'Overlay duplicate',
      ),
      ScreenScrollTerminalVisibility.presented,
      1,
      BridgeExecutionBudget.start(const Duration(seconds: 3)),
    );

    expect(result.stopReason, 'FOUND');
    expect(result.matchedNodes.single.testTag, 'outer-dialog-target');
    Navigator.of(tester.element(find.byType(AlertDialog))).pop();
    await tester.pumpAndSettle();
    await dialog;
  });
}

Widget _deepBackgroundScrollable(ScrollController controller) {
  Widget child = ListView.builder(
    controller: controller,
    itemCount: 500,
    itemBuilder: (context, index) => SizedBox(
      height: 80,
      child: Text('Background $index'),
    ),
  );
  for (var depth = 0; depth < 200; depth += 1) {
    child = Padding(padding: EdgeInsets.zero, child: child);
  }
  return child;
}
