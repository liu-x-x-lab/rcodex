import 'package:flutter/widgets.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/computer_use/data/browser_api.dart';
import 'package:remote_vibecoding_mobile/features/computer_use/data/browser_updates.dart';
import 'package:remote_vibecoding_mobile/features/computer_use/state/browser_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';

void main() {
  test('回环网络验证能力、状态广播、先建流后审批、输入回执和后台断开', () async {
    final previous = HttpOverrides.current;
    TestWidgetsFlutterBinding.ensureInitialized();
    HttpOverrides.global = null;
    addTearDown(() => HttpOverrides.global = previous);
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      username: 'test',
      token: 'fixture',
    );
    const snapshot = {
      'gatewaySessionId': 'chat',
      'sessionId': 'task',
      'status': 'waiting_user',
    };
    final ordered = <String>[];
    final sockets = <WebSocket>[];
    final ready = Completer<void>(), ack = Completer<void>();
    server.listen((req) async {
      expect(req.headers.value('authorization'), 'Bearer fixture');
      expect(req.uri.queryParameters.containsKey('token'), isFalse);
      final path = req.uri.path;
      ordered.add(path);
      if (WebSocketTransformer.isUpgradeRequest(req)) {
        final ws = await WebSocketTransformer.upgrade(req);
        sockets.add(ws);
        if (path == '/console-ws') {
          ws.add(jsonEncode({'type': 'console-ready'}));
          ws.add(
            jsonEncode({
              'type': 'computer-use-updated',
              'payload': {'gatewaySessionId': 'chat', 'snapshot': snapshot},
            }),
          );
          ws.listen((_) {});
        } else {
          expect(path, '/computer-use/sessions/task/stream');
          ws.add(
            jsonEncode({
              'sessionId': 'task',
              'type': 'screen-state',
              'state': 'waiting_user',
              'seq': 1,
            }),
          );
          ws.listen((raw) {
            final input = jsonDecode(raw as String) as Json;
            expect(input['leaseId'], 'lease');
            ws.add(
              jsonEncode({
                'type': 'control-event',
                'event': 'input-ack',
                'sessionId': 'task',
                'inputSeq': input['seq'],
                'seq': 2,
              }),
            );
          });
        }
        return;
      }
      final response = req.response;
      response.headers.contentType = ContentType.json;
      if (path.endsWith('/capabilities')) {
        response.write(jsonEncode({'available': true}));
      } else if (path.endsWith('/active')) {
        expect(req.uri.queryParameters['gatewaySessionId'], 'chat');
        response.write(
          jsonEncode({
            'session': ordered.contains('/console-ws') ? snapshot : null,
          }),
        );
      } else {
        expect(path, '/sessions/chat/approvals/request/resolve');
        expect(jsonDecode(await utf8.decodeStream(req)), {
          'decision': 'approved',
        });
        response.write(
          jsonEncode({
            ...snapshot,
            'status': 'user_control',
            'lease': {
              'leaseId': 'lease',
              'expiresAt': DateTime.now()
                  .add(const Duration(minutes: 1))
                  .toIso8601String(),
            },
          }),
        );
      }
      await response.close();
    });
    final c = BrowserController(BrowserApi(config), (
      session: 'chat',
      bot: null,
      thread: null,
    ), updates: browserUpdates(config));
    addTearDown(c.dispose);
    c.addListener(() {
      if (!ready.isCompleted && c.showCard) ready.complete();
      if (c.control && c.stream?.out == 1 && !c.locked && !ack.isCompleted) {
        ack.complete();
      }
    });
    await ready.future.timeout(const Duration(seconds: 5));
    await c.approve('chat', 'request', 'task');
    expect(c.control, isTrue);
    expect(
      ordered.indexOf('/computer-use/sessions/task/stream'),
      lessThan(ordered.indexOf('/sessions/chat/approvals/request/resolve')),
    );
    expect(
      c.send({
        'type': 'keypress',
        'keys': ['Enter'],
      }),
      isTrue,
    );
    await ack.future.timeout(const Duration(seconds: 3));
    c.didChangeAppLifecycleState(AppLifecycleState.paused);
    expect(c.stream, isNull);
    for (final ws in sockets) {
      await ws.done.timeout(const Duration(seconds: 3));
    }
  });
}
