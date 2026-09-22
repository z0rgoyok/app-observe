import 'package:app_observe_flutter/app_observe_flutter.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'no-op жизненный цикл сохраняет приложение без идентификатора прогона',
    () async {
      const AppObserveFlutterHarness harness = NoopAppObserveFlutterHarness();
      const child = SizedBox(key: ValueKey<String>('product-root'));

      await harness.start();

      expect(harness.wrapApplication(child), same(child));
      await expectLater(
        harness.waitUntilRunActivated(),
        throwsA(
          isA<AppObserveBridgeUnavailableException>().having(
            (error) => error.operation,
            'operation',
            'waitUntilRunActivated',
          ),
        ),
      );
      await harness.dispose();
      await harness.dispose();
    },
  );

  test('контур запуска освобождается без порта и ожидания bridge', () async {
    final bootstrap = AppObserveFlutterBootstrap.installQuiesced(
      requiredApplicationConsumerIds: const <String>[],
    );
    final runtime = bootstrap.createRuntime();

    await runtime.start();

    expect(runtime.isStarted, isTrue);
    expect(runtime.port, isNull);
    const child = SizedBox(key: ValueKey<String>('canonical-product-root'));
    AppObserveFlutterAnimationPolicy.installForIsolatedRun();
    expect(
      AppObserveFlutterAnimationPolicy.wrapIsolatedRoot(child),
      same(child),
    );
    await expectLater(
      runtime.waitUntilRunActivated(),
      throwsA(isA<AppObserveBridgeUnavailableException>()),
    );
    await runtime.dispose();
    await runtime.dispose();
    await bootstrap.dispose();
    await bootstrap.dispose();
    AppObserveFlutterAnimationPolicy.uninstallForProcessTeardown();
    AppObserveFlutterAnimationPolicy.uninstallForProcessTeardown();
  });

  test('совместимый жизненный цикл сохраняет сигнатуры app-обвязки', () async {
    final bootstrap = ScenarioRunnerFlutterBootstrap.installQuiesced(
      requiredApplicationConsumerIds: const <String>[],
    );
    final runtime = bootstrap.createRuntime();
    const child = SizedBox(key: ValueKey<String>('legacy-product-root'));

    await ScenarioRunnerFlutterAttachHost.startIfEnabled();
    ScenarioRunnerFlutterAnimationPolicy.installForIsolatedRun();
    await runtime.start();

    expect(AppObserveFlutterAttachHost.isEnabled, isFalse);
    expect(AppObserveFlutterAttachHost.isRunIsolationRequested, isFalse);
    expect(ScenarioRunnerFlutterAttachHost.isEnabled, isFalse);
    expect(ScenarioRunnerFlutterAttachHost.isRunIsolationRequested, isFalse);
    expect(runtime.port, isNull);
    expect(
      ScenarioRunnerFlutterAnimationPolicy.wrapIsolatedRoot(child),
      same(child),
    );
    await expectLater(
      runtime.waitUntilRunActivated(),
      throwsA(isA<AppObserveBridgeUnavailableException>()),
    );
    await runtime.close();
    await runtime.close();
    await bootstrap.uninstallForProcessTeardown();
    await bootstrap.uninstallForProcessTeardown();
    ScenarioRunnerFlutterAnimationPolicy.uninstallForProcessTeardown();
    ScenarioRunnerFlutterAnimationPolicy.uninstallForProcessTeardown();
  });
}
