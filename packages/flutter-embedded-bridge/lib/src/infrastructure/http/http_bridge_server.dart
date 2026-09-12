import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../../application/application_network_binding.dart';
import '../../application/application_start_barrier.dart';
import '../../protocol/generated/app_embedded_bridge_contract.generated.dart';
import 'bridge_config.dart';
import '../../domain/bridge_error.dart';
import '../../domain/bridge_execution_budget.dart';
import '../bridge_payload_shape_policy.dart';
import '../../protocol/bridge_protocol.dart';
import 'bridge_response_writer.dart';
import '../flutter/flutter_screen_model_provider.dart';
import '../../domain/screen_model.dart';
import 'screen_model_json_codec.dart' as codec;
import '../../domain/screen_model_provider.dart';
import '../../application/selector_actions.dart';

Future<ScenarioRunnerFlutterBridgeStartResult>
    startScenarioRunnerFlutterBridge({
  ScenarioRunnerFlutterBridgeConfig config =
      const ScenarioRunnerFlutterBridgeConfig(),
  ScenarioRunnerFlutterScreenModelProvider? provider,
  ApplicationNetworkBindingController? networkBindingController,
  ApplicationStartBarrierController? startBarrierController,
  void Function(String bridgeInstanceId)? onClosed,
  @visibleForTesting bool? releaseModeOverride,
  @visibleForTesting BridgeMonotonicClock? monotonicClockOverride,
  @visibleForTesting Duration? transportIdleTimeoutOverride,
  @visibleForTesting void Function()? shutdownLifecycleCommittedOverride,
}) async {
  if (releaseModeOverride ?? kReleaseMode) {
    return const ScenarioRunnerFlutterBridgeStartFailure(
      BridgeError(
        category: BridgeFailureCategory.releaseSafetyViolation,
        message:
            'Scenario Runner Flutter bridge can start only in debug/profile app builds',
      ),
    );
  }
  try {
    final server = await HttpServer.bind(config.host, config.port);
    // The bridge is run-scoped and its lifecycle owner closes the server.
    // Do not expire keep-alive connections between authoring actions: a
    // device action can legitimately take longer than an endpoint's 3s
    // response budget, leaving a pooled client connection stale exactly when
    // the next bridge request starts.
    server.idleTimeout = transportIdleTimeoutOverride;
    final bridge = ScenarioRunnerFlutterBridge._(
      config: config,
      provider: provider ?? const FlutterScreenModelProvider(),
      server: server,
      monotonicClock: monotonicClockOverride ?? _newMonotonicClock(),
      networkBindingController: networkBindingController,
      startBarrierController: startBarrierController,
      onClosed: onClosed,
      shutdownLifecycleCommittedOverride: shutdownLifecycleCommittedOverride,
    );
    bridge._start();
    return ScenarioRunnerFlutterBridgeStarted(bridge);
  } catch (error, stackTrace) {
    return ScenarioRunnerFlutterBridgeStartFailure(
      BridgeError(
        category: BridgeFailureCategory.bridgeUnavailable,
        message: error.toString(),
        exceptionClass: error.runtimeType.toString(),
        stackTrace: stackTrace.toString(),
      ),
    );
  }
}

sealed class ScenarioRunnerFlutterBridgeStartResult {
  const ScenarioRunnerFlutterBridgeStartResult();
}

final class ScenarioRunnerFlutterBridgeStarted
    extends ScenarioRunnerFlutterBridgeStartResult {
  const ScenarioRunnerFlutterBridgeStarted(this.bridge);

  final ScenarioRunnerFlutterBridge bridge;
}

final class ScenarioRunnerFlutterBridgeStartFailure
    extends ScenarioRunnerFlutterBridgeStartResult {
  const ScenarioRunnerFlutterBridgeStartFailure(this.error);

  final BridgeError error;
}

final class ScenarioRunnerFlutterBridge {
  ScenarioRunnerFlutterBridge._({
    required this.config,
    required this.provider,
    required HttpServer server,
    required BridgeMonotonicClock monotonicClock,
    ApplicationNetworkBindingController? networkBindingController,
    ApplicationStartBarrierController? startBarrierController,
    void Function(String bridgeInstanceId)? onClosed,
    void Function()? shutdownLifecycleCommittedOverride,
  })  : _server = server,
        _monotonicClock = monotonicClock,
        _bridgeInstanceId = _newBridgeInstanceId(),
        _networkBindingController = networkBindingController,
        _startBarrierController = startBarrierController,
        _onClosed = onClosed,
        _shutdownLifecycleCommittedOverride =
            shutdownLifecycleCommittedOverride {
    networkBindingController?.bindBridgeInstance(_bridgeInstanceId);
    startBarrierController?.bindBridgeInstance(_bridgeInstanceId);
  }

  final ScenarioRunnerFlutterBridgeConfig config;
  final ScenarioRunnerFlutterScreenModelProvider provider;
  final HttpServer _server;
  final BridgeMonotonicClock _monotonicClock;
  final String _bridgeInstanceId;
  final ApplicationNetworkBindingController? _networkBindingController;
  final ApplicationStartBarrierController? _startBarrierController;
  final void Function(String bridgeInstanceId)? _onClosed;
  final void Function()? _shutdownLifecycleCommittedOverride;
  StreamSubscription<HttpRequest>? _subscription;
  Future<void>? _closeFuture;
  bool _closedNotified = false;
  final _BridgeRequestGate _requestGate = _BridgeRequestGate();
  final _BridgeRequestGate _controlPlaneRequestGate = _BridgeRequestGate();
  final Completer<void> _shutdownControlDrainQueued = Completer<void>();
  _BridgeLifecycle _lifecycle = _BridgeLifecycle.open;

  int get port => _server.port;

  String get bridgeInstanceId => _bridgeInstanceId;

  @visibleForTesting
  String get bridgeInstanceIdForTest => _bridgeInstanceId;

  @visibleForTesting
  Duration? get transportIdleTimeoutForTest => _server.idleTimeout;

  @visibleForTesting
  Future<void> get shutdownControlDrainQueuedForTest =>
      _shutdownControlDrainQueued.future;

  void _start() {
    _subscription = _server.listen(_handleRequest);
  }

  Future<void> close() {
    return _closeFuture ??= _closeWithRetryOwnership();
  }

  Future<void> _closeWithRetryOwnership() async {
    try {
      await _close();
    } catch (_) {
      _closeFuture = null;
      rethrow;
    }
  }

  Future<void> _close() async {
    if (_lifecycle == _BridgeLifecycle.closed) return;
    _lifecycle = _BridgeLifecycle.closing;
    try {
      await Future.wait<void>(<Future<void>>[
        _requestGate.run(() async {}),
        _controlPlaneRequestGate.run(() async {}),
      ]);
      await _networkBindingController?.terminalize();
      await _subscription?.cancel();
      await _server.close(force: true);
      _completeClose();
    } catch (_) {
      if (_lifecycle != _BridgeLifecycle.closed) {
        _lifecycle = _BridgeLifecycle.terminalizationFailed;
      }
      rethrow;
    }
  }

  Future<void> _handleRequest(HttpRequest request) async {
    final gate = request.uri.path == '/health' ||
            request.uri.path.startsWith('/runtime-network/')
        ? _controlPlaneRequestGate
        : _requestGate;
    await gate.run(() => _handleRequestWithinGate(request));
  }

  Future<void> _handleRequestWithinGate(HttpRequest request) async {
    final admissionBudget = BridgeExecutionBudget.start(
      const Duration(
        milliseconds: _BridgeExecutionTimeoutPolicy.requestAdmissionDefaultMs,
      ),
      clock: _monotonicClock,
    );
    final processingBudget = admissionBudget.narrowedTo(
      _BridgeExecutionTimeoutPolicy.requestProcessingDuration,
    );
    var responseBudget = admissionBudget;
    late final _BridgeHttpOutcome outcome;
    try {
      if (!_admitsPath(request.uri.path)) {
        outcome = _BridgeHttpOutcome(
          503,
          _error(
            BridgeFailureCategory.bridgeUnavailable,
            'Scenario Runner Flutter bridge is closing',
          ),
        );
      } else if (request.method != 'POST') {
        outcome = _BridgeHttpOutcome(
          405,
          _error(
            BridgeFailureCategory.protocolError,
            'Only POST requests are supported',
          ),
        );
      } else {
        final body = await _readBody(
          request,
          processingBudget,
          admissionBudget,
        );
        processingBudget.ensureActive('request JSON decode');
        final payload = body.isEmpty
            ? <String, Object?>{}
            : jsonDecode(body) as Map<String, Object?>;
        processingBudget.ensureActive('request JSON decoded');
        final requestedTimeout = _timeout(request.uri.path, payload);
        responseBudget = BridgeExecutionBudget.start(
          requestedTimeout,
          clock: _monotonicClock,
        );
        final handlerBudget = responseBudget.narrowedTo(
          _BridgeExecutionTimeoutPolicy.handlerDuration(requestedTimeout),
        );
        handlerBudget.ensureActive('body timeout admission');
        _requireCurrentRequestWireShape(request.uri.path, payload);
        if (request.uri.path != '/health') {
          _requireExpectedBridgeInstanceId(payload);
        }
        final response = await _route(request.uri.path, payload, handlerBudget);
        if (request.uri.path != '/shutdown') {
          handlerBudget.ensureActive('handler response admission');
        }
        outcome = _BridgeHttpOutcome(
          200,
          response,
          closeBridgeAfterWrite: request.uri.path == '/shutdown',
        );
      }
    } on BridgeFailure catch (error) {
      outcome = _BridgeHttpOutcome(
        error.statusCode,
        codec.errorResponse(config, error.toError()),
      );
    } on TimeoutException {
      outcome = _BridgeHttpOutcome(
        409,
        _error(
          BridgeFailureCategory.operationTimeout,
          'Flutter bridge request timed out',
        ),
      );
    } on FormatException catch (error) {
      outcome = _BridgeHttpOutcome(
        400,
        _error(BridgeFailureCategory.protocolError, error.message),
      );
    } on ArgumentError catch (error) {
      outcome = _BridgeHttpOutcome(
        400,
        _error(
          BridgeFailureCategory.protocolError,
          error.message.toString(),
        ),
      );
    } catch (error, stackTrace) {
      outcome = _BridgeHttpOutcome(
        500,
        codec.errorResponse(
          config,
          BridgeError(
            category: BridgeFailureCategory.bridgeInternalError,
            message: error.toString(),
            exceptionClass: error.runtimeType.toString(),
            stackTrace: stackTrace.toString(),
          ),
        ),
      );
    }
    var closesAfterWrite = false;
    try {
      closesAfterWrite =
          outcome.closeBridgeAfterWrite && outcome.statusCode == 200;
      if (closesAfterWrite) {
        if (_lifecycle != _BridgeLifecycle.closing) {
          await _write(
            request,
            _BridgeHttpOutcome(
              503,
              _error(
                BridgeFailureCategory.bridgeUnavailable,
                'Scenario Runner Flutter bridge is closing',
              ),
            ),
            responseBudget,
          );
          return;
        }
      }
      await _write(request, outcome, responseBudget);
      if (closesAfterWrite) {
        scheduleMicrotask(() {
          unawaited(_closeAfterAdmittedRequests());
        });
      }
    } catch (_) {
      if (closesAfterWrite && _lifecycle == _BridgeLifecycle.closing) {
        _lifecycle = _BridgeLifecycle.open;
      }
      _abortResponse(request);
    }
  }

  Future<Map<String, Object?>> _route(String path, Map<String, Object?> payload,
      BridgeExecutionBudget budget) async {
    budget.ensureActive('endpoint routing');
    return switch (path) {
      '/health' => _health(budget),
      '/await-idle' => await _awaitIdle(budget),
      '/observe' => await _observe(payload, budget),
      '/snapshot' => await _snapshot(budget),
      '/tap-selector' => await _tapSelector(payload, budget),
      '/set-text-selector' => await _setTextSelector(payload, budget),
      '/set-focused-text' => await _setFocusedText(payload, budget),
      '/scroll-to-selector' => await _scrollToSelector(payload, budget),
      '/runtime-network/status' => await _networkBindingStatus(budget),
      '/runtime-network/register' =>
        await _networkBindingRegister(payload, budget),
      '/runtime-network/renew' => await _networkBindingRenew(payload, budget),
      '/runtime-network/quiesce' =>
        await _networkBindingQuiesce(payload, budget),
      '/runtime-network/bind' => await _networkBindingBind(payload, budget),
      '/runtime-network/terminal-quiesce' =>
        await _networkBindingTerminalQuiesce(payload, budget),
      '/runtime-network/restore' =>
        await _networkBindingRestore(payload, budget),
      '/runtime-start-barrier/status' => _startBarrierStatus(budget),
      '/runtime-start-barrier/activate' =>
        await _startBarrierActivate(payload, budget),
      '/shutdown' => await _shutdown(budget),
      _ => throw BridgeFailure(
          category: BridgeFailureCategory.protocolError,
          message: 'Unsupported endpoint: $path',
          statusCode: 404,
        ),
    };
  }

  Map<String, Object?> _health(BridgeExecutionBudget budget) {
    final networkBinding = _networkBindingController;
    final response = <String, Object?>{
      ...codec.healthResponse(
        config,
        additionalCapabilities: <String>[
          if (networkBinding?.isReady == true)
            applicationNetworkBindingCapability,
          if (_startBarrierController?.isReady == true)
            applicationStartBarrierCapability,
        ],
      ),
      'processHealth': 'ready',
      'networkBinding': <String, Object?>{
        'ready': networkBinding?.isReady == true,
        'protocol': applicationNetworkBindingCapability,
        'maxSerializedMutationMs': networkBinding?.isReady == true
            ? networkBinding!.maxSerializedMutationMilliseconds
            : null,
      },
      'startBarrier': <String, Object?>{
        'ready': _startBarrierController?.isReady == true,
        'protocol': applicationStartBarrierCapability,
        'state': _startBarrierController?.isActivated == true
            ? 'activated'
            : 'waiting',
      },
    };
    budget.ensureActive('health response');
    return response;
  }

  Map<String, Object?> _startBarrierStatus(BridgeExecutionBudget budget) {
    final response = _requireStartBarrierController().status();
    budget.ensureActive('start barrier status');
    return response;
  }

  Future<Map<String, Object?>> _startBarrierActivate(
    Map<String, Object?> payload,
    BridgeExecutionBudget budget,
  ) async {
    final network = await _requireNetworkBindingController().status();
    if (network['state'] != 'bound' ||
        network['authority'] == null ||
        network['sessionBinding'] == null) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.networkBindingConflict,
        message: 'Application network binding must be bound before startup',
      );
    }
    final transitionHash = network['transitionHash'];
    if (transitionHash is! String) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.protocolError,
        message: 'Application network binding transition hash is unavailable',
      );
    }
    final response = _requireStartBarrierController().activate(
      baselineId: _requiredString(payload, 'baselineId'),
      adapterId: _requiredString(payload, 'adapterId'),
      mappingDigest: _requiredString(payload, 'mappingDigest'),
      networkTransitionHash: transitionHash,
    );
    budget.ensureActive('start barrier activation');
    return response;
  }

  ApplicationStartBarrierController _requireStartBarrierController() {
    final controller = _startBarrierController;
    if (controller == null || !controller.isReady) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.bridgeUnavailable,
        message: 'Application start barrier is not ready',
        statusCode: 503,
      );
    }
    return controller;
  }

  String _requiredString(Map<String, Object?> payload, String field) {
    final value = payload[field];
    if (value is! String) throw ArgumentError('$field must be a string');
    return value;
  }

  Future<Map<String, Object?>> _networkBindingStatus(
    BridgeExecutionBudget budget,
  ) async {
    final controller = _requireNetworkBindingController();
    final response = await controller.status();
    budget.ensureActive('network binding status');
    return response;
  }

  Future<Map<String, Object?>> _networkBindingRegister(
    Map<String, Object?> payload,
    BridgeExecutionBudget budget,
  ) async {
    final response = await _requireNetworkBindingController().register(
      _networkBindingAuthority(payload),
      _networkBindingTtl(payload),
    );
    budget.ensureActive('network binding register');
    return response;
  }

  Future<Map<String, Object?>> _networkBindingRenew(
    Map<String, Object?> payload,
    BridgeExecutionBudget budget,
  ) async {
    final response = await _requireNetworkBindingController().renew(
      authority: _networkBindingAuthority(payload),
      targetLocalFencingEpoch: _requiredPositiveInt(
        payload,
        'targetLocalFencingEpoch',
      ),
      ttl: _networkBindingTtl(payload),
    );
    budget.ensureActive('network binding renew');
    return response;
  }

  Future<Map<String, Object?>> _networkBindingQuiesce(
    Map<String, Object?> payload,
    BridgeExecutionBudget budget,
  ) async {
    final response = await _requireNetworkBindingController().quiesce(
      authority: _networkBindingAuthority(payload),
      targetLocalFencingEpoch: _requiredPositiveInt(
        payload,
        'targetLocalFencingEpoch',
      ),
      expectedRouteRevision: _requiredNonNegativeInt(
        payload,
        'expectedRouteRevision',
      ),
    );
    budget.ensureActive('network binding quiesce');
    return response;
  }

  Future<Map<String, Object?>> _networkBindingBind(
    Map<String, Object?> payload,
    BridgeExecutionBudget budget,
  ) async {
    final response = await _requireNetworkBindingController().bind(
      authority: _networkBindingAuthority(payload),
      targetLocalFencingEpoch: _requiredPositiveInt(
        payload,
        'targetLocalFencingEpoch',
      ),
      expectedRouteRevision: _requiredNonNegativeInt(
        payload,
        'expectedRouteRevision',
      ),
      route: _networkBindingRoute(payload),
      sessionBinding: _networkBindingSession(payload),
    );
    budget.ensureActive('network binding bind');
    return response;
  }

  Future<Map<String, Object?>> _networkBindingTerminalQuiesce(
    Map<String, Object?> payload,
    BridgeExecutionBudget budget,
  ) async {
    final response = await _requireNetworkBindingController().terminalQuiesce(
      authority: _networkBindingAuthority(payload),
      targetLocalFencingEpoch: _requiredPositiveInt(
        payload,
        'targetLocalFencingEpoch',
      ),
      expectedRouteRevision: _requiredNonNegativeInt(
        payload,
        'expectedRouteRevision',
      ),
    );
    budget.ensureActive('network binding terminal quiesce');
    return response;
  }

  Future<Map<String, Object?>> _networkBindingRestore(
    Map<String, Object?> payload,
    BridgeExecutionBudget budget,
  ) async {
    final response = await _requireNetworkBindingController().restore(
      authority: _networkBindingAuthority(payload),
      targetLocalFencingEpoch: _requiredPositiveInt(
        payload,
        'targetLocalFencingEpoch',
      ),
      expectedRouteRevision: _requiredNonNegativeInt(
        payload,
        'expectedRouteRevision',
      ),
    );
    budget.ensureActive('network binding restore');
    return response;
  }

  ApplicationNetworkBindingController _requireNetworkBindingController() {
    final controller = _networkBindingController;
    if (controller == null || !controller.isReady) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.networkBindingNotReady,
        message: 'Application network binding is not ready',
        statusCode: 503,
      );
    }
    return controller;
  }

  ApplicationNetworkBindingAuthority _networkBindingAuthority(
    Map<String, Object?> payload,
  ) {
    final authority = payload['authority'];
    if (authority is! Map<String, Object?>) {
      throw ArgumentError('authority object is required');
    }
    if (!AppEmbeddedBridgeWireShapes.networkBindingAuthority
        .accepts(authority.keys)) {
      throw ArgumentError('authority does not match the current wire shape');
    }
    final runId = authority['runId'];
    final bindingId = authority['bindingId'];
    final proxyInstanceId = authority['proxyInstanceId'];
    if (runId is! String ||
        !_networkBindingIdentifier.hasMatch(runId) ||
        bindingId is! String ||
        !_networkBindingIdentifier.hasMatch(bindingId) ||
        proxyInstanceId is! String ||
        !_networkBindingIdentifier.hasMatch(proxyInstanceId)) {
      throw ArgumentError(
        'authority identifiers must use stable identifier syntax',
      );
    }
    return ApplicationNetworkBindingAuthority(
      runId: runId,
      bindingId: bindingId,
      proxyInstanceId: proxyInstanceId,
    );
  }

  ApplicationNetworkRoute _networkBindingRoute(
    Map<String, Object?> payload,
  ) {
    final route = payload['route'];
    if (route is! Map<String, Object?>) {
      throw ArgumentError('route object is required');
    }
    if (!AppEmbeddedBridgeWireShapes.networkBindingRoute.accepts(route.keys)) {
      throw ArgumentError('route does not match the current wire shape');
    }
    final host = route['host'];
    final port = route['port'];
    if (host is! String ||
        host.isEmpty ||
        host.length > 253 ||
        host.contains(RegExp(r'\s')) ||
        port is! int ||
        port <= 0 ||
        port > 65535) {
      throw ArgumentError('route host and port are invalid');
    }
    return ApplicationNetworkRoute(host: host, port: port);
  }

  ApplicationNetworkSessionBinding _networkBindingSession(
    Map<String, Object?> payload,
  ) {
    final session = payload['sessionBinding'];
    if (session is! Map<String, Object?>) {
      throw ArgumentError('sessionBinding object is required');
    }
    if (!AppEmbeddedBridgeWireShapes.networkBindingSession
        .accepts(session.keys)) {
      throw ArgumentError(
          'sessionBinding does not match the current wire shape');
    }
    final proxyInstanceId = session['proxyInstanceId'];
    final sessionId = session['sessionId'];
    final leaseId = session['leaseId'];
    final fencingToken = session['fencingToken'];
    final activationId = session['activationId'];
    if (proxyInstanceId is! String ||
        !_networkBindingIdentifier.hasMatch(proxyInstanceId) ||
        sessionId is! String ||
        !_networkBindingIdentifier.hasMatch(sessionId) ||
        leaseId is! String ||
        !_networkBindingIdentifier.hasMatch(leaseId) ||
        activationId is! String ||
        !_networkBindingIdentifier.hasMatch(activationId) ||
        fencingToken is! int ||
        fencingToken <= 0) {
      throw ArgumentError('sessionBinding fields are invalid');
    }
    return ApplicationNetworkSessionBinding(
      proxyInstanceId: proxyInstanceId,
      sessionId: sessionId,
      leaseId: leaseId,
      fencingToken: fencingToken,
      activationId: activationId,
    );
  }

  Duration _networkBindingTtl(Map<String, Object?> payload) {
    return Duration(milliseconds: _requiredPositiveInt(payload, 'ttlMs'));
  }

  int _requiredPositiveInt(Map<String, Object?> payload, String field) {
    return _requiredBoundedInt(
      payload,
      field,
      minimum: 1,
      requirement: 'a positive integer',
    );
  }

  int _requiredNonNegativeInt(Map<String, Object?> payload, String field) {
    return _requiredBoundedInt(
      payload,
      field,
      minimum: 0,
      requirement: 'a non-negative integer',
    );
  }

  int _requiredBoundedInt(
    Map<String, Object?> payload,
    String field, {
    required int minimum,
    required String requirement,
  }) {
    final value = payload[field];
    if (value is! int || value < minimum) {
      throw ArgumentError('$field must be $requirement');
    }
    return value;
  }

  Future<Map<String, Object?>> _awaitIdle(BridgeExecutionBudget budget) async {
    await _runProvider(
      budget,
      'await-idle provider execution',
      () => provider.awaitIdle(budget),
    );
    budget.ensureActive('await-idle completion');
    return <String, Object?>{
      'status': 'idle',
      'backend': bridgeBackend,
      'modelLevel': modelLevel,
    };
  }

  Future<Map<String, Object?>> _observe(
      Map<String, Object?> payload, BridgeExecutionBudget budget) async {
    budget.ensureActive('observe selector decode');
    final query = codec.observationQueryFromJson(payload);
    budget.ensureActive('observe query admission');
    final result = await _runProvider(
      budget,
      'selector query provider execution',
      () => provider.querySelectors(query, budget),
    );
    budget.ensureActive('observe response projection');
    final response = codec.queryResponse(config, result);
    budget.ensureActive('observe response projection completed');
    return response;
  }

  Future<Map<String, Object?>> _snapshot(BridgeExecutionBudget budget) async {
    budget.ensureActive('snapshot screen model admission');
    final model = await _runProvider(
      budget,
      'screen-model snapshot provider execution',
      () => provider.currentScreenModel(budget),
    );
    BridgeScreenModelShapePolicy.validate(model);
    budget.ensureActive('snapshot response');
    return codec.snapshotResponse(config, model);
  }

  Future<Map<String, Object?>> _tapSelector(
      Map<String, Object?> payload, BridgeExecutionBudget budget) async {
    final selector = _selector(payload, budget);
    budget.ensureActive('tap provider admission');
    final result = await _runProvider(
      budget,
      'tap provider execution',
      () => provider.tap(selector, budget),
    );
    _validateActionResult(result);
    budget.ensureActive('tap response');
    return codec.actionResponse(config, result);
  }

  Future<Map<String, Object?>> _setFocusedText(
      Map<String, Object?> payload, BridgeExecutionBudget budget) async {
    final text = payload['text'];
    if (text is! String) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.protocolError,
        message: 'set-focused-text requires string text',
        statusCode: 400,
      );
    }
    budget.ensureActive('set-focused-text provider admission');
    final result = await _runProvider(
      budget,
      'set-focused-text provider execution',
      () => provider.setFocusedText(text, budget),
    );
    _validateActionResult(result);
    budget.ensureActive('set-focused-text response');
    return codec.actionResponse(config, result);
  }

  Future<Map<String, Object?>> _setTextSelector(
      Map<String, Object?> payload, BridgeExecutionBudget budget) async {
    final selector = _selector(payload, budget);
    final text = payload['text'];
    if (text is! String) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.protocolError,
        message: 'set-text-selector requires string text',
        statusCode: 400,
      );
    }
    budget.ensureActive('set-text-selector provider admission');
    final result = await _runProvider(
      budget,
      'set-text-selector provider execution',
      () => provider.setTextSelector(selector, text, budget),
    );
    _validateActionResult(result);
    budget.ensureActive('set-text-selector response');
    return codec.actionResponse(config, result);
  }

  Future<Map<String, Object?>> _scrollToSelector(
      Map<String, Object?> payload, BridgeExecutionBudget budget) async {
    final gestureCap = _gestureCap(payload);
    final selector = _selector(payload, budget);
    final terminalVisibility = _terminalVisibility(payload);
    final progressTimeout = _progressTimeout(payload);
    if (terminalVisibility ==
        ScreenScrollTerminalVisibility.fullInteractionSafe) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.actionUnavailable,
        message:
            'Flutter screen model does not publish canonical interaction-safe geometry',
      );
    }
    budget.ensureActive('scroll provider admission');
    final progressBudget = budget.awaitingProgress(progressTimeout);
    final result = await _runProvider(
      progressBudget,
      'scroll provider execution',
      () => provider.scrollTo(
        selector,
        terminalVisibility,
        gestureCap,
        progressBudget,
      ),
    );
    _validateScrollToResult(result, gestureCap);
    budget.ensureActive('scroll response');
    return codec.scrollToResponse(config, result);
  }

  Future<Map<String, Object?>> _shutdown(
    BridgeExecutionBudget budget,
  ) async {
    budget.ensureActive('shutdown control-plane drain scheduling');
    final controlPlaneDrain = _controlPlaneRequestGate.run(() async {
      budget.ensureActive('shutdown control-plane drain');
      if (_lifecycle != _BridgeLifecycle.open &&
          _lifecycle != _BridgeLifecycle.terminalizationFailed) {
        throw const BridgeFailure(
          category: BridgeFailureCategory.bridgeUnavailable,
          message: 'Scenario Runner Flutter bridge is closing',
          statusCode: 503,
        );
      }
      _lifecycle = _BridgeLifecycle.closing;
      var terminalizationStarted = false;
      try {
        _shutdownLifecycleCommittedOverride?.call();
        terminalizationStarted = true;
        await _networkBindingController?.terminalize();
      } catch (_) {
        _lifecycle = terminalizationStarted
            ? _BridgeLifecycle.terminalizationFailed
            : _BridgeLifecycle.open;
        rethrow;
      }
    });
    if (!_shutdownControlDrainQueued.isCompleted) {
      _shutdownControlDrainQueued.complete();
    }
    await controlPlaneDrain;
    return <String, Object?>{'status': 'shutdownRequested'};
  }

  Future<void> _closeAfterAdmittedRequests() {
    return close();
  }

  void _completeClose() {
    _lifecycle = _BridgeLifecycle.closed;
    if (_closedNotified) return;
    _closedNotified = true;
    _onClosed?.call(_bridgeInstanceId);
  }

  bool _admitsPath(String path) {
    if (_lifecycle == _BridgeLifecycle.open) return true;
    if (_lifecycle != _BridgeLifecycle.terminalizationFailed) return false;
    return path == '/health' ||
        path == '/runtime-network/status' ||
        path == '/shutdown';
  }

  ScreenSelector _selector(
      Map<String, Object?> payload, BridgeExecutionBudget budget) {
    budget.ensureActive('selector decode');
    final selectorJson = payload['selector'];
    if (selectorJson is! Map<String, Object?>) {
      throw ArgumentError('selector object is required');
    }
    final selector = codec.selectorFromJson(selectorJson);
    budget.ensureActive('selector decoded');
    return selector;
  }

  int _gestureCap(Map<String, Object?> payload) {
    if (payload.containsKey('maxSwipes')) {
      throw ArgumentError('maxSwipes is not part of bridge protocol v9');
    }
    final gestureCap = payload['gestureCap'];
    if (gestureCap is! int || gestureCap < 1 || gestureCap > 32) {
      throw ArgumentError('gestureCap must be an integer in range 1..32');
    }
    return gestureCap;
  }

  ScreenScrollTerminalVisibility _terminalVisibility(
      Map<String, Object?> payload) {
    final visibility = payload['visibility'];
    if (visibility is! Map<String, Object?>) {
      throw ArgumentError('visibility object is required');
    }
    final kind = visibility['kind'];
    if (kind is! String) {
      throw ArgumentError('visibility kind is required');
    }
    return ScreenScrollTerminalVisibility.fromWireValue(kind);
  }

  void _validateActionResult(ScreenActionResult result) {
    BridgeScreenModelShapePolicy.validate(result.proofModel);
    BridgeScreenModelShapePolicy.validateSummaries(result.matchedNodes);
  }

  void _validateScrollToResult(ScreenScrollToResult result, int gestureCap) {
    BridgeScreenModelShapePolicy.validate(result.proofModel);
    BridgeScreenModelShapePolicy.validateSummaries(result.matchedNodes);
    final scrollBudget = result.scrollBudget;
    if (scrollBudget.requestedGestureCap != gestureCap ||
        scrollBudget.appliedGestureCap != gestureCap ||
        scrollBudget.performedSwipes < 0 ||
        scrollBudget.performedSwipes > gestureCap) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.protocolError,
        message:
            'Flutter scroll provider returned an incompatible gesture budget',
      );
    }
  }

  Future<T> _runProvider<T>(
    BridgeExecutionBudget budget,
    String phase,
    Future<T> Function() operation,
  ) async {
    try {
      budget.ensureActive('$phase admission');
      return await budget.awaitOperation(operation(), phase);
    } on TimeoutException {
      throw budget.timeoutFailure(phase);
    }
  }

  Duration _progressTimeout(Map<String, Object?> payload) {
    final value = _requiredPositiveInt(payload, 'progressTimeoutMs');
    if (value > _BridgeExecutionTimeoutPolicy.timerCapacityMs) {
      throw ArgumentError('progressTimeoutMs must fit timer capacity');
    }
    return Duration(milliseconds: value);
  }

  Duration _timeout(String path, Map<String, Object?> payload) {
    final value = payload['timeoutMs'];
    if (value == null) {
      return Duration(
        milliseconds: _BridgeExecutionTimeoutPolicy.defaultFor(path),
      );
    }
    if (value is! int) {
      throw ArgumentError('timeoutMs must be integer');
    }
    if (value < 1 || value > _BridgeExecutionTimeoutPolicy.timerCapacityMs) {
      throw ArgumentError(
        'timeoutMs must fit timer capacity',
      );
    }
    return Duration(milliseconds: value);
  }

  Future<String> _readBody(
    HttpRequest request,
    BridgeExecutionBudget budget,
    BridgeExecutionBudget admissionBudget,
  ) async {
    budget.ensureActive('request headers');
    final headerBytes = request.headers.toString().length;
    if (headerBytes > 16 * 1024) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.protocolError,
        message: 'HTTP headers are too large',
        statusCode: 400,
      );
    }
    final bytes = <int>[];
    final completion = Completer<void>();
    BridgeFailure? pendingFailure;
    StackTrace? pendingFailureStackTrace;
    StreamSubscription<List<int>>? subscription;
    Timer? readTimer;
    var rejecting = false;

    Future<void> rejectRead(Object error, StackTrace stackTrace) async {
      if (completion.isCompleted || rejecting) return;
      rejecting = true;
      readTimer?.cancel();
      try {
        final activeSubscription = subscription;
        if (activeSubscription != null) {
          final remaining =
              admissionBudget.remaining('request body cancellation');
          await activeSubscription.cancel().timeout(
                remaining,
                onTimeout: () => throw admissionBudget.timeoutFailure(
                  'request body cancellation',
                ),
              );
        }
      } catch (cancellationError, cancellationStackTrace) {
        _abortResponse(request);
        if (!completion.isCompleted) {
          completion.completeError(
            cancellationError,
            cancellationStackTrace,
          );
        }
        return;
      }
      if (!completion.isCompleted) {
        completion.completeError(error, stackTrace);
      }
    }

    subscription = request.listen(
      (chunk) {
        if (completion.isCompleted) return;
        bytes.addAll(chunk);
        if (bytes.length > 1024 * 1024) {
          unawaited(
            rejectRead(
              const BridgeFailure(
                category: BridgeFailureCategory.protocolError,
                message: 'HTTP body is too large',
                statusCode: 400,
              ),
              StackTrace.current,
            ),
          );
          return;
        }
        try {
          budget.ensureActive('request body chunk');
        } on BridgeFailure catch (error, stackTrace) {
          if (request.contentLength >= 0 &&
              bytes.length >= request.contentLength) {
            pendingFailure = error;
            pendingFailureStackTrace = stackTrace;
          } else {
            unawaited(rejectRead(error, stackTrace));
          }
        }
      },
      onError: (Object error, StackTrace stackTrace) {
        unawaited(rejectRead(error, stackTrace));
      },
      onDone: () {
        if (completion.isCompleted || rejecting) return;
        readTimer?.cancel();
        final failure = pendingFailure;
        if (failure != null) {
          completion.completeError(
            failure,
            pendingFailureStackTrace ?? StackTrace.current,
          );
        } else {
          completion.complete();
        }
      },
      cancelOnError: false,
    );
    final timer = Timer(
      budget.remaining('request body read'),
      () => unawaited(
        rejectRead(
          const BridgeFailure(
            category: BridgeFailureCategory.operationTimeout,
            message: 'Flutter bridge request exceeded its execution budget '
                'during request body read',
          ),
          StackTrace.current,
        ),
      ),
    );
    readTimer = timer;
    if (completion.isCompleted) {
      timer.cancel();
    }
    try {
      await completion.future;
    } finally {
      readTimer.cancel();
    }
    budget.ensureActive('request body decode');
    final body = utf8.decode(bytes);
    budget.ensureActive('request body decoded');
    return body;
  }

  Map<String, Object?> _error(
    String category,
    String message, {
    Map<String, String> parameters = const <String, String>{},
  }) {
    return codec.errorResponse(
      config,
      BridgeError(
        category: category,
        message: message,
        parameters: parameters,
      ),
    );
  }

  Future<void> _write(HttpRequest request, _BridgeHttpOutcome outcome,
      BridgeExecutionBudget budget) async {
    await const BridgeResponseWriter().write(
      transport: _HttpBridgeResponseTransport(request.response),
      statusCode: outcome.statusCode,
      body: _responseEnvelope(outcome.body),
      oversizedBody: _responseEnvelope(_error(
        BridgeFailureCategory.bridgeInternalError,
        'Flutter bridge response exceeds '
        '${BridgeResponseWriter.maximumBodyBytes} bytes',
        parameters: const <String, String>{
          'payloadPolicyReason':
              AppEmbeddedBridgePayloadPolicyReason.serializedResponseBytes,
        },
      )),
      shapeFailureBody: (failure) => _responseEnvelope(
        codec.errorResponse(config, failure.toError()),
      ),
      budget: budget,
    );
  }

  /// A single boundary attaches process identity to successes, errors and fallback bodies.
  Map<String, Object?> _responseEnvelope(Map<String, Object?> payload) {
    final response = <String, Object?>{
      ...payload,
      'backend': bridgeBackend,
      'modelLevel': modelLevel,
      'scope': scope,
      'bridgeInstanceId': _bridgeInstanceId,
    };
    if (payload['protocol'] == applicationNetworkBindingCapability &&
        payload.containsKey('operation') &&
        !AppEmbeddedBridgeWireShapes.networkBindingReceipt
            .accepts(response.keys)) {
      throw StateError('Application network binding receipt shape is invalid');
    }
    return response;
  }

  void _requireCurrentRequestWireShape(
    String path,
    Map<String, Object?> payload,
  ) {
    final shape = AppEmbeddedBridgeWireShapes.requestsByPath[path];
    if (shape != null && !shape.accepts(payload.keys)) {
      throw ArgumentError(
          'Request does not match the current bridge wire shape');
    }
  }

  void _requireExpectedBridgeInstanceId(Map<String, Object?> payload) {
    final expected = payload['expectedBridgeInstanceId'];
    if (expected is! String || !_bridgeInstanceIdPattern.hasMatch(expected)) {
      throw ArgumentError(
        'expectedBridgeInstanceId must be 32 lowercase hexadecimal characters',
      );
    }
    if (expected != _bridgeInstanceId) {
      throw const BridgeFailure(
        category: BridgeFailureCategory.bridgeInstanceMismatch,
        message:
            'expectedBridgeInstanceId does not match current bridge instance',
        statusCode: 409,
      );
    }
  }

  void _abortResponse(HttpRequest request) {
    _HttpBridgeResponseTransport(request.response).abort();
  }
}

abstract final class _BridgeExecutionTimeoutPolicy {
  static const timerCapacityMs = 0x7fffffff;
  static const responseTransportReserveMs = 100;

  static const requestAdmissionDefaultMs = 3000;
  static const requestProcessingDuration = Duration(
    milliseconds: requestAdmissionDefaultMs - responseTransportReserveMs,
  );
  static const healthDefaultMs = 3000;
  static const awaitIdleDefaultMs = 3000;
  static const selectorQueryDefaultMs = 3000;
  static const screenModelSnapshotDefaultMs = 3000;
  static const tapSelectorDefaultMs = 3000;
  static const setTextSelectorDefaultMs = 3000;
  static const setFocusedTextDefaultMs = 3000;
  static const scrollToSelectorDefaultMs = 3000;
  static const shutdownDefaultMs =
      ApplicationNetworkBindingTimingPolicy.endpointRequestMilliseconds;
  static const networkBindingDefaultMs =
      ApplicationNetworkBindingTimingPolicy.endpointRequestMilliseconds;
  static const unsupportedEndpointDefaultMs = 3000;

  static Duration handlerDuration(Duration requested) {
    final requestedMs = requested.inMilliseconds;
    if (requestedMs == 1) return requested;
    final responseReserve = min(
      responseTransportReserveMs,
      max(1, requestedMs ~/ 10),
    );
    return Duration(milliseconds: requestedMs - responseReserve);
  }

  static int defaultFor(String path) {
    return switch (path) {
      '/health' => healthDefaultMs,
      '/await-idle' => awaitIdleDefaultMs,
      '/observe' => selectorQueryDefaultMs,
      '/snapshot' => screenModelSnapshotDefaultMs,
      '/tap-selector' => tapSelectorDefaultMs,
      '/set-text-selector' => setTextSelectorDefaultMs,
      '/set-focused-text' => setFocusedTextDefaultMs,
      '/scroll-to-selector' => scrollToSelectorDefaultMs,
      '/runtime-network/status' ||
      '/runtime-network/register' ||
      '/runtime-network/renew' ||
      '/runtime-network/quiesce' ||
      '/runtime-network/bind' ||
      '/runtime-network/terminal-quiesce' ||
      '/runtime-network/restore' =>
        networkBindingDefaultMs,
      '/runtime-start-barrier/status' ||
      '/runtime-start-barrier/activate' =>
        networkBindingDefaultMs,
      '/shutdown' => shutdownDefaultMs,
      _ => unsupportedEndpointDefaultMs,
    };
  }
}

BridgeMonotonicClock _newMonotonicClock() {
  final stopwatch = Stopwatch()..start();
  return () => stopwatch.elapsed;
}

String _newBridgeInstanceId() {
  final random = Random.secure();
  return List<String>.generate(
    16,
    (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
  ).join();
}

final _bridgeInstanceIdPattern = RegExp(r'^[0-9a-f]{32}$');
final _networkBindingIdentifier =
    RegExp(r'^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$');

final class _BridgeHttpOutcome {
  const _BridgeHttpOutcome(
    this.statusCode,
    this.body, {
    this.closeBridgeAfterWrite = false,
  });

  final int statusCode;
  final Map<String, Object?> body;
  final bool closeBridgeAfterWrite;
}

/**
 * Each lane is deliberately fair. Graceful shutdown inserts a control-plane
 * barrier while holding the UI lane, then fences both lanes through lifecycle.
 */
final class _BridgeRequestGate {
  Future<void> _tail = Future<void>.value();

  Future<T> run<T>(Future<T> Function() operation) async {
    final predecessor = _tail;
    final completed = Completer<void>();
    _tail = completed.future;
    await predecessor;
    try {
      return await operation();
    } finally {
      completed.complete();
    }
  }
}

enum _BridgeLifecycle { open, closing, terminalizationFailed, closed }

final class _HttpBridgeResponseTransport implements BridgeResponseTransport {
  const _HttpBridgeResponseTransport(this._response);

  final HttpResponse _response;

  @override
  void prepare({required int statusCode, required int contentLength}) {
    _response.statusCode = statusCode;
    _response.headers.contentType = ContentType.json;
    _response.contentLength = contentLength;
  }

  @override
  void armDeadline(Duration remaining) {
    _response.deadline = remaining;
  }

  @override
  void add(List<int> bytes) {
    _response.add(bytes);
  }

  @override
  Future<void> flush() {
    return _response.flush();
  }

  @override
  Future<void> close() {
    return _response.close();
  }

  @override
  void abort() {
    try {
      _response.deadline = Duration.zero;
      unawaited(
        _response
            .detachSocket(writeHeaders: false)
            .then((socket) => socket.destroy())
            .catchError((Object _) {}),
      );
    } catch (_) {
      // The transport is already closed or detached.
    }
  }
}
