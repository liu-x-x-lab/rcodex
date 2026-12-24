import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/session_recent_pages.dart';

void main() {
  test('群实时进度与审批使用群会话路径', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final requests = <String>[];
    server.listen((request) async {
      requests.add('${request.method} ${request.uri}');
      if (request.method == 'POST') {
        expect(jsonDecode(await utf8.decoder.bind(request).join()), {
          'decision': 'approved',
        });
      }
      request.response.headers.contentType = ContentType.json;
      request.response.write(jsonEncode({
        'ok': true,
        'events': [
          {'message': {'type': 'session-output', 'sessionId': 's'}},
        ],
      }));
      await request.response.close();
    });
    const api = GatewayApi(requestTimeout: Duration(seconds: 2));
    final events = await api.fetchBotGroupSessionEvents(_config(server), 'g', 's');
    expect(events.single.type, 'session-output');
    await api.resolveBotGroupApproval(
      _config(server),
      'g',
      sessionId: 's',
      approvalId: 'a',
      decision: 'approved',
    );
    expect(requests, [
      'GET /botgroups/g/sessions/s/events?limit=60',
      'POST /botgroups/g/sessions/s/approvals/a/resolve',
    ]);
  });

  test('Events 分页解析逐轮文件数量与文件清单', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      request.response.statusCode = HttpStatus.ok;
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({
          'events': [
            {
              'message': {
                'type': 'session-output',
                'timestamp': '2026-09-29T02:00:00.000Z',
                'sessionId': 'session-1',
                'payload': {
                  'eventType': 'turn/completed',
                  'jsonPayload': {'turnId': 'turn-1'},
                },
              },
            },
          ],
          'hasMore': true,
          'nextBefore': '2026-09-29T01:59:00.000Z',
          'turnFileCounts': {'turn-1': 2},
          'turnFileChanges': {
            'turn-1': {
              'files': [
                {
                  'path': 'lib/one.dart',
                  'status': 'modified',
                  'insertions': 3,
                  'deletions': 1,
                  'hasLargeDiff': false,
                  'summary': '更新状态',
                },
              ],
              'totalCount': 2,
              'truncated': true,
            },
          },
        }),
      );
      await request.response.close();
    });

    final page = await const GatewayApi(
      requestTimeout: Duration(seconds: 1),
    ).fetchSessionEventPage(_config(server), 'session-1', limit: 400);

    expect(page.turnFileCounts, {'turn-1': 2});
    expect(page.turnFileChanges.keys, {'turn-1'});
    final summary = page.turnFileChanges['turn-1']!;
    expect(summary.totalCount, 2);
    expect(summary.truncated, isTrue);
    expect(summary.files.single.path, 'lib/one.dart');
  });

  test('Events 分页忽略非法文件摘要项', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      request.response.statusCode = HttpStatus.ok;
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({
          'events': const [],
          'hasMore': false,
          'turnFileCounts': {'': 1, 'turn-ok': '3', 'turn-bad': -1},
          'turnFileChanges': {
            '': {'files': const []},
            'turn-invalid': 'not-an-object',
          },
        }),
      );
      await request.response.close();
    });

    final page = await const GatewayApi(
      requestTimeout: Duration(seconds: 1),
    ).fetchSessionEventPage(_config(server), 'session-1');

    expect(page.turnFileCounts, {'turn-ok': 3});
    expect(page.turnFileChanges, isEmpty);
  });

  test('最近第二页无响应时超时结束，已交付首屏不被撤回或无限续读', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final boundaries = <String?>[];
    server.listen((request) async {
      final before = request.uri.queryParameters['before'];
      boundaries.add(before);
      if (before != null) return; // 模拟中继未返回第二页，保持连接悬挂。
      request.response.headers.contentType = ContentType.json;
      request.response.write(
        jsonEncode({
          'events': const [],
          'hasMore': true,
          'nextBefore': '2026-09-30T08:00:00Z',
        }),
      );
      await request.response.close();
    });
    const api = GatewayApi(requestTimeout: Duration(seconds: 1));
    final iterator = StreamIterator(
      readSessionRecentPages(
        loadPage: (limit, before) => api.fetchSessionEventPage(
          _config(server),
          'session-1',
          limit: limit,
          before: before,
        ),
      ),
    );
    addTearDown(iterator.cancel);

    expect(await iterator.moveNext(), isTrue);
    final deliveredFirstPage = iterator.current;
    await expectLater(
      iterator.moveNext(),
      throwsA(
        isA<Exception>().having(
          (error) => error.toString(),
          'message',
          contains('网关响应超时'),
        ),
      ),
    );
    expect(deliveredFirstPage.hasMore, isTrue);
    expect(boundaries, [null, '2026-09-30T08:00:00Z']);
  });
}

AuthConfig _config(HttpServer server) => AuthConfig(
  baseUrl: 'http://${server.address.address}:${server.port}',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);
