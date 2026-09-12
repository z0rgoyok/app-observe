import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:scenario_runner_flutter_embedded_bridge/scenario_runner_flutter_bridge.dart';
import 'package:test/test.dart';

void main() {
  group('RunScopedDartIoHttpBoundary', () {
    late HttpOverrides? originalOverrides;
    late RunScopedDartIoHttpBoundary boundary;

    setUp(() {
      originalOverrides = HttpOverrides.current;
      HttpOverrides.global = _DefaultHttpOverrides();
      boundary = RunScopedDartIoHttpBoundary.installQuiesced();
    });

    tearDown(() {
      boundary.dispose();
      HttpOverrides.global = originalOverrides;
    });

    test('blocks direct HttpClient before a run-scoped route is committed',
        () async {
      final client = HttpClient();
      addTearDown(client.close);

      expect(
        () => client.getUrl(Uri.parse('http://production.invalid/image.png')),
        throwsStateError,
      );
    });

    test('forces every direct HttpClient request through the active route',
        () async {
      final proxy = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => proxy.close(force: true));
      final receivedRequest = Completer<HttpRequest>();
      final subscription = proxy.listen((request) {
        if (!receivedRequest.isCompleted) {
          receivedRequest.complete(request);
        }
        request.response
          ..statusCode = HttpStatus.ok
          ..write('proxied')
          ..close();
      });
      addTearDown(subscription.cancel);

      final bind = boundary.prepareBind(
        ApplicationNetworkRoute(
          host: proxy.address.address,
          port: proxy.port,
        ),
      );
      await bind.ready;
      bind.commit();
      final client = HttpClient()..findProxy = (_) => 'DIRECT';
      addTearDown(client.close);

      final response = await (await client.getUrl(
        Uri.parse('http://production.invalid/image.png'),
      ))
          .close();
      final body = await utf8.decodeStream(response);

      expect(body, 'proxied');
      expect((await receivedRequest.future).uri.host, 'production.invalid');

      final quiesce = boundary.prepareQuiesce();
      await quiesce.ready;
      quiesce.commit();
      expect(
        () => client.getUrl(Uri.parse('http://production.invalid/next.png')),
        throwsStateError,
      );
    });

    test('cancel restores the previously committed route', () async {
      const route = ApplicationNetworkRoute(
        host: '127.0.0.1',
        port: 43123,
      );
      final bind = boundary.prepareBind(route);
      await bind.ready;
      bind.commit();

      final transition = boundary.prepareQuiesce();
      await transition.ready;
      transition.cancel();

      expect(boundary.isAcceptingRequests, isTrue);
      expect(boundary.route, same(route));
    });

    test('forceQuiesce closes the route without a prepared transition', () {
      boundary.forceQuiesce();

      expect(boundary.isAcceptingRequests, isFalse);
      expect(boundary.route, isNull);
    });

    test('rejects a custom connection factory that could bypass the route', () {
      final client = HttpClient();
      addTearDown(client.close);

      expect(
        () => client.connectionFactory =
            (_, __, ___) => throw UnsupportedError('not called'),
        throwsStateError,
      );
    });

    test('refuses out-of-order override restoration', () {
      HttpOverrides.global = _OtherHttpOverrides();

      expect(boundary.dispose, throwsStateError);
      HttpOverrides.global = originalOverrides;
      originalOverrides = HttpOverrides.current;
      boundary = RunScopedDartIoHttpBoundary.installQuiesced();
    });
  });
}

final class _DefaultHttpOverrides extends HttpOverrides {}

final class _OtherHttpOverrides extends HttpOverrides {}
