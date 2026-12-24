import 'dart:convert';

import 'package:test/test.dart';
import 'package:rcodex_protocol/models/session_type.dart';
import 'package:rcodex_protocol/models/session_attachment.dart';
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

  test('首发暂存接受 201 和幂等 200，纯图正文保持为空', () async {
    var calls = 0;
    final api = GatewayApi(
      environment: _FakeEnv(
        MockClient((r) async {
          final body = jsonDecode(r.body);
          calls++;
          if (calls <= 2) {
            expect(r.url.path, '/sessions');
            expect(body['clientRequestId'], 'request');
            expect(body['hasAttachments'], true);
            expect(body['deferFirstTurn'], true);
            return http.Response(
              '{"session":{"id":"s","pendingFirstTurn":true}}',
              calls == 1 ? 201 : 200,
            );
          }
          expect(r.url.path, '/sessions/s/turns');
          expect(body['prompt'], '');
          expect(body['attachments'].single['id'], 'a');
          return http.Response('{"session":{"id":"s"}}', 200);
        }),
      ),
    );
    for (var i = 0; i < 2; i++) {
      final pending = await api.createSession(
        endpoint,
        sessionType: SessionType.assistant,
        prompt: '',
        deferFirstTurn: true,
        hasAttachments: true,
        clientRequestId: 'request',
      );
      expect(pending.pendingFirstTurn, true);
    }
    final session = await api.continueSession(
      endpoint,
      sessionId: 's',
      prompt: '',
      attachments: [
        SessionAttachmentModel.fromJson({'id': 'a'}),
      ],
    );
    expect(session.pendingFirstTurn, false);
    expect(calls, 3);
  });
}

final class _FakeEnv extends GatewayApiEnvironment {
  _FakeEnv(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}
