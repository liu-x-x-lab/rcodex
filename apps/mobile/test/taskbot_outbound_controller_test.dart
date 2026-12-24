import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/taskbots/state/taskbot_outbound_controller.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('失败消息不覆盖新草稿，重试防重，成功移除乐观条目', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    var calls = 0;
    server.listen((r) async {
      await r.drain<void>();
      calls++;
      r.response.statusCode = calls == 1 ? 400 : 200;
      r.response.write(
        calls == 1 ? '{"error":"bad_request"}' : '{"thread":{"messages":[]}}',
      );
      await r.response.close();
    });
    var draft = 'old';
    var accepted = 0;
    final bot = TaskBotModel.fromJson({'id': 'bot', 'provider': 'codex'});
    final c = TaskBotOutboundController(
      namespaceId: 'test',
      writer: AppDependencies.live().attachmentWriteThrough,
      api: const GatewayApi(),
      config: AuthConfig(
        baseUrl: 'http://127.0.0.1:${server.port}',
        username: 'user',
        token: 'test',
      ),
      bot: () => bot,
      providerId: () => null,
      saving: () => false,
      readDraft: () => draft,
      writeDraft: (v) => draft = v,
      errorToast: (_) {},
      limitToast: (_) {},
      pick: (_, _) async => [],
      beforeSend: () {},
      scroll: () {},
      onSent: (_, item) async {
        accepted++;
      },
    );
    addTearDown(c.dispose);
    final first = c.sendMessage();
    expect(c.pendingOutbound.single.content, 'old');
    draft = 'new';
    await first;
    final item = c.pendingOutbound.single;
    expect(item.failed, isTrue);
    c.editFailedOutbound(item.localId);
    expect(draft, 'new');
    expect(c.pendingOutbound, hasLength(1));
    final retry = c.retryPendingOutbound(item.localId);
    expect(c.isRetrying(item.localId), isTrue);
    expect(c.isRetrying('other'), isFalse);
    await Future.wait([
      retry,
      c.retryPendingOutbound(item.localId),
      c.retryPendingOutbound(item.localId),
    ]);
    expect(c.isRetrying(item.localId), isFalse);
    expect(calls, 2);
    expect(accepted, 1);
    expect(c.pendingOutbound, isEmpty);
    expect(draft, 'new');
  });
}
