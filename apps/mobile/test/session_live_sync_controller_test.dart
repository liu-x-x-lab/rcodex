import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'session_detail_controller_fixture.dart';

void main() {
  const event = GatewayEvent(
    type: 'session-output',
    sessionId: 's',
    timestamp: '2026-12-19T10:00:00Z',
    payload: {
      'eventType': 'item/completed',
      'jsonPayload': {
        'turnId': 't',
        'item': {'type': 'agentMessage', 'text': '完成'},
      },
    },
  );
  testWidgets('WS 只绑定一次，重连补读快照，销毁只断开共享连接的当前会话', (tester) async {
    final f = DetailFixture();
    await f.live.bindSocket();
    await f.live.bindSocket();
    expect(f.socket.binds, 1);
    f.socket.connections.add(true);
    f.socket.events.add(event);
    await tester.pump();
    expect(f.events, [event]);
    expect(f.live.socketConnected, isTrue);
    expect(f.requests.single.session, isTrue);
    expect(f.requests.single.approvals, isFalse);
    f.dispose();
    expect(f.socket.disconnected, 's');
    expect(f.socket.events.hasListener, isFalse);
    expect(f.socket.connections.hasListener, isFalse);
  });
  test('读取设置期间释放，迟到结果不能重新建连', () async {
    final f = DetailFixture();
    final gate = Completer<bool>();
    f.loadRaw = () => gate.future;
    final pending = f.live.bindSocket();
    f.dispose();
    gate.complete(true);
    await pending;
    expect(f.socket.binds, 0);
  });
  testWidgets('离线回退按 5、10 秒退避，不重复排队，后台停表', (tester) async {
    final f = DetailFixture()..refresh = true;
    await f.live.bindSocket();
    f.live.syncLiveRefreshState();
    await tester.pump(const Duration(seconds: 4));
    expect(f.requests, isEmpty);
    await tester.pump(const Duration(seconds: 1));
    expect(f.requests, hasLength(1));
    await tester.pump(const Duration(seconds: 9));
    expect(f.requests, hasLength(1));
    await tester.pump(const Duration(seconds: 1));
    expect(f.requests, hasLength(2));
    f.foreground = false;
    f.live.syncLiveRefreshState();
    await tester.pump(const Duration(seconds: 20));
    expect(f.requests, hasLength(2));
    f.foreground = true;
    f.live.syncLiveRefreshState(forceStart: true);
    f.dispose();
  });
  testWidgets('终态等 600ms 补读，收到同回合最终消息则撤销', (tester) async {
    final f = DetailFixture();
    f.live.scheduleTerminalEventReconcile(
      detailSession(turn: 't'),
      detailSession(),
    );
    await tester.pump(const Duration(milliseconds: 599));
    expect(f.requests, isEmpty);
    f.live.observeCompleteFinalAgentMessage(event);
    await tester.pump(const Duration(seconds: 1));
    expect(f.requests, isEmpty);
    f.live.scheduleTerminalEventReconcile(
      detailSession(turn: 'other'),
      detailSession(),
    );
    await tester.pump(const Duration(milliseconds: 600));
    expect(f.requests.single.events, isTrue);
    expect(f.requests.single.session, isFalse);
    f.live.scheduleTerminalEventReconcile(
      detailSession(turn: 'last'),
      detailSession(),
    );
    f.dispose();
  });
  testWidgets('详情缓存合并连续写入，退出立即保存最后状态', (tester) async {
    final f = DetailFixture();
    f.data.appendOptimistic(
      prompt: 'a',
      isSteering: false,
      uploadedAttachments: [],
      pendingWorkspaceFileRefs: [],
    );
    f.cache.saveDetailCache();
    await tester.pump(const Duration(milliseconds: 300));
    f.cache.saveDetailCache();
    await tester.pump(const Duration(milliseconds: 300));
    expect(f.store.get('n', 's'), isNull);
    await tester.pump(const Duration(milliseconds: 200));
    expect(f.store.get('n', 's')?.showRawEvents, isFalse);
    f.data.showRawEvents = true;
    f.cache.saveDetailCache();
    f.dispose();
    expect(f.store.get('n', 's')?.showRawEvents, isTrue);
  });
}
