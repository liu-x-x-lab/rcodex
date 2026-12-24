import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('GatewayApi.fetchProviderQuotaSummary 请求 /providers/usage-summary?refresh=1', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));

    Uri? requestUri;
    server.listen((req) async {
      requestUri = req.uri;
      req.response.headers.contentType = ContentType.json;
      req.response.write(
        jsonEncode({
          'fetchedAt': '2026-11-28T01:00:00Z',
          'items': [
            {
              'providerId': 'openai-1',
              'providerName': '测试余额',
              'providerType': 'openai-compatible',
              'kind': 'balance',
              'snapshot': {'unit': 'USD', 'unlimited': true},
            },
          ],
        }),
      );
      await req.response.close();
    });

    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'tester',
      token: 'tok-1',
    );
    final result = await const GatewayApi().fetchProviderQuotaSummary(
      config,
      refresh: true,
    );
    expect(requestUri?.queryParameters['partial'], '1');
    expect(requestUri?.path, '/providers/usage-summary');
    expect(requestUri?.queryParameters['refresh'], '1');
    expect(result.items.single.balance?.unlimited, isTrue);
  });
}
