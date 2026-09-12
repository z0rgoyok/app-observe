import 'dart:io';

import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

import '../support/application_network_binding_fixtures.dart';

void main() {
  group('ScenarioRunnerFlutterBootstrap', () {
    late HttpOverrides? originalOverrides;
    late HttpOverrides baseOverrides;
    ScenarioRunnerFlutterBootstrap? bootstrap;

    setUp(() {
      originalOverrides = HttpOverrides.current;
      baseOverrides = _DefaultHttpOverrides();
      HttpOverrides.global = baseOverrides;
    });

    tearDown(() async {
      await bootstrap?.uninstallForProcessTeardown();
      HttpOverrides.global = originalOverrides;
    });

    test('installs the reserved dart:io slot before application consumers', () {
      bootstrap = ScenarioRunnerFlutterBootstrap.installQuiesced(
        requiredApplicationConsumerIds: const <String>['api'],
      );
      bootstrap!.registerApplicationConsumer('api', _Consumer());

      final runtime = bootstrap!.createRuntime();

      expect(runtime.isStarted, isFalse);
      expect(bootstrap!.dartIoHttpBoundary.isAcceptingRequests, isFalse);
    });

    test(
      'runtime creation fails while a required application slot is absent',
      () {
        bootstrap = ScenarioRunnerFlutterBootstrap.installQuiesced(
          requiredApplicationConsumerIds: const <String>['api'],
        );

        expect(bootstrap!.createRuntime, throwsStateError);
      },
    );

    test('reserved consumer slot cannot be claimed by the application', () {
      bootstrap = ScenarioRunnerFlutterBootstrap.installQuiesced(
        requiredApplicationConsumerIds: const <String>[],
      );

      expect(
        () => bootstrap!.registerApplicationConsumer(
          ScenarioRunnerFlutterBootstrap.dartIoHttpConsumerId,
          _Consumer(),
        ),
        throwsArgumentError,
      );
    });

    test('runtime and registration are both single-use', () {
      bootstrap = ScenarioRunnerFlutterBootstrap.installQuiesced(
        requiredApplicationConsumerIds: const <String>['api'],
      );
      bootstrap!.registerApplicationConsumer('api', _Consumer());
      bootstrap!.createRuntime();

      expect(bootstrap!.createRuntime, throwsStateError);
      expect(
        () => bootstrap!.registerApplicationConsumer('api', _Consumer()),
        throwsStateError,
      );
    });

    test(
      'only explicit process teardown restores the previous override',
      () async {
        bootstrap = ScenarioRunnerFlutterBootstrap.installQuiesced(
          requiredApplicationConsumerIds: const <String>[],
        );
        final installed = HttpOverrides.current;
        final runtime = bootstrap!.createRuntime();

        await runtime.close();

        expect(HttpOverrides.current, same(installed));
        await bootstrap!.uninstallForProcessTeardown();
        expect(HttpOverrides.current, same(baseOverrides));
        bootstrap = null;
      },
    );
  });
}

final class _DefaultHttpOverrides extends HttpOverrides {}

final class _Consumer extends ImmediateTestNetworkBindingConsumer {
  _Consumer()
    : super(
        timing: const ApplicationNetworkBindingConsumerTiming(
          maxPreparationDuration: Duration(milliseconds: 10),
          maxCommitDuration: Duration(milliseconds: 10),
          maxCancellationDuration: Duration(milliseconds: 10),
          maxForceQuiesceDuration: Duration(milliseconds: 10),
        ),
      );
}
