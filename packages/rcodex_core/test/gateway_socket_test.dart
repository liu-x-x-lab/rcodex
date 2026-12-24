import 'dart:convert';
import 'dart:io';

import 'package:rcodex_core/rcodex_core.dart';
import 'package:test/test.dart';

void main() {
  test('纯 Dart 客户端沿用会话订阅和客户端身份协议', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    late Uri requestUri;
    String? authorization;
    server.listen((request) async {
      requestUri = request.uri;
      authorization = request.headers.value(HttpHeaders.authorizationHeader);
      final socket = await WebSocketTransformer.upgrade(request);
      socket.add('invalid event');
      socket.add(
        jsonEncode({
          'type': 'session-output',
          'sessionId': 'desktop-session',
          'timestamp': '2026-12-10T00:00:00Z',
          'payload': {'chunk': 'content'},
        }),
      );
    });

    final socket = GatewaySocket(
      loadClientInstanceId: () async => 'desktop-id',
    );
    addTearDown(socket.dispose);
    final event = await socket
        .connect(
          AuthConfig(
            baseUrl: 'http://127.0.0.1:${server.port}',
            username: '',
            token: 'test-token',
          ),
          sessionId: 'desktop-session',
          clientType: 'desktop',
        )
        .first
        .timeout(const Duration(seconds: 2));

    expect(event.payload?['chunk'], 'content');
    expect(requestUri.path, '/ws');
    expect(requestUri.queryParameters['sessionId'], 'desktop-session');
    expect(requestUri.queryParameters['clientInstanceId'], 'desktop-id');
    expect(requestUri.queryParameters['clientType'], 'desktop');
    expect(requestUri.queryParameters['viewId'], startsWith('desktop-'));
    expect(authorization, 'Bearer test-token');
  });
}
