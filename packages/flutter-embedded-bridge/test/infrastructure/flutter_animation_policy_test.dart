import 'package:flutter/semantics.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';

void main() {
  tearDown(ScenarioRunnerFlutterAnimationPolicy.uninstallForProcessTeardown);

  testWidgets('isolated root exposes disabled animations to the whole app',
      (tester) async {
    ScenarioRunnerFlutterAnimationPolicy.installForIsolatedRun();

    bool? disableAnimations;
    bool? accessibleNavigation;
    await tester.pumpWidget(
      ScenarioRunnerFlutterAnimationPolicy.wrapIsolatedRoot(
        Builder(
          builder: (context) {
            final mediaQuery = MediaQuery.of(context);
            disableAnimations = mediaQuery.disableAnimations;
            accessibleNavigation = mediaQuery.accessibleNavigation;
            return const SizedBox.shrink();
          },
        ),
      ),
    );

    expect(disableAnimations, isTrue);
    expect(accessibleNavigation, isTrue);
    expect(SemanticsBinding.instance.disableAnimations, isTrue);
  });

  test('installation is idempotent and teardown restores debug override', () {
    debugSemanticsDisableAnimations = false;

    ScenarioRunnerFlutterAnimationPolicy.installForIsolatedRun();
    ScenarioRunnerFlutterAnimationPolicy.installForIsolatedRun();
    expect(debugSemanticsDisableAnimations, isTrue);

    ScenarioRunnerFlutterAnimationPolicy.uninstallForProcessTeardown();
    expect(debugSemanticsDisableAnimations, isFalse);
  });
}
