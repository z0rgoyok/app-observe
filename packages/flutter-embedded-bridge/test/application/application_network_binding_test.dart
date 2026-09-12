import 'dart:async';

import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

import '../support/application_network_binding_fixtures.dart';

void main() {
  late Duration now;
  late _RecordingConsumer http;
  late _RecordingConsumer sockets;
  late ApplicationNetworkBindingConsumerRegistry registry;
  late ApplicationNetworkBindingController controller;

  const authority = ApplicationNetworkBindingAuthority(
    runId: 'run-1',
    bindingId: 'binding-1',
    proxyInstanceId: 'proxy-1',
  );
  const route = ApplicationNetworkRoute(host: '127.0.0.1', port: 19001);
  const sessionBinding = ApplicationNetworkSessionBinding(
    proxyInstanceId: 'proxy-1',
    sessionId: 'session-1',
    leaseId: 'lease-1',
    fencingToken: 7,
    activationId: 'activation-1',
  );

  setUp(() {
    now = Duration.zero;
    http = _RecordingConsumer();
    sockets = _RecordingConsumer();
    registry = ApplicationNetworkBindingConsumerRegistry(
      requiredConsumerIds: const <String>['http', 'sockets'],
    );
    controller = ApplicationNetworkBindingController(
      registry: registry,
      clock: () => now,
    )..bindBridgeInstance('0123456789abcdef0123456789abcdef');
  });

  tearDown(() async {
    final status = await controller.status();
    final active = status['authority'];
    if (active != null) {
      await controller.restore(
        authority: authority,
        targetLocalFencingEpoch: status['targetLocalFencingEpoch']! as int,
        expectedRouteRevision: status['routeRevision']! as int,
      );
    }
  });

  test(
    'capability remains unavailable until every declared slot is sealed',
    () {
      expect(controller.isReady, isFalse);
      registry.register('http', http);
      expect(() => registry.sealRegistration(), throwsStateError);
      expect(controller.isReady, isFalse);
      registry.register('sockets', sockets);
      registry.sealRegistration();
      expect(controller.isReady, isTrue);
      expect(() => registry.register('http', http), throwsStateError);
    },
  );

  test(
    'serialized bound covers every consumer and the slower terminal path',
    () {
      http = _RecordingConsumer(
        timing: const ApplicationNetworkBindingConsumerTiming(
          maxPreparationDuration: Duration(seconds: 1),
          maxCommitDuration: Duration(milliseconds: 20),
          maxCancellationDuration: Duration(milliseconds: 30),
          maxForceQuiesceDuration: Duration(milliseconds: 40),
        ),
      );
      sockets = _RecordingConsumer(
        timing: const ApplicationNetworkBindingConsumerTiming(
          maxPreparationDuration: Duration(seconds: 2),
          maxCommitDuration: Duration(milliseconds: 50),
          maxCancellationDuration: Duration(milliseconds: 60),
          maxForceQuiesceDuration: Duration(milliseconds: 70),
        ),
      );

      _sealRegistry(registry, http, sockets);

      expect(
        registry.maxSerializedMutationDuration,
        const Duration(milliseconds: 3270),
      );
    },
  );

  test(
    'protocol timing envelope preserves its response completion reserve',
    () {
      expect(
        ApplicationNetworkBindingTimingPolicy.endpointRequestDuration -
            ApplicationNetworkBindingTimingPolicy
                .maximumSerializedMutationDuration,
        ApplicationNetworkBindingTimingPolicy.responseCompletionReserve,
      );
    },
  );

  test(
    'transactional consumer maps protocol operations exactly once',
    () async {
      final consumer = _TransactionalConsumer();
      final mutation = consumer.prepareBind(route);
      await mutation.ready;

      mutation.commit();

      expect(consumer.events, <String>['prepare', 'bind:127.0.0.1:19001']);
      expect(mutation.commit, throwsStateError);
      mutation.cancel();
      expect(consumer.events, <String>['prepare', 'bind:127.0.0.1:19001']);
    },
  );

  test(
    'registration fails closed when the complete mutation bound is unsafe',
    () {
      http = _RecordingConsumer(
        timing: const ApplicationNetworkBindingConsumerTiming(
          maxPreparationDuration: Duration(seconds: 8),
          maxCommitDuration: Duration.zero,
          maxCancellationDuration: Duration(milliseconds: 600),
          maxForceQuiesceDuration: Duration(milliseconds: 500),
        ),
      );
      registry
        ..register('http', http)
        ..register('sockets', sockets);

      expect(registry.sealRegistration, throwsStateError);
      expect(controller.isReady, isFalse);
    },
  );

  test(
    'renew does not invalidate route CAS and terminal quiesce chains proof',
    () async {
      _sealRegistry(registry, http, sockets);
      final registered = await controller.register(
        authority,
        const Duration(minutes: 1),
      );
      final epoch = registered['targetLocalFencingEpoch']! as int;
      final quiesced = await controller.quiesce(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: registered['routeRevision']! as int,
      );
      final routeRevisionBeforeRenew = quiesced['routeRevision'];

      final renewed = await controller.renew(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        ttl: const Duration(minutes: 2),
      );
      expect(renewed['routeRevision'], routeRevisionBeforeRenew);
      expect(
        renewed['leaseRevision'],
        greaterThan(quiesced['leaseRevision']! as int),
      );

      final bound = await controller.bind(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: routeRevisionBeforeRenew! as int,
        route: route,
        sessionBinding: sessionBinding,
      );
      final terminal = await controller.terminalQuiesce(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: bound['routeRevision']! as int,
      );

      expect(bound['state'], 'bound');
      expect(terminal['state'], 'terminalQuiesced');
      expect(terminal['routeRevision'], (bound['routeRevision']! as int) + 1);
      expect(terminal['transitionHash'], isNot(bound['transitionHash']));
      expect(http.events, <String>[
        'quiesce',
        'bind:127.0.0.1:19001',
        'quiesce',
      ]);
      expect(sockets.events, <String>[
        'quiesce',
        'bind:127.0.0.1:19001',
        'quiesce',
      ]);
    },
  );

  test('expiry mid-flow restores base and fences terminal quiesce', () async {
    _sealRegistry(registry, http, sockets);
    final registered = await controller.register(
      authority,
      const Duration(seconds: 1),
    );
    final epoch = registered['targetLocalFencingEpoch']! as int;
    final quiesced = await controller.quiesce(
      authority: authority,
      targetLocalFencingEpoch: epoch,
      expectedRouteRevision: registered['routeRevision']! as int,
    );
    final bound = await controller.bind(
      authority: authority,
      targetLocalFencingEpoch: epoch,
      expectedRouteRevision: quiesced['routeRevision']! as int,
      route: route,
      sessionBinding: sessionBinding,
    );

    now = const Duration(seconds: 2);
    final status = await controller.status();

    expect(status['state'], 'base');
    expect(
      (status['tombstone']! as Map<String, Object?>)['cause'],
      'watchdog-expired',
    );
    await expectLater(
      controller.terminalQuiesce(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: bound['routeRevision']! as int,
      ),
      throwsA(
        isA<BridgeFailure>().having(
          (failure) => failure.category,
          'category',
          BridgeFailureCategory.networkBindingStale,
        ),
      ),
    );
    expect(http.events, contains('restore'));
    expect(sockets.events, contains('restore'));
  });

  test(
    'new run advances local epoch and rejects delayed old command',
    () async {
      _sealRegistry(registry, http, sockets);
      final first = await controller.register(
        authority,
        const Duration(minutes: 1),
      );
      final firstEpoch = first['targetLocalFencingEpoch']! as int;
      final firstRestored = await controller.restore(
        authority: authority,
        targetLocalFencingEpoch: firstEpoch,
        expectedRouteRevision: first['routeRevision']! as int,
      );
      const secondAuthority = ApplicationNetworkBindingAuthority(
        runId: 'run-2',
        bindingId: 'binding-2',
        proxyInstanceId: 'proxy-2',
      );
      final second = await controller.register(
        secondAuthority,
        const Duration(minutes: 1),
      );

      expect(second['targetLocalFencingEpoch'], greaterThan(firstEpoch));
      await expectLater(
        controller.quiesce(
          authority: authority,
          targetLocalFencingEpoch: firstEpoch,
          expectedRouteRevision: firstRestored['routeRevision']! as int,
        ),
        throwsA(isA<BridgeFailure>()),
      );

      await controller.restore(
        authority: secondAuthority,
        targetLocalFencingEpoch: second['targetLocalFencingEpoch']! as int,
        expectedRouteRevision: second['routeRevision']! as int,
      );
    },
  );

  test('late second commit failure compensates every committed consumer '
      'inside the advertised bound', () async {
    sockets.failBind = true;
    _sealRegistry(registry, http, sockets);
    expect(
      registry.maxSerializedMutationDuration,
      const Duration(milliseconds: 2250),
    );
    final registered = await controller.register(
      authority,
      const Duration(minutes: 1),
    );
    final epoch = registered['targetLocalFencingEpoch']! as int;
    final quiesced = await controller.quiesce(
      authority: authority,
      targetLocalFencingEpoch: epoch,
      expectedRouteRevision: registered['routeRevision']! as int,
    );

    await expectLater(
      controller.bind(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: quiesced['routeRevision']! as int,
        route: route,
        sessionBinding: sessionBinding,
      ),
      throwsA(
        isA<BridgeFailure>().having(
          (failure) => failure.category,
          'category',
          BridgeFailureCategory.networkBindingConsumerFailure,
        ),
      ),
    );
    expect(http.events, <String>['quiesce', 'bind:127.0.0.1:19001', 'quiesce']);
    expect(sockets.events, <String>[
      'quiesce',
      'bind:127.0.0.1:19001',
      'quiesce',
    ]);
  });

  test(
    'serialized mutation completes inside the negotiated lease envelope',
    () async {
      final blockedHttp = _BlockingBindConsumer();
      _sealRegistry(registry, blockedHttp, sockets);
      final registered = await controller.register(
        authority,
        const Duration(seconds: 18),
      );
      final epoch = registered['targetLocalFencingEpoch']! as int;
      final quiesced = await controller.quiesce(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: registered['routeRevision']! as int,
      );

      now = const Duration(seconds: 3);
      final binding = controller.bind(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: quiesced['routeRevision']! as int,
        route: route,
        sessionBinding: sessionBinding,
      );
      await blockedHttp.started.future;
      now = const Duration(seconds: 11);
      blockedHttp.complete();

      final bound = await binding;
      expect(bound['state'], 'bound');
      expect(bound['leaseRemainingMs'], 7000);
    },
  );

  test(
    'over-budget multi-consumer bind cannot commit late and watchdog restores',
    () async {
      final timeouts = _ManualMutationTimeouts();
      final blockedHttp = _BlockingBindConsumer();
      final immediateSockets = _RecordingConsumer();
      registry = ApplicationNetworkBindingConsumerRegistry(
        requiredConsumerIds: const <String>['http', 'sockets'],
        mutationTimeout: timeouts.create,
      );
      controller = ApplicationNetworkBindingController(
        registry: registry,
        clock: () => now,
      )..bindBridgeInstance('0123456789abcdef0123456789abcdef');
      _sealRegistry(registry, blockedHttp, immediateSockets);
      final registered = await controller.register(
        authority,
        const Duration(seconds: 18),
      );
      final epoch = registered['targetLocalFencingEpoch']! as int;
      final quiesced = await controller.quiesce(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: registered['routeRevision']! as int,
      );

      now = const Duration(seconds: 3);
      final binding = controller.bind(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: quiesced['routeRevision']! as int,
        route: route,
        sessionBinding: sessionBinding,
      );
      await blockedHttp.started.future;
      timeouts.expireLatest();

      await expectLater(binding, throwsA(isA<BridgeFailure>()));
      expect(blockedHttp.cancelled, isTrue);
      expect(blockedHttp.commits, 0);
      expect(blockedHttp.forceQuiesceCalls, greaterThan(0));
      expect(immediateSockets.events.last, 'quiesce');

      blockedHttp.complete();
      await Future<void>.delayed(Duration.zero);
      expect(blockedHttp.commits, 0);

      now = const Duration(seconds: 19);
      final restored = await controller.status();
      expect(restored['state'], 'base');
      expect(restored['authority'], isNull);
      expect(
        (restored['tombstone']! as Map<String, Object?>)['cause'],
        'watchdog-expired',
      );
    },
  );

  test(
    'restore failure keeps fenced authority until an exact retry succeeds',
    () async {
      sockets.failRestore = true;
      _sealRegistry(registry, http, sockets);
      final registered = await controller.register(
        authority,
        const Duration(minutes: 1),
      );
      final epoch = registered['targetLocalFencingEpoch']! as int;

      await expectLater(
        controller.restore(
          authority: authority,
          targetLocalFencingEpoch: epoch,
          expectedRouteRevision: registered['routeRevision']! as int,
        ),
        throwsA(isA<BridgeFailure>()),
      );
      final failed = await controller.status();
      expect(failed['state'], 'restoreFailed');
      expect(failed['authority'], authority.toJson());
      expect(failed['tombstone'], isNull);

      sockets.failRestore = false;
      final restored = await controller.restore(
        authority: authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: failed['routeRevision']! as int,
      );
      expect(restored['state'], 'base');
      expect(restored['authority'], isNull);
      expect(restored['tombstone'], isNotNull);
    },
  );

  test(
    'restore failure retries automatically under the same fenced authority',
    () async {
      sockets.failRestore = true;
      _sealRegistry(registry, http, sockets);
      controller = ApplicationNetworkBindingController(
        registry: registry,
        clock: () => now,
        restoreRetryDelay: const Duration(milliseconds: 10),
      )..bindBridgeInstance('0123456789abcdef0123456789abcdef');
      final registered = await controller.register(
        authority,
        const Duration(minutes: 1),
      );
      final epoch = registered['targetLocalFencingEpoch']! as int;

      await expectLater(
        controller.restore(
          authority: authority,
          targetLocalFencingEpoch: epoch,
          expectedRouteRevision: registered['routeRevision']! as int,
        ),
        throwsA(isA<BridgeFailure>()),
      );
      sockets.failRestore = false;

      await Future<void>.delayed(const Duration(milliseconds: 40));
      final restored = await controller.status();

      expect(restored['state'], 'base');
      expect(restored['authority'], isNull);
      expect(
        (restored['tombstone']! as Map<String, Object?>)['cause'],
        'restore-retry',
      );
    },
  );

  test(
    'terminalization fences admission and quiesces every consumer once',
    () async {
      _sealRegistry(registry, http, sockets);
      await controller.register(authority, const Duration(minutes: 1));

      final terminal = await controller.terminalize();
      final repeated = await controller.terminalize();

      expect(terminal.payload['state'], 'terminated');
      expect(repeated.payload['state'], 'terminated');
      expect(terminal.payload['authority'], isNull);
      expect(http.forceQuiesceCalls, 1);
      expect(sockets.forceQuiesceCalls, 1);
      expect(
        () => controller.register(authority, const Duration(minutes: 1)),
        throwsA(isA<BridgeFailure>()),
      );
    },
  );

  test(
    'terminalization quiesces all consumers and can retry a partial failure',
    () async {
      http.failForceQuiesce = true;
      _sealRegistry(registry, http, sockets);
      await controller.register(authority, const Duration(minutes: 1));

      await expectLater(
        controller.terminalize(),
        throwsA(isA<BridgeFailure>()),
      );

      final failed = await controller.status();
      expect(failed['state'], 'terminalizationFailed');
      expect(failed['authority'], authority.toJson());
      expect(http.forceQuiesceCalls, 1);
      expect(sockets.forceQuiesceCalls, 1);

      http.failForceQuiesce = false;
      final recovered = await controller.terminalize();

      expect(recovered.payload['state'], 'terminated');
      expect(recovered.payload['authority'], isNull);
      expect(http.forceQuiesceCalls, 2);
      expect(sockets.forceQuiesceCalls, 2);
    },
  );

  test('terminalization cancels an owned restore retry', () async {
    sockets.failRestore = true;
    _sealRegistry(registry, http, sockets);
    controller = ApplicationNetworkBindingController(
      registry: registry,
      clock: () => now,
      restoreRetryDelay: const Duration(milliseconds: 10),
    )..bindBridgeInstance('0123456789abcdef0123456789abcdef');
    final registered = await controller.register(
      authority,
      const Duration(minutes: 1),
    );

    await expectLater(
      controller.restore(
        authority: authority,
        targetLocalFencingEpoch: registered['targetLocalFencingEpoch']! as int,
        expectedRouteRevision: registered['routeRevision']! as int,
      ),
      throwsA(isA<BridgeFailure>()),
    );
    await controller.terminalize();
    final terminalEvents = sockets.events.length;
    sockets.failRestore = false;
    await Future<void>.delayed(const Duration(milliseconds: 40));

    final terminal = await controller.status();
    expect(terminal['state'], 'terminated');
    expect(sockets.events.length, terminalEvents);
  });
}

void _sealRegistry(
  ApplicationNetworkBindingConsumerRegistry registry,
  ApplicationNetworkBindingConsumer http,
  ApplicationNetworkBindingConsumer sockets,
) {
  registry
    ..register('http', http)
    ..register('sockets', sockets)
    ..sealRegistration();
}

final class _RecordingConsumer extends ImmediateTestNetworkBindingConsumer {
  _RecordingConsumer({
    ApplicationNetworkBindingConsumerTiming timing =
        standardTestNetworkBindingTiming,
  }) : super(timing: timing);

  final List<String> events = <String>[];
  @override
  void commitBind(ApplicationNetworkRoute route) {
    events.add('bind:${route.host}:${route.port}');
    if (failBind) throw StateError('bind failed');
  }

  @override
  void commitQuiesce() => events.add('quiesce');

  @override
  void commitRestore() {
    events.add('restore');
    if (failRestore) throw StateError('restore failed');
  }

  bool failBind = false;
  bool failRestore = false;
  bool failForceQuiesce = false;
  int forceQuiesceCalls = 0;

  @override
  void forceQuiesce() {
    forceQuiesceCalls += 1;
    events.add('quiesce');
    if (failForceQuiesce) {
      throw StateError('force quiesce failed');
    }
  }
}

final class _BlockingBindConsumer implements ApplicationNetworkBindingConsumer {
  final Completer<void> started = Completer<void>();
  final Completer<void> _release = Completer<void>();
  bool cancelled = false;
  int commits = 0;
  int forceQuiesceCalls = 0;

  void complete() => _release.complete();

  @override
  ApplicationNetworkBindingConsumerTiming get timing =>
      const ApplicationNetworkBindingConsumerTiming(
        maxPreparationDuration: Duration(seconds: 6),
        maxCommitDuration: Duration(milliseconds: 25),
        maxCancellationDuration: Duration(milliseconds: 50),
        maxForceQuiesceDuration: Duration(milliseconds: 50),
      );

  @override
  ApplicationNetworkBindingConsumerMutation prepareBind(
    ApplicationNetworkRoute route,
  ) {
    if (!started.isCompleted) started.complete();
    return ApplicationNetworkBindingPreparedMutation(
      ready: _release.future,
      commit: () => commits += 1,
      cancel: () => cancelled = true,
    );
  }

  @override
  ApplicationNetworkBindingConsumerMutation prepareQuiesce() =>
      immediateTestNetworkBindingMutation(
        () {},
        cancel: () => cancelled = true,
      );

  @override
  ApplicationNetworkBindingConsumerMutation prepareRestore() =>
      immediateTestNetworkBindingMutation(
        () {},
        cancel: () => cancelled = true,
      );

  @override
  void forceQuiesce() => forceQuiesceCalls += 1;
}

final class _TransactionalConsumer
    extends TransactionalApplicationNetworkBindingConsumer {
  _TransactionalConsumer()
    : super(
        timing: const ApplicationNetworkBindingConsumerTiming(
          maxPreparationDuration: Duration(seconds: 1),
          maxCommitDuration: Duration.zero,
          maxCancellationDuration: Duration.zero,
          maxForceQuiesceDuration: Duration.zero,
        ),
      );

  final List<String> events = <String>[];

  @override
  Future<void> prepareTransition() async => events.add('prepare');

  @override
  void commitQuiescedTransition() => events.add('quiesce');

  @override
  void commitRouteTransition(ApplicationNetworkRoute route) =>
      events.add('bind:${route.host}:${route.port}');

  @override
  void cancelTransition() => events.add('cancel');

  @override
  void forceQuiesce() => events.add('force-quiesce');
}

final class _ManualMutationTimeouts {
  final List<Completer<void>> _scheduled = <Completer<void>>[];

  Future<void> create(Duration duration) {
    final completer = Completer<void>();
    _scheduled.add(completer);
    return completer.future;
  }

  void expireLatest() => _scheduled.last.complete();
}
