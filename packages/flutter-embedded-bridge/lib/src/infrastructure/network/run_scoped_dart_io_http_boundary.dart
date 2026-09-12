import 'dart:io';

import '../../application/application_network_binding.dart';

/// Fail-closed process boundary for Flutter dependencies that instantiate
/// `dart:io` [HttpClient] directly.
///
/// Installation replaces the process-wide [HttpOverrides] in a quiesced state.
/// Every request resolves the current run-scoped [ApplicationNetworkRoute];
/// application-supplied proxy selectors and connection factories cannot bypass
/// that route. Network transitions close every live transport before the new
/// state is published.
final class RunScopedDartIoHttpBoundary
    extends TransactionalApplicationNetworkBindingConsumer {
  RunScopedDartIoHttpBoundary._(
    this._previousOverrides,
    this._installedOverrides, {
    required this.startupRoute,
    required super.timing,
  });

  static const ApplicationNetworkBindingConsumerTiming defaultTiming =
      ApplicationNetworkBindingConsumerTiming(
    maxPreparationDuration: Duration(milliseconds: 100),
    maxCommitDuration: Duration(milliseconds: 50),
    maxCancellationDuration: Duration(milliseconds: 50),
    maxForceQuiesceDuration: Duration(milliseconds: 50),
  );

  final HttpOverrides? _previousOverrides;
  final _ProcessHttpOverrides _installedOverrides;
  final ApplicationNetworkRoute? startupRoute;
  final _clients = <_BoundHttpClient>{};
  ApplicationNetworkRoute? _route;
  ApplicationNetworkRoute? _routeBeforeTransition;
  var _acceptingRequests = false;
  var _acceptedBeforeTransition = false;
  var _transitionInProgress = false;
  var _disposed = false;

  bool get isAcceptingRequests => _acceptingRequests && !_transitionInProgress;

  ApplicationNetworkRoute? get route => _route;

  /// Installs one process-wide boundary and leaves all direct HTTP egress
  /// blocked until the bridge commits a run-scoped route.
  static RunScopedDartIoHttpBoundary installQuiesced({
    ApplicationNetworkBindingConsumerTiming timing = defaultTiming,
    ApplicationNetworkRoute? startupRoute,
  }) {
    final previousOverrides = HttpOverrides.current;
    if (previousOverrides is _ProcessHttpOverrides) {
      throw StateError('Process HTTP network boundary is already installed.');
    }
    late final RunScopedDartIoHttpBoundary boundary;
    final installedOverrides = _ProcessHttpOverrides(
      createClient: (context) => boundary._createClient(context),
    );
    boundary = RunScopedDartIoHttpBoundary._(
      previousOverrides,
      installedOverrides,
      startupRoute: startupRoute,
      timing: timing,
    );
    HttpOverrides.global = installedOverrides;
    boundary._restoreStartupRoute();
    return boundary;
  }

  @override
  Future<void> prepareTransition() {
    _requireActive();
    if (_transitionInProgress) {
      throw StateError('Process HTTP transition is already in progress.');
    }
    _transitionInProgress = true;
    _acceptedBeforeTransition = _acceptingRequests;
    _routeBeforeTransition = _route;
    _acceptingRequests = false;
    for (final client in _clients.toList(growable: false)) {
      client.closeActiveTransport();
    }
    return Future<void>.value();
  }

  @override
  void commitQuiescedTransition() {
    _requireTransition();
    _route = null;
    _transitionInProgress = false;
  }

  @override
  ApplicationNetworkBindingConsumerMutation prepareRestore() =>
      ApplicationNetworkBindingPreparedMutation(
        ready: prepareTransition(),
        commit: _restoreStartupRoute,
        cancel: cancelTransition,
      );

  void _restoreStartupRoute() {
    _route = startupRoute;
    _acceptingRequests = startupRoute != null;
    _transitionInProgress = false;
  }

  @override
  void commitRouteTransition(ApplicationNetworkRoute route) {
    _requireTransition();
    _route = route;
    _transitionInProgress = false;
    _acceptingRequests = true;
  }

  @override
  void cancelTransition() {
    _requireTransition();
    _route = _routeBeforeTransition;
    _acceptingRequests = _acceptedBeforeTransition;
    _transitionInProgress = false;
  }

  @override
  void forceQuiesce() {
    _requireActive();
    _route = null;
    _acceptingRequests = false;
    _transitionInProgress = false;
    for (final client in _clients.toList(growable: false)) {
      client.closeActiveTransport();
    }
  }

  /// Restores the override that preceded installation.
  ///
  /// Disposal is intentionally fail-closed when another owner replaced the
  /// process override: restoring an older override out of order would silently
  /// bypass that newer owner.
  void dispose() {
    if (_disposed) return;
    forceQuiesce();
    if (!identical(HttpOverrides.current, _installedOverrides)) {
      throw StateError(
        'Process HTTP network boundary lost ownership of HttpOverrides.',
      );
    }
    _disposed = true;
    HttpOverrides.global = _previousOverrides;
  }

  _BoundHttpClient _createClient(SecurityContext? context) {
    _requireActive();
    late final _BoundHttpClient client;
    client = _BoundHttpClient(
      boundary: this,
      createDelegate: () =>
          _previousOverrides?.createHttpClient(context) ??
          _DefaultHttpOverrides().createHttpClient(context),
      onClose: () => _clients.remove(client),
    );
    _clients.add(client);
    return client;
  }

  ApplicationNetworkRoute _requireRoute() {
    _requireActive();
    final activeRoute = _route;
    if (!isAcceptingRequests || activeRoute == null) {
      throw StateError('Process HTTP network boundary is quiesced.');
    }
    return activeRoute;
  }

  void _requireTransition() {
    _requireActive();
    if (!_transitionInProgress) {
      throw StateError('Process HTTP transition is not prepared.');
    }
  }

  void _requireActive() {
    if (_disposed) {
      throw StateError('Process HTTP network boundary is disposed.');
    }
  }
}

final class _ProcessHttpOverrides extends HttpOverrides {
  _ProcessHttpOverrides({
    required this.createClient,
  });

  final HttpClient Function(SecurityContext? context) createClient;

  @override
  HttpClient createHttpClient(SecurityContext? context) =>
      createClient(context);
}

final class _DefaultHttpOverrides extends HttpOverrides {}

final class _BoundHttpClient implements HttpClient {
  _BoundHttpClient({
    required this.boundary,
    required this.createDelegate,
    required this.onClose,
  });

  final RunScopedDartIoHttpBoundary boundary;
  final HttpClient Function() createDelegate;
  final void Function() onClose;
  HttpClient? _delegate;
  var _closed = false;

  Duration _idleTimeout = const Duration(seconds: 15);
  Duration? _connectionTimeout;
  int? _maxConnectionsPerHost;
  var _autoUncompress = true;
  String? _userAgent;
  Future<bool> Function(Uri, String, String?)? _authenticate;
  Future<bool> Function(String, int, String, String?)? _authenticateProxy;
  bool Function(X509Certificate, String, int)? _badCertificateCallback;
  Function(String)? _keyLog;
  final _credentials =
      <({Uri url, String realm, HttpClientCredentials credentials})>[];
  final _proxyCredentials = <({
    String host,
    int port,
    String realm,
    HttpClientCredentials credentials,
  })>[];

  HttpClient get _activeDelegate {
    if (_closed) {
      throw StateError('HTTP client is closed.');
    }
    final route = boundary._requireRoute();
    final client = _delegate ??= _createConfiguredDelegate();
    client.findProxy = (_) => 'PROXY ${_formatProxyAuthority(route)}';
    return client;
  }

  HttpClient _createConfiguredDelegate() {
    final client = createDelegate()
      ..idleTimeout = _idleTimeout
      ..connectionTimeout = _connectionTimeout
      ..maxConnectionsPerHost = _maxConnectionsPerHost
      ..autoUncompress = _autoUncompress
      ..userAgent = _userAgent
      ..authenticate = _authenticate
      ..authenticateProxy = _authenticateProxy
      ..badCertificateCallback = _badCertificateCallback
      ..keyLog = _keyLog;
    for (final credential in _credentials) {
      client.addCredentials(
        credential.url,
        credential.realm,
        credential.credentials,
      );
    }
    for (final credential in _proxyCredentials) {
      client.addProxyCredentials(
        credential.host,
        credential.port,
        credential.realm,
        credential.credentials,
      );
    }
    return client;
  }

  void closeActiveTransport() {
    _delegate?.close(force: true);
    _delegate = null;
  }

  @override
  Duration get idleTimeout => _idleTimeout;

  @override
  set idleTimeout(Duration value) {
    _idleTimeout = value;
    _delegate?.idleTimeout = value;
  }

  @override
  Duration? get connectionTimeout => _connectionTimeout;

  @override
  set connectionTimeout(Duration? value) {
    _connectionTimeout = value;
    _delegate?.connectionTimeout = value;
  }

  @override
  int? get maxConnectionsPerHost => _maxConnectionsPerHost;

  @override
  set maxConnectionsPerHost(int? value) {
    _maxConnectionsPerHost = value;
    _delegate?.maxConnectionsPerHost = value;
  }

  @override
  bool get autoUncompress => _autoUncompress;

  @override
  set autoUncompress(bool value) {
    _autoUncompress = value;
    _delegate?.autoUncompress = value;
  }

  @override
  String? get userAgent => _userAgent;

  @override
  set userAgent(String? value) {
    _userAgent = value;
    _delegate?.userAgent = value;
  }

  @override
  Future<HttpClientRequest> open(
    String method,
    String host,
    int port,
    String path,
  ) =>
      _activeDelegate.open(method, host, port, path);

  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) =>
      _activeDelegate.openUrl(method, url);

  @override
  Future<HttpClientRequest> get(String host, int port, String path) =>
      _activeDelegate.get(host, port, path);

  @override
  Future<HttpClientRequest> getUrl(Uri url) => _activeDelegate.getUrl(url);

  @override
  Future<HttpClientRequest> post(String host, int port, String path) =>
      _activeDelegate.post(host, port, path);

  @override
  Future<HttpClientRequest> postUrl(Uri url) => _activeDelegate.postUrl(url);

  @override
  Future<HttpClientRequest> put(String host, int port, String path) =>
      _activeDelegate.put(host, port, path);

  @override
  Future<HttpClientRequest> putUrl(Uri url) => _activeDelegate.putUrl(url);

  @override
  Future<HttpClientRequest> delete(String host, int port, String path) =>
      _activeDelegate.delete(host, port, path);

  @override
  Future<HttpClientRequest> deleteUrl(Uri url) =>
      _activeDelegate.deleteUrl(url);

  @override
  Future<HttpClientRequest> patch(String host, int port, String path) =>
      _activeDelegate.patch(host, port, path);

  @override
  Future<HttpClientRequest> patchUrl(Uri url) => _activeDelegate.patchUrl(url);

  @override
  Future<HttpClientRequest> head(String host, int port, String path) =>
      _activeDelegate.head(host, port, path);

  @override
  Future<HttpClientRequest> headUrl(Uri url) => _activeDelegate.headUrl(url);

  @override
  set authenticate(
    Future<bool> Function(Uri url, String scheme, String? realm)? value,
  ) {
    _authenticate = value;
    _delegate?.authenticate = value;
  }

  @override
  void addCredentials(
    Uri url,
    String realm,
    HttpClientCredentials credentials,
  ) {
    _credentials.add((url: url, realm: realm, credentials: credentials));
    _delegate?.addCredentials(url, realm, credentials);
  }

  @override
  set connectionFactory(
    Future<ConnectionTask<Socket>> Function(
      Uri url,
      String? proxyHost,
      int? proxyPort,
    )? value,
  ) {
    if (value != null) {
      throw StateError(
        'Custom HTTP connection factories are disabled by the '
        'run-scoped network boundary.',
      );
    }
  }

  @override
  set findProxy(String Function(Uri url)? value) {
    // Compatibility with libraries that configure their own HttpClient.
    // The run-scoped route remains authoritative for every request.
  }

  @override
  set authenticateProxy(
    Future<bool> Function(String host, int port, String scheme, String? realm)?
        value,
  ) {
    _authenticateProxy = value;
    _delegate?.authenticateProxy = value;
  }

  @override
  void addProxyCredentials(
    String host,
    int port,
    String realm,
    HttpClientCredentials credentials,
  ) {
    _proxyCredentials.add((
      host: host,
      port: port,
      realm: realm,
      credentials: credentials,
    ));
    _delegate?.addProxyCredentials(host, port, realm, credentials);
  }

  @override
  set badCertificateCallback(
    bool Function(X509Certificate cert, String host, int port)? value,
  ) {
    _badCertificateCallback = value;
    _delegate?.badCertificateCallback = value;
  }

  @override
  set keyLog(Function(String line)? value) {
    _keyLog = value;
    _delegate?.keyLog = value;
  }

  @override
  void close({bool force = false}) {
    if (_closed) return;
    _closed = true;
    _delegate?.close(force: force);
    _delegate = null;
    onClose();
  }
}

String _formatProxyAuthority(ApplicationNetworkRoute route) {
  final host = route.host.contains(':') && !route.host.startsWith('[')
      ? '[${route.host}]'
      : route.host;
  return '$host:${route.port}';
}
