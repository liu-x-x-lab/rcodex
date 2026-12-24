import 'dart:convert';

import 'package:test/test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';

import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';

void main() {
  const endpoint = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'tester',
    token: 'tok',
  );

  test('三接口同源、测试草稿不改快照、凭据只发显式更新', () async {
    final snapshot = {
      'mode': 'manual',
      'enabled': true,
      'effectiveSource': 'manual',
      'httpProxy': '',
      'httpsProxy': '',
      'allProxy': 'http://127.0.0.1:7890',
      'auth': {'username': 'alice', 'hasPassword': true},
      'noProxy': ['example.local'],
      'builtinNoProxy': ['localhost'],
      'bypassPrivateNetworks': true,
      'proxyRelayWs': false,
      'envPreview': {
        'hasEnvProxy': false,
        'httpProxyMasked': null,
        'httpsProxyMasked': null,
        'allProxyMasked': null,
      },
      'activeLongLivedRuntimes': ['codex-app-server'],
      'updatedAt': '',
    };
    final calls = <String>[];
    final api = GatewayApi(
      environment: _FakeEnv(
        MockClient((r) async {
          calls.add('${r.method} ${r.url.path}');
          if (r.method == 'POST') {
            final body = jsonDecode(r.body);
            expect(body['draft']['allProxy'], 'socks5h://127.0.0.1:7891');
            expect(body['draft'], isNot(contains('password')));
            expect(body, isNot(contains('targetUrl')));
            return http.Response(
              jsonEncode({
                'ok': true,
                'viaProxy': true,
                'statusCode': 204,
                'targetUrl': 'https://example.com',
                'latencyMs': 148,
                'proxyProtocol': 'socks5h',
                'message': 'ok',
                'errorCode': null,
                'hint': null,
              }),
              200,
            );
          }
          if (r.method == 'PUT') expect(jsonDecode(r.body)['clearAuth'], true);
          return http.Response(jsonEncode(snapshot), 200);
        }),
      ),
    );
    final saved = await api.fetchSystemProxySettings(endpoint);
    expect(saved.toJson(), snapshot);
    const draft = NetworkProxyUpdateInput(
      mode: NetworkProxyMode.manual,
      httpProxy: '',
      httpsProxy: '',
      allProxy: 'socks5h://127.0.0.1:7891',
      username: '',
      clearAuth: true,
      noProxy: [],
      bypassPrivateNetworks: true,
      proxyRelayWs: false,
    );
    expect(
      (await api.testSystemProxySettings(endpoint, draft: draft)).latencyMs,
      148,
    );
    expect(saved.auth.hasPassword, isTrue);
    expect(
      (await api.updateSystemProxySettings(
        endpoint,
        draft,
      )).activeLongLivedRuntimes,
      ['codex-app-server'],
    );
    expect(calls, [
      'GET /console-api/system/proxy',
      'POST /console-api/system/proxy/test',
      'PUT /console-api/system/proxy',
    ]);
  });

  test('空密码保留，清除认证不发送密码', () {
    Map<String, dynamic> input(String password, bool clear) =>
        NetworkProxyUpdateInput(
          mode: NetworkProxyMode.manual,
          httpProxy: '',
          httpsProxy: '',
          allProxy: 'socks5h://127.0.0.1:7891',
          noProxy: [],
          bypassPrivateNetworks: true,
          proxyRelayWs: false,
          username: 'a',
          password: password,
          clearAuth: clear,
        ).toJson();
    expect(input('', false), isNot(contains('password')));
    expect(input('x', true), isNot(contains('password')));
    expect(input('x', false)['password'], 'x');
  });
}

final class _FakeEnv extends GatewayApiEnvironment {
  _FakeEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
