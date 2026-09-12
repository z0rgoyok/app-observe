import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scenario_runner_flutter_embedded_bridge/src/infrastructure/flutter/flutter_active_route_index.dart';

void main() {
  testWidgets('presentation is evaluated only for route barriers', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(home: Text('Current route')),
    );

    final index = FlutterActiveRouteIndex();
    var presentationChecks = 0;
    bool isPresented(Element element) {
      presentationChecks += 1;
      return true;
    }

    index.observe(
      tester.element(find.text('Current route')),
      1,
      isPresented: isPresented,
    );
    expect(presentationChecks, 0);

    index.observe(
      tester.element(find.byType(ModalBarrier).first),
      2,
      isPresented: isPresented,
    );
    expect(presentationChecks, 1);
  });
}
