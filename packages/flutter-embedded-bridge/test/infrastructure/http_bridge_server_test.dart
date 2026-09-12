import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:scenario_runner_flutter_embedded_bridge/src/infrastructure/http/bridge_response_writer.dart';
import 'package:test/test.dart';

import '../support/application_network_binding_fixtures.dart';
import '../support/bounded_wait.dart';

void main() {
  late ScenarioRunnerFlutterBridge bridge;
  late Uri baseUri;
  late _FakeProvider provider;
  late _FakeMonotonicClock clock;

  setUp(() async {
    provider = _FakeProvider();
    clock = _FakeMonotonicClock();
    final result = await startScenarioRunnerFlutterBridge(
      config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
      provider: provider,
      releaseModeOverride: false,
      monotonicClockOverride: clock.call,
    );
    bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
    baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');
  });

  tearDown(() async {
    await bridge.close();
  });

  test('POST health returns contract fields', () async {
    final response = await _post(baseUri.resolve('/health'));

    expect(response.statusCode, 200);
    expect(response.body['backend'], bridgeBackend);
    expect(
      response.body['failureCategories'],
      contains(BridgeFailureCategory.operationTimeout),
    );
  });

  test('network binding rejects fields outside the current wire shape',
      () async {
    final response = await _postRaw(
      baseUri.resolve('/runtime-network/status'),
      <String, Object?>{
        'timeoutMs': 3000,
        'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
        'legacyField': true,
      },
    );

    expect(response.statusCode, 400);
    expect(
      (response.body['error'] as Map<String, Object?>)['message'],
      contains('current bridge wire shape'),
    );
  });

  test(
    'start barrier releases only after the exact network binding is bound',
    () async {
      await bridge.close();
      final registry = ApplicationNetworkBindingConsumerRegistry(
        requiredConsumerIds: const <String>['http'],
      )..register('http', _ImmediateNetworkBindingConsumer());
      registry.sealRegistration();
      final network = ApplicationNetworkBindingController(registry: registry);
      final startBarrier = ApplicationStartBarrierController();
      final result = await startScenarioRunnerFlutterBridge(
        config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
        provider: provider,
        networkBindingController: network,
        startBarrierController: startBarrier,
        releaseModeOverride: false,
        monotonicClockOverride: clock.call,
      );
      bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
      baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');
      final activationPayload = <String, Object?>{
        'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
        'baselineId': 'authenticated-user',
        'adapterId': 'ios-simulator',
        'mappingDigest': ''.padRight(64, 'a'),
      };

      final health = await _post(baseUri.resolve('/health'));
      final beforeBinding = await _postRaw(
        baseUri.resolve('/runtime-start-barrier/activate'),
        activationPayload,
      );
      expect(
        health.body['capabilities'],
        contains(applicationStartBarrierCapability),
      );
      expect(beforeBinding.statusCode, 409);
      expect(startBarrier.isActivated, isFalse);

      final quiesced = await _registerAndQuiesce(baseUri, bridge);
      final bound = await _postRaw(
        baseUri.resolve('/runtime-network/bind'),
        _bindPayload(bridge, quiesced),
      );
      expect(bound.statusCode, 200);

      final activated = await _postRaw(
        baseUri.resolve('/runtime-start-barrier/activate'),
        activationPayload,
      );
      expect(activated.statusCode, 200);
      expect(activated.body['state'], 'activated');
      expect(
        (activated.body['activation'] as Map<String, Object?>)['baselineId'],
        'authenticated-user',
      );
      await startBarrier.waitUntilActivated().timeout(
            const Duration(milliseconds: 100),
          );
    },
  );

  test(
    'network capability and mutations fail closed before consumer seal',
    () async {
      await bridge.close();
      final registry = ApplicationNetworkBindingConsumerRegistry(
        requiredConsumerIds: const <String>['http'],
      );
      final controller = ApplicationNetworkBindingController(
        registry: registry,
      );
      final result = await startScenarioRunnerFlutterBridge(
        config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
        provider: provider,
        networkBindingController: controller,
        releaseModeOverride: false,
        monotonicClockOverride: clock.call,
      );
      bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
      baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');

      final health = await _post(baseUri.resolve('/health'));
      final quiesce = await _postRaw(
        baseUri.resolve('/runtime-network/quiesce'),
        <String, Object?>{
          'timeoutMs': 3000,
          'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
          'authority': <String, Object?>{
            'runId': 'run-1',
            'bindingId': 'binding-1',
            'proxyInstanceId': 'proxy-1',
          },
          'targetLocalFencingEpoch': 1,
          'expectedRouteRevision': 0,
        },
      );

      expect(
        health.body['capabilities'],
        isNot(contains(applicationNetworkBindingCapability)),
      );
      expect(
        (health.body['networkBinding'] as Map<String, Object?>)['ready'],
        isFalse,
      );
      expect(
        (health.body['networkBinding']
            as Map<String, Object?>)['maxSerializedMutationMs'],
        isNull,
      );
      expect(quiesce.statusCode, 503);
      expect(
        (quiesce.body['error'] as Map<String, Object?>)['category'],
        BridgeFailureCategory.networkBindingNotReady,
      );

      registry
        ..register('http', _ImmediateNetworkBindingConsumer())
        ..sealRegistration();
      final readyHealth = await _post(baseUri.resolve('/health'));
      expect(
        (readyHealth.body['networkBinding']
            as Map<String, Object?>)['maxSerializedMutationMs'],
        1125,
      );
    },
  );

  test(
    'health rounds a sub-millisecond complete mutation bound upward',
    () async {
      await bridge.close();
      final registry = ApplicationNetworkBindingConsumerRegistry(
        requiredConsumerIds: const <String>['http'],
      )..register('http', _SubMillisecondNetworkBindingConsumer());
      registry.sealRegistration();
      final controller = ApplicationNetworkBindingController(
        registry: registry,
      );
      final result = await startScenarioRunnerFlutterBridge(
        config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
        provider: provider,
        networkBindingController: controller,
        releaseModeOverride: false,
        monotonicClockOverride: clock.call,
      );
      bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
      baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');

      final health = await _post(baseUri.resolve('/health'));

      expect(
        (health.body['networkBinding']
            as Map<String, Object?>)['maxSerializedMutationMs'],
        1,
      );
    },
  );

  test('network renewal is independent from a long UI operation', () async {
    await bridge.close();
    final registry = ApplicationNetworkBindingConsumerRegistry(
      requiredConsumerIds: const <String>['http'],
    )..register('http', _ImmediateNetworkBindingConsumer());
    registry.sealRegistration();
    final controller = ApplicationNetworkBindingController(registry: registry);
    final result = await startScenarioRunnerFlutterBridge(
      config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
      provider: provider,
      networkBindingController: controller,
      releaseModeOverride: false,
      monotonicClockOverride: clock.call,
    );
    bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
    baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');
    final authority = <String, Object?>{
      'runId': 'run-1',
      'bindingId': 'binding-1',
      'proxyInstanceId': 'proxy-1',
    };
    final registered = await _postRaw(
      baseUri.resolve('/runtime-network/register'),
      <String, Object?>{
        'timeoutMs': 3000,
        'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
        'authority': authority,
        'ttlMs': 20000,
      },
    );
    final providerStarted = Completer<void>();
    final providerRelease = Completer<void>();
    provider.awaitIdleOverride = (_) {
      providerStarted.complete();
      return providerRelease.future;
    };
    final uiOperation = _post(baseUri.resolve('/await-idle'), <String, Object?>{
      'timeoutMs': 10000,
    });
    await providerStarted.future;

    final renewed = await _postRaw(
      baseUri.resolve('/runtime-network/renew'),
      <String, Object?>{
        'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
        'authority': authority,
        'targetLocalFencingEpoch':
            registered.body['targetLocalFencingEpoch']! as int,
        'ttlMs': 20000,
        'timeoutMs': 1000,
      },
    ).timeout(const Duration(seconds: 1));

    expect(renewed.statusCode, 200);
    expect(renewed.body['operation'], 'renew');
    providerRelease.complete();
    expect((await uiOperation).statusCode, 200);
  });

  test(
    'shutdown drains admitted lanes and fences later control mutations',
    () async {
      await bridge.close();
      final consumer = _BlockingNetworkBindingConsumer();
      final registry = ApplicationNetworkBindingConsumerRegistry(
        requiredConsumerIds: const <String>['http'],
      )..register('http', consumer);
      registry.sealRegistration();
      final controller = ApplicationNetworkBindingController(
        registry: registry,
        clock: clock.call,
      );
      final result = await startScenarioRunnerFlutterBridge(
        config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
        provider: provider,
        networkBindingController: controller,
        releaseModeOverride: false,
        monotonicClockOverride: clock.call,
      );
      bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
      baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');
      final state = await _registerAndQuiesce(baseUri, bridge);
      final binding = _postRaw(
        baseUri.resolve('/runtime-network/bind'),
        _bindPayload(bridge, state),
      );
      await consumer.bindStarted.future;

      var shutdownCompleted = false;
      final shutdown = _postRaw(baseUri.resolve('/shutdown'), <String, Object?>{
        'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
        'timeoutMs': 10000,
      }).whenComplete(() => shutdownCompleted = true);
      await bridge.shutdownControlDrainQueuedForTest;
      final fencedRenewal =
          _postRaw(baseUri.resolve('/runtime-network/renew'), <String, Object?>{
        'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
        'authority': _networkBindingAuthority,
        'targetLocalFencingEpoch': state.targetLocalFencingEpoch,
        'ttlMs': 30000,
        'timeoutMs': 10000,
      });
      await Future<void>.delayed(const Duration(milliseconds: 20));

      expect(shutdownCompleted, isFalse);
      expect(consumer.bindCommits, 0);
      consumer.completeBind();

      final bindingResponse = await binding;
      final shutdownResponse = await shutdown;
      final fencedResponse = await fencedRenewal;
      final finalStatus = await controller.status();
      expect(bindingResponse.statusCode, 200);
      expect(consumer.bindCommits, 1);
      expect(shutdownResponse.statusCode, 200);
      expect(shutdownResponse.body['status'], 'shutdownRequested');
      expect(fencedResponse.statusCode, 503);
      expect(finalStatus['state'], 'terminated');
      expect(finalStatus['leaseRevision'], state.leaseRevision);
    },
  );

  test(
    'failed terminalization rejects shutdown success and remains retryable',
    () async {
      await bridge.close();
      final consumer = _FlakyTerminalNetworkBindingConsumer();
      final registry = ApplicationNetworkBindingConsumerRegistry(
        requiredConsumerIds: const <String>['http'],
      )..register('http', consumer);
      registry.sealRegistration();
      final controller = ApplicationNetworkBindingController(
        registry: registry,
        clock: clock.call,
      );
      var closedNotifications = 0;
      final result = await startScenarioRunnerFlutterBridge(
        config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
        provider: provider,
        networkBindingController: controller,
        onClosed: (_) => closedNotifications += 1,
        releaseModeOverride: false,
        monotonicClockOverride: clock.call,
      );
      bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
      baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');
      final shutdownPayload = <String, Object?>{
        'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
        'timeoutMs': 10000,
      };

      final failed = await _postRaw(
        baseUri.resolve('/shutdown'),
        shutdownPayload,
      );
      final failedStatus = await _postRaw(
        baseUri.resolve('/runtime-network/status'),
        <String, Object?>{
          'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
          'timeoutMs': 10000,
        },
      );
      final rejectedProductRequest =
          await _postRaw(baseUri.resolve('/observe'), <String, Object?>{
        'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
        'selectors': <Object?>[],
        'timeoutMs': 10000,
      });

      expect(failed.statusCode, 409);
      expect(failedStatus.statusCode, 200);
      expect(failedStatus.body['state'], 'terminalizationFailed');
      expect(rejectedProductRequest.statusCode, 503);
      expect(closedNotifications, 0);
      expect(consumer.forceQuiesceCalls, 1);

      consumer.failForceQuiesce = false;
      final recovered = await _postRaw(
        baseUri.resolve('/shutdown'),
        shutdownPayload,
      );

      expect(recovered.statusCode, 200);
      expect(consumer.forceQuiesceCalls, 2);
      await _waitUntil(() => closedNotifications == 1);
      expect((await controller.status())['state'], 'terminated');
    },
  );

  test(
    'maximum published mutation bound leaves time to return its receipt',
    () async {
      await bridge.close();
      final consumer = _BlockingNetworkBindingConsumer(
        timing: const ApplicationNetworkBindingConsumerTiming(
          maxPreparationDuration: Duration(seconds: 7),
          maxCommitDuration: Duration(milliseconds: 250),
          maxCancellationDuration: Duration(milliseconds: 250),
          maxForceQuiesceDuration: Duration(milliseconds: 500),
        ),
      );
      final registry = ApplicationNetworkBindingConsumerRegistry(
        requiredConsumerIds: const <String>['http'],
      )..register('http', consumer);
      registry.sealRegistration();
      final controller = ApplicationNetworkBindingController(
        registry: registry,
        clock: clock.call,
      );
      final result = await startScenarioRunnerFlutterBridge(
        config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
        provider: provider,
        networkBindingController: controller,
        releaseModeOverride: false,
        monotonicClockOverride: clock.call,
      );
      bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
      baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');
      final health = await _post(baseUri.resolve('/health'));
      final state = await _registerAndQuiesce(baseUri, bridge);
      final binding = _postRaw(
        baseUri.resolve('/runtime-network/bind'),
        _bindPayload(bridge, state),
      );
      await consumer.bindStarted.future;

      clock.advance(
        ApplicationNetworkBindingTimingPolicy.maximumSerializedMutationDuration,
      );
      consumer.completeBind();

      final response = await binding;
      expect(
        (health.body['networkBinding']
            as Map<String, Object?>)['maxSerializedMutationMs'],
        8000,
      );
      expect(response.statusCode, 200);
      expect(response.body['state'], 'bound');
      expect(response.body['operation'], 'bind');
      expect(consumer.bindCommits, 1);
    },
  );

  test(
    'expired shutdown response rolls lifecycle back instead of stranding closing',
    () async {
      await bridge.close();
      final result = await startScenarioRunnerFlutterBridge(
        config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
        provider: provider,
        releaseModeOverride: false,
        monotonicClockOverride: clock.call,
        shutdownLifecycleCommittedOverride: () {
          clock.advance(const Duration(seconds: 10));
        },
      );
      bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
      baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');

      Object? shutdownFailure;
      try {
        await _postRaw(baseUri.resolve('/shutdown'), <String, Object?>{
          'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
          'timeoutMs': 10000,
        });
      } catch (error) {
        shutdownFailure = error;
      }
      final health = await _post(baseUri.resolve('/health'));

      expect(shutdownFailure, isNotNull);
      expect(health.statusCode, 200);
      expect(health.body['processHealth'], 'ready');
    },
  );

  test('unsupported method and path return protocol errors', () async {
    final getResponse = await HttpClient()
        .getUrl(baseUri.resolve('/health'))
        .then((request) => request.close());
    expect(getResponse.statusCode, 405);

    final missingResponse = await _post(baseUri.resolve('/missing'));
    expect(missingResponse.statusCode, 404);
    expect(
      (missingResponse.body['error'] as Map)['category'],
      BridgeFailureCategory.protocolError,
    );
  });

  test(
    'observe, snapshot, tap, scroll and shutdown endpoints respond with JSON',
    () async {
      final observe = await _post(
        baseUri.resolve('/observe'),
        _queryBody(value: 'target'),
      );
      final snapshot = await _post(baseUri.resolve('/snapshot'));
      final tap = await _post(
        baseUri.resolve('/tap-selector'),
        <String, Object?>{
          'selector': <String, Object?>{'kind': 'testTag', 'value': 'target'},
        },
      );
      final scroll = await _post(
        baseUri.resolve('/scroll-to-selector'),
        <String, Object?>{
          'progressTimeoutMs': 3000,
          'selector': <String, Object?>{'kind': 'testTag', 'value': 'target'},
          'visibility': <String, Object?>{'kind': 'presented'},
          'gestureCap': 8,
        },
      );
      final shutdown = await _post(baseUri.resolve('/shutdown'));

      expect(observe.body['projections'], isA<List<Object?>>());
      expect(observe.body, isNot(contains('proofSnapshot')));
      expect(snapshot.body['snapshot'], isA<Map<String, Object?>>());
      expect(tap.body['status'], 'success');
      expect(scroll.body['stopReason'], 'FOUND');
      expect(scroll.body['scrollBudget'], <String, Object?>{
        'requestedGestureCap': 8,
        'appliedGestureCap': 8,
        'performedSwipes': 0,
      });
      expect(shutdown.body['status'], 'shutdownRequested');
    },
  );

  test(
    'observe returns selector projection only for an explicit selector',
    () async {
      final response = await _post(
        baseUri.resolve('/observe'),
        _queryBody(value: 'target'),
      );

      expect(response.statusCode, 200);
      final projection =
          (response.body['projections'] as List<Object?>).single as Map;
      expect(projection['matchedCount'], 1);
      expect(projection['nodes'], isA<List<Object?>>());
    },
  );

  test(
    'observe returns an empty projection for a selector without matches',
    () async {
      final response = await _post(
        baseUri.resolve('/observe'),
        _queryBody(value: 'missing'),
      );

      expect(response.statusCode, 200);
      final projection =
          (response.body['projections'] as List<Object?>).single as Map;
      expect(projection['matchedCount'], 0);
      expect(projection['nodes'], isEmpty);
    },
  );

  test('scroll rejects obsolete maxSwipes payload', () async {
    final response = await _post(
      baseUri.resolve('/scroll-to-selector'),
      _scrollBody()..['maxSwipes'] = 8,
    );

    expect(response.statusCode, 400);
    expect(
      (response.body['error'] as Map<String, Object?>)['category'],
      BridgeFailureCategory.protocolError,
    );
    expect(provider.scrollTimeouts, isEmpty);
  });

  test('scroll requires a semantic progress timeout', () async {
    final response = await _post(
      baseUri.resolve('/scroll-to-selector'),
      _scrollBody()..remove('progressTimeoutMs'),
    );

    expect(response.statusCode, 400);
    expect(
      (response.body['error'] as Map<String, Object?>)['category'],
      BridgeFailureCategory.protocolError,
    );
    expect(provider.scrollTimeouts, isEmpty);
  });

  test('scroll gives the provider its semantic progress window', () async {
    final response = await _post(
      baseUri.resolve('/scroll-to-selector'),
      _scrollBody(timeoutMs: 1000, progressTimeoutMs: 50),
    );

    expect(response.statusCode, 200);
    expect(provider.scrollTimeouts, <Duration>[
      const Duration(milliseconds: 50),
    ]);
  });

  test('scroll rejects missing and unknown operation visibility', () async {
    final missing = await _postRaw(
      baseUri.resolve('/scroll-to-selector'),
      _scrollBody()..remove('visibility'),
    );
    final unknown = await _postRaw(
      baseUri.resolve('/scroll-to-selector'),
      _scrollBody(visibility: 'legacy'),
    );

    expect(missing.statusCode, 400);
    expect(unknown.statusCode, 400);
    expect(provider.scrollTimeouts, isEmpty);
  });

  test(
    'full interaction-safe scroll fails before Flutter provider mutation',
    () async {
      final response = await _post(
        baseUri.resolve('/scroll-to-selector'),
        _scrollBody(visibility: 'fullInteractionSafe'),
      );

      expect(response.statusCode, 409);
      expect(
        (response.body['error'] as Map<String, Object?>)['category'],
        BridgeFailureCategory.actionUnavailable,
      );
      expect(provider.scrollTimeouts, isEmpty);
    },
  );

  test(
    'stale bridge identity is rejected before selector mutation reaches provider',
    () async {
      final response = await _postRaw(
        baseUri.resolve('/tap-selector'),
        _tapBody(
          timeoutMs: 100,
          expectedBridgeInstanceId: '00000000000000000000000000000000',
        ),
      );

      expect(response.statusCode, 409);
      expect(
        (response.body['error'] as Map<String, Object?>)['category'],
        BridgeFailureCategory.bridgeInstanceMismatch,
      );
      expect(response.body['bridgeInstanceId'], bridge.bridgeInstanceIdForTest);
      expect(provider.tapTimeouts, isEmpty);
    },
  );

  test('timed endpoints use their 3000ms defaults', () async {
    final awaitIdle = await _post(baseUri.resolve('/await-idle'));
    final observe = await _post(
      baseUri.resolve('/observe'),
      _queryBody(value: 'target'),
    );
    final tap = await _post(baseUri.resolve('/tap-selector'), <String, Object?>{
      ..._tapBody(),
    });
    final scroll = await _post(
      baseUri.resolve('/scroll-to-selector'),
      _scrollBody(),
    );

    expect(awaitIdle.statusCode, 200);
    expect(observe.statusCode, 200);
    expect(tap.statusCode, 200);
    expect(scroll.statusCode, 200);
    expect(provider.idleTimeouts, <Duration>[
      const Duration(milliseconds: 2900),
    ]);
    expect(provider.queryTimeouts, <Duration>[
      const Duration(milliseconds: 2900),
    ]);
    expect(provider.tapTimeouts, <Duration>[
      const Duration(milliseconds: 2900),
    ]);
    expect(provider.scrollTimeouts, <Duration>[
      const Duration(milliseconds: 2900),
    ]);
  });

  test('valid timeout is forwarded to the provider', () async {
    final response = await _post(
      baseUri.resolve('/tap-selector'),
      _tapBody(timeoutMs: 1730),
    );

    expect(response.statusCode, 200);
    expect(provider.tapTimeouts, <Duration>[
      const Duration(milliseconds: 1630),
    ]);
  });

  test('set-text-selector owns focus and controller synchronization', () async {
    final response = await _post(
      baseUri.resolve('/set-text-selector'),
      <String, Object?>{
        ..._tapBody(timeoutMs: 3000),
        'text': 'pots.push.recipient@proclever.test',
      },
    );

    expect(response.statusCode, 200);
    expect(response.body['status'], 'success');
    expect(provider.screenText, 'pots.push.recipient@proclever.test');
    expect(provider.tapTimeouts, hasLength(2));
  });

  test('explicit long product timeout is accepted', () async {
    final response = await _post(
      baseUri.resolve('/await-idle'),
      <String, Object?>{'timeoutMs': 10000},
    );

    expect(response.statusCode, 200);
    expect(provider.idleTimeouts, <Duration>[
      const Duration(milliseconds: 9900),
    ]);
  });

  test(
    'keep-alive idle timeout does not interrupt an active provider',
    () async {
      await bridge.close();
      provider.awaitIdleOverride = (_) async {
        await Future<void>.delayed(const Duration(milliseconds: 50));
      };
      final result = await startScenarioRunnerFlutterBridge(
        config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
        provider: provider,
        releaseModeOverride: false,
        transportIdleTimeoutOverride: const Duration(milliseconds: 20),
      );
      bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
      baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');

      final response = await _post(
        baseUri.resolve('/await-idle'),
        <String, Object?>{'timeoutMs': 200},
      );

      expect(response.statusCode, 200);
    },
  );

  test(
    'run-scoped bridge keeps an idle client connection beyond endpoint budget',
    () async {
      expect(bridge.transportIdleTimeoutForTest, isNull);
      final client = HttpClient();
      try {
        final first = await _postRawWithClient(
          client,
          baseUri.resolve('/health'),
          const <String, Object?>{},
        );
        expect(first.statusCode, 200);

        await Future<void>.delayed(const Duration(milliseconds: 3100));

        final second = await _postRawWithClient(
          client,
          baseUri.resolve('/health'),
          const <String, Object?>{},
        );
        expect(second.statusCode, 200);
      } finally {
        client.close(force: true);
      }
    },
  );

  test('zero and negative timeouts are rejected', () async {
    for (final timeoutMs in <int>[0, -1]) {
      final response = await _post(
        baseUri.resolve('/await-idle'),
        <String, Object?>{'timeoutMs': timeoutMs},
      );

      expect(response.statusCode, 400, reason: 'timeoutMs=$timeoutMs');
      expect(
        (response.body['error'] as Map<String, Object?>)['category'],
        BridgeFailureCategory.protocolError,
      );
      expect(
        (response.body['error'] as Map<String, Object?>)['message'],
        contains('timer capacity'),
      );
    }
  });

  test('non integer timeout is rejected instead of using a default', () async {
    final response = await _post(
      baseUri.resolve('/await-idle'),
      <String, Object?>{'timeoutMs': 1.5},
    );

    expect(response.statusCode, 400);
    expect(
      (response.body['error'] as Map<String, Object?>)['message'],
      contains('must be integer'),
    );
  });

  test('operation timeout starts after request body admission', () async {
    final response = await _postAfterAdmissionElapsed(
      baseUri.resolve('/tap-selector'),
      _tapBody(timeoutMs: 50),
      clock,
      const Duration(milliseconds: 51),
      expectedBridgeInstanceId: bridge.bridgeInstanceIdForTest,
    );

    expect(response.statusCode, 200);
    expect(provider.tapTimeouts, <Duration>[const Duration(milliseconds: 45)]);
  });

  test(
    'outer reserve carries a body-read timeout response before 3000ms',
    () async {
      final response = await _postAfterAdmissionElapsed(
        baseUri.resolve('/tap-selector'),
        _tapBody(timeoutMs: 3000),
        clock,
        const Duration(milliseconds: 2901),
        waitForBodyRead: true,
        expectedBridgeInstanceId: bridge.bridgeInstanceIdForTest,
      );

      expect(response.statusCode, 409);
      expect(
        (response.body['error'] as Map<String, Object?>)['category'],
        BridgeFailureCategory.operationTimeout,
      );
      expect(provider.tapTimeouts, isEmpty);
    },
  );

  test(
    'observe queries semantics without an implicit awaitIdle phase',
    () async {
      var awaitIdleCalled = false;
      provider.afterAwaitIdle = () {
        awaitIdleCalled = true;
      };

      final response = await _post(
        baseUri.resolve('/observe'),
        <String, Object?>{..._queryBody(value: 'target'), 'timeoutMs': 50},
      );

      expect(response.statusCode, 200);
      expect(awaitIdleCalled, isFalse);
      expect(provider.idleTimeouts, isEmpty);
      expect(provider.queryTimeouts, <Duration>[
        const Duration(milliseconds: 45),
      ]);
      expect(provider.screenModelCalls, 0);
    },
  );

  test('host bounds provider future that ignores cooperative budget', () async {
    final never = Completer<void>();
    provider.awaitIdleOverride = (_) => never.future;
    final stopwatch = Stopwatch()..start();

    final response = await _post(
      baseUri.resolve('/await-idle'),
      <String, Object?>{'timeoutMs': 50},
    );

    expect(response.statusCode, 409);
    expect(
      (response.body['error'] as Map<String, Object?>)['category'],
      BridgeFailureCategory.operationTimeout,
    );
    expect(stopwatch.elapsed, lessThan(const Duration(seconds: 1)));
  });

  test(
    'transport closes an idle pre-parse connection inside its bound',
    () async {
      await bridge.close();
      final result = await startScenarioRunnerFlutterBridge(
        config: const ScenarioRunnerFlutterBridgeConfig(port: 0),
        provider: provider,
        releaseModeOverride: false,
        monotonicClockOverride: clock.call,
        transportIdleTimeoutOverride: const Duration(milliseconds: 50),
      );
      bridge = (result as ScenarioRunnerFlutterBridgeStarted).bridge;
      baseUri = Uri.parse('http://127.0.0.1:${bridge.port}');
      final socket = await Socket.connect(baseUri.host, baseUri.port);
      final stopwatch = Stopwatch()..start();
      socket.write('POST /health HTTP/1.1\r\nHost: ${baseUri.host}\r\n');
      await socket.flush();

      await socket.drain<void>().timeout(const Duration(seconds: 1));

      expect(stopwatch.elapsed, lessThan(const Duration(seconds: 1)));
    },
  );

  test(
    'oversized screen model is replaced by a bounded error response',
    () async {
      provider.screenText = 'x' * (BridgeResponseWriter.maximumBodyBytes + 1);

      final response = await _post(baseUri.resolve('/snapshot'));

      expect(response.statusCode, 500);
      expect(
        (response.body['error'] as Map<String, Object?>)['category'],
        BridgeFailureCategory.bridgeInternalError,
      );
      expect(
        (response.body['error'] as Map<String, Object?>)['message'],
        contains('${BridgeResponseWriter.maximumBodyBytes}'),
      );
    },
  );

  test(
    'deep screen model is rejected before recursive JSON projection',
    () async {
      provider.modelOverride = _deepModel(257);

      final response = await _post(baseUri.resolve('/snapshot'));

      expect(response.statusCode, 500);
      expect(
        (response.body['error'] as Map<String, Object?>)['category'],
        BridgeFailureCategory.bridgeInternalError,
      );
      expect(
        (response.body['error'] as Map<String, Object?>)['message'],
        contains('screen model depth'),
      );
    },
  );

  test(
    'serialized screen model owns its 512 KiB boundary before response write',
    () async {
      provider.modelOverride = _serializedOversizedModel();

      final response = await _post(baseUri.resolve('/snapshot'));

      expect(response.statusCode, 500);
      final error = response.body['error'] as Map<String, Object?>;
      expect(
        (error['parameters'] as Map<String, Object?>)['payloadPolicyReason'],
        'serialized-screen-model-bytes',
      );
    },
  );

  test(
    'bounded action proof succeeds when provider snapshot exceeds node limit',
    () async {
      provider.modelOverride = _wideModel(2050);

      final tap = await _post(
        baseUri.resolve('/tap-selector'),
        <String, Object?>{
          'selector': <String, Object?>{'kind': 'testTag', 'value': 'target'},
        },
      );
      final snapshot = await _post(baseUri.resolve('/snapshot'));

      expect(tap.statusCode, 200);
      expect(jsonEncode(tap.body).length, lessThan(1024 * 1024));
      final proof = tap.body['proofSnapshot'] as Map<String, Object?>;
      final root = proof['root'] as Map<String, Object?>;
      expect(root['testTag'], 'target');
      expect(root['children'], isEmpty);
      expect(snapshot.statusCode, 500);
      expect(
        (snapshot.body['error'] as Map<String, Object?>)['message'],
        contains('screen model node count'),
      );
    },
  );
}

Future<_JsonResponse> _post(
  Uri uri, [
  Map<String, Object?> body = const <String, Object?>{},
]) async {
  final boundBody = await _bodyWithExpectedBridgeInstanceId(uri, body);
  return _postRaw(uri, boundBody);
}

Map<String, Object?> _queryBody({required String value}) {
  return <String, Object?>{
    'queries': <Object?>[
      <String, Object?>{
        'id': 'target',
        'kind': 'testTag',
        'value': value,
        'match': 'exact',
        'normalizeWhitespace': false,
      },
    ],
  };
}

Map<String, Object?> _tapBody({
  int? timeoutMs,
  String? expectedBridgeInstanceId,
}) =>
    <String, Object?>{
      if (timeoutMs != null) 'timeoutMs': timeoutMs,
      if (expectedBridgeInstanceId != null)
        'expectedBridgeInstanceId': expectedBridgeInstanceId,
      'selector': <String, Object?>{'kind': 'testTag', 'value': 'target'},
    };

Map<String, Object?> _scrollBody({
  int? timeoutMs,
  int progressTimeoutMs = 3000,
  String visibility = 'presented',
}) =>
    <String, Object?>{
      if (timeoutMs != null) 'timeoutMs': timeoutMs,
      'progressTimeoutMs': progressTimeoutMs,
      'selector': <String, Object?>{'kind': 'testTag', 'value': 'target'},
      'visibility': <String, Object?>{'kind': visibility},
      'gestureCap': 8,
    };

Future<_JsonResponse> _postRaw(Uri uri, Map<String, Object?> body) async {
  final request = await HttpClient().postUrl(uri);
  request.headers.contentType = ContentType.json;
  request.write(jsonEncode(body));
  final response = await request.close();
  final text = await utf8.decoder.bind(response).join();
  return _JsonResponse(
    response.statusCode,
    jsonDecode(text) as Map<String, Object?>,
  );
}

Future<_JsonResponse> _postRawWithClient(
  HttpClient client,
  Uri uri,
  Map<String, Object?> body,
) async {
  final request = await client.postUrl(uri);
  request.headers.contentType = ContentType.json;
  request.write(jsonEncode(body));
  final response = await request.close();
  final text = await utf8.decoder.bind(response).join();
  return _JsonResponse(
    response.statusCode,
    jsonDecode(text) as Map<String, Object?>,
  );
}

Future<void> _waitUntil(bool Function() predicate) async {
  await waitUntilTestCondition(
    predicate,
    failureMessage: 'bridge terminal callback was not observed',
  );
}

const _networkBindingAuthority = <String, Object?>{
  'runId': 'run-1',
  'bindingId': 'binding-1',
  'proxyInstanceId': 'proxy-1',
};

final class _NetworkBindingHttpState {
  const _NetworkBindingHttpState({
    required this.targetLocalFencingEpoch,
    required this.routeRevision,
    required this.leaseRevision,
  });

  final int targetLocalFencingEpoch;
  final int routeRevision;
  final int leaseRevision;
}

Future<_NetworkBindingHttpState> _registerAndQuiesce(
  Uri baseUri,
  ScenarioRunnerFlutterBridge bridge,
) async {
  final registered = await _postRaw(
    baseUri.resolve('/runtime-network/register'),
    <String, Object?>{
      'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
      'authority': _networkBindingAuthority,
      'ttlMs': 30000,
      'timeoutMs': 10000,
    },
  );
  final quiesced = await _postRaw(
    baseUri.resolve('/runtime-network/quiesce'),
    <String, Object?>{
      'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
      'authority': _networkBindingAuthority,
      'targetLocalFencingEpoch':
          registered.body['targetLocalFencingEpoch']! as int,
      'expectedRouteRevision': registered.body['routeRevision']! as int,
      'timeoutMs': 10000,
    },
  );
  expect(registered.statusCode, 200);
  expect(quiesced.statusCode, 200);
  return _NetworkBindingHttpState(
    targetLocalFencingEpoch: quiesced.body['targetLocalFencingEpoch']! as int,
    routeRevision: quiesced.body['routeRevision']! as int,
    leaseRevision: quiesced.body['leaseRevision']! as int,
  );
}

Map<String, Object?> _bindPayload(
  ScenarioRunnerFlutterBridge bridge,
  _NetworkBindingHttpState state,
) =>
    <String, Object?>{
      'expectedBridgeInstanceId': bridge.bridgeInstanceIdForTest,
      'authority': _networkBindingAuthority,
      'targetLocalFencingEpoch': state.targetLocalFencingEpoch,
      'expectedRouteRevision': state.routeRevision,
      'route': <String, Object?>{'host': '127.0.0.1', 'port': 19001},
      'sessionBinding': <String, Object?>{
        'proxyInstanceId': 'proxy-1',
        'sessionId': 'session-1',
        'leaseId': 'lease-1',
        'fencingToken': 7,
        'activationId': 'activation-1',
      },
      'timeoutMs': 10000,
    };

Future<Map<String, Object?>> _bodyWithExpectedBridgeInstanceId(
  Uri uri,
  Map<String, Object?> body,
) async {
  if (uri.path == '/health' || body.containsKey('expectedBridgeInstanceId')) {
    return body;
  }
  final health = await _postRaw(
    uri.replace(path: '/health'),
    const <String, Object?>{'timeoutMs': 100},
  );
  return <String, Object?>{
    ...body,
    'expectedBridgeInstanceId': health.body['bridgeInstanceId'] as String,
  };
}

Future<_JsonResponse> _postAfterAdmissionElapsed(
  Uri uri,
  Map<String, Object?> body,
  _FakeMonotonicClock clock,
  Duration elapsed, {
  bool waitForBodyRead = false,
  required String expectedBridgeInstanceId,
}) async {
  final encodedBody = jsonEncode(<String, Object?>{
    ...body,
    'expectedBridgeInstanceId': expectedBridgeInstanceId,
  });
  final socket = await Socket.connect(uri.host, uri.port);
  socket.write('POST ${uri.path} HTTP/1.1\r\n');
  socket.write('Host: ${uri.host}:${uri.port}\r\n');
  socket.write('Content-Type: application/json\r\n');
  socket.write('Content-Length: ${utf8.encode(encodedBody).length}\r\n');
  socket.write('Connection: close\r\n\r\n');
  socket.write(encodedBody.substring(0, encodedBody.length - 1));
  await socket.flush();

  await (waitForBodyRead
      ? clock.bodyReadWaiting.future
      : clock.admitted.future);
  clock.advance(elapsed);
  socket.write(encodedBody.substring(encodedBody.length - 1));
  await socket.flush();

  final rawResponse = await utf8.decoder.bind(socket).join();
  final sections = rawResponse.split('\r\n\r\n');
  final statusCode = int.parse(sections.first.split(' ')[1]);
  return _JsonResponse(
    statusCode,
    jsonDecode(sections.skip(1).join('\r\n\r\n')) as Map<String, Object?>,
  );
}

final class _JsonResponse {
  const _JsonResponse(this.statusCode, this.body);

  final int statusCode;
  final Map<String, Object?> body;
}

final class _FakeProvider implements ScenarioRunnerFlutterScreenModelProvider {
  final List<Duration> idleTimeouts = <Duration>[];
  final List<Duration> queryTimeouts = <Duration>[];
  final List<Duration> tapTimeouts = <Duration>[];
  final List<Duration> scrollTimeouts = <Duration>[];
  int screenModelCalls = 0;
  String screenText = 'Target';
  ScreenModel? modelOverride;
  void Function()? afterAwaitIdle;
  Future<void> Function(BridgeExecutionBudget budget)? awaitIdleOverride;

  @override
  Future<void> awaitIdle(BridgeExecutionBudget budget) async {
    idleTimeouts.add(budget.remaining('fake await-idle'));
    final override = awaitIdleOverride;
    if (override != null) {
      await override(budget);
      return;
    }
    afterAwaitIdle?.call();
  }

  @override
  Future<ScreenModel> currentScreenModel(BridgeExecutionBudget budget) async {
    budget.ensureActive('fake screen model');
    screenModelCalls += 1;
    return modelOverride ?? _model(screenText);
  }

  @override
  Future<ScreenObservationResult> querySelectors(
    ScreenObservationQuery query,
    BridgeExecutionBudget budget,
  ) async {
    queryTimeouts.add(budget.remaining('fake selector query'));
    final model = modelOverride ?? _model(screenText);
    return ScreenObservationResult(
      capturedAtEpochMs: model.capturedAtEpochMs,
      screenId: model.screenId,
      source: model.source,
      projections: query.entries
          .map(
            (entry) => ScreenObservationProjection(
              queryId: entry.id,
              matchedCount: model.flatten().where(entry.matches).length,
              nodes:
                  model.flatten().where(entry.matches).toList(growable: false),
            ),
          )
          .toList(growable: false),
    );
  }

  @override
  Future<ScreenActionResult> tap(
    ScreenSelector selector,
    BridgeExecutionBudget budget,
  ) async {
    tapTimeouts.add(budget.remaining('fake tap'));
    return _action();
  }

  @override
  Future<ScreenActionResult> setFocusedText(
    String text,
    BridgeExecutionBudget budget,
  ) async {
    tapTimeouts.add(budget.remaining('fake set-focused-text'));
    screenText = text;
    return _action();
  }

  @override
  Future<ScreenScrollToResult> scrollTo(
    ScreenSelector selector,
    ScreenScrollTerminalVisibility terminalVisibility,
    int gestureCap,
    BridgeExecutionBudget budget,
  ) async {
    scrollTimeouts.add(budget.remaining('fake scroll'));
    final action = _action();
    return ScreenScrollToResult(
      status: action.status,
      stopReason: action.stopReason,
      attempts: action.attempts,
      proofModel: action.proofModel,
      matchedNodes: action.matchedNodes,
      scrollBudget: ScreenScrollBudget(
        requestedGestureCap: gestureCap,
        appliedGestureCap: gestureCap,
        performedSwipes: 0,
      ),
    );
  }

  ScreenActionResult _action() {
    final node = const ScreenNode(
      stableId: 'target-element',
      testTag: 'target',
      visible: true,
      source: 'flutter',
    );
    final model = ScreenModel(source: 'flutter-action-proof', root: node);
    return ScreenActionResult(
      status: 'success',
      stopReason: 'FOUND',
      attempts: 1,
      proofModel: model,
      matchedNodes: <ScreenNode>[node],
    );
  }
}

ScreenModel _model([String text = 'Target']) {
  return ScreenModel(
    source: 'flutter',
    root: ScreenNode(
      stableId: 'root',
      children: <ScreenNode>[ScreenNode(testTag: 'target', text: text)],
    ),
  );
}

ScreenModel _deepModel(int depth) {
  var node = const ScreenNode(stableId: 'leaf');
  for (var index = 1; index < depth; index += 1) {
    node = ScreenNode(stableId: 'node-$index', children: <ScreenNode>[node]);
  }
  return ScreenModel(source: 'flutter', root: node);
}

ScreenModel _wideModel(int nodes) {
  final leavesPerGroup = nodes ~/ 5;
  return ScreenModel(
    source: 'flutter',
    root: ScreenNode(
      stableId: 'root',
      children: <ScreenNode>[
        for (var group = 0; group < 5; group += 1)
          ScreenNode(
            stableId: 'group-$group',
            children: <ScreenNode>[
              for (var index = 0; index < leavesPerGroup; index += 1)
                ScreenNode(stableId: 'node-$group-$index'),
            ],
          ),
      ],
    ),
  );
}

ScreenModel _serializedOversizedModel() {
  return ScreenModel(
    source: 'flutter',
    root: ScreenNode(
      stableId: 'root',
      children: <ScreenNode>[
        for (var group = 0; group < 5; group += 1)
          ScreenNode(
            stableId: 'group-$group',
            children: <ScreenNode>[
              for (var index = 0; index < 300; index += 1)
                ScreenNode(stableId: 'node-$group-$index-${'x' * 192}'),
            ],
          ),
      ],
    ),
  );
}

final class _FakeMonotonicClock {
  Duration _elapsed = Duration.zero;
  final Completer<void> admitted = Completer<void>();
  final Completer<void> bodyReadWaiting = Completer<void>();
  int _reads = 0;

  Duration call() {
    _reads += 1;
    if (!admitted.isCompleted) {
      admitted.complete();
    }
    if (_reads >= 4 && !bodyReadWaiting.isCompleted) {
      bodyReadWaiting.complete();
    }
    return _elapsed;
  }

  void advance(Duration duration) {
    _elapsed += duration;
  }
}

final class _ImmediateNetworkBindingConsumer
    extends ImmediateTestNetworkBindingConsumer {}

final class _FlakyTerminalNetworkBindingConsumer
    extends ImmediateTestNetworkBindingConsumer {
  bool failForceQuiesce = true;
  int forceQuiesceCalls = 0;

  @override
  void forceQuiesce() {
    forceQuiesceCalls += 1;
    if (failForceQuiesce) {
      throw StateError('terminal quiescence failed');
    }
  }
}

final class _SubMillisecondNetworkBindingConsumer
    extends ImmediateTestNetworkBindingConsumer {
  _SubMillisecondNetworkBindingConsumer()
      : super(
          timing: const ApplicationNetworkBindingConsumerTiming(
            maxPreparationDuration: Duration(microseconds: 100),
            maxCommitDuration: Duration(microseconds: 100),
            maxCancellationDuration: Duration(microseconds: 100),
            maxForceQuiesceDuration: Duration(microseconds: 100),
          ),
        );
}

final class _BlockingNetworkBindingConsumer
    implements ApplicationNetworkBindingConsumer {
  _BlockingNetworkBindingConsumer({
    this.timing = const ApplicationNetworkBindingConsumerTiming(
      maxPreparationDuration: Duration(seconds: 6),
      maxCommitDuration: Duration(milliseconds: 250),
      maxCancellationDuration: Duration(milliseconds: 250),
      maxForceQuiesceDuration: Duration(milliseconds: 500),
    ),
  });

  @override
  final ApplicationNetworkBindingConsumerTiming timing;
  final Completer<void> bindStarted = Completer<void>();
  final Completer<void> _bindRelease = Completer<void>();
  int bindCommits = 0;
  bool forceQuiesced = false;

  void completeBind() => _bindRelease.complete();

  @override
  ApplicationNetworkBindingConsumerMutation prepareBind(
    ApplicationNetworkRoute route,
  ) {
    bindStarted.complete();
    return ApplicationNetworkBindingPreparedMutation(
      ready: _bindRelease.future,
      commit: () => bindCommits += 1,
      cancel: () {},
    );
  }

  @override
  ApplicationNetworkBindingConsumerMutation prepareQuiesce() =>
      immediateTestNetworkBindingMutation(() {});

  @override
  ApplicationNetworkBindingConsumerMutation prepareRestore() =>
      immediateTestNetworkBindingMutation(() {});

  @override
  void forceQuiesce() => forceQuiesced = true;
}
