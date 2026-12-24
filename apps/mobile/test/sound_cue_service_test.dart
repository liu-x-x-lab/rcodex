import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('rcodex/sound_cue');

  testWidgets('内部执行不触发普通系统通道', (tester) async {
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });
    for (final type in [
      'session-status',
      'session-finished',
      'approval-requested',
      'input-requested',
    ]) {
      final event = GatewayEvent(
        type: type,
        timestamp: '2026-01-01',
        sessionId: 'internal',
        payload: const {
          'session': {'internalOrigin': 'botgroup', 'status': 'completed'},
        },
      );
      await ServiceRegistry.soundCue.playForEvent(event);
    }
    await tester.pump(const Duration(seconds: 2));
    expect(calls, isEmpty);
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('session-finished completed 会触发系统通知提醒', () async {
    SharedPreferences.setMockInitialValues({});
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });

    await ServiceRegistry.soundCue.playForEvent(
      const GatewayEvent(
        type: 'session-finished',
        sessionId: 'session-completed-1',
        timestamp: '2026-05-22T06:30:53.395Z',
        payload: {
          'sessionId': 'session-completed-1',
          'status': 'completed',
          'session': {
            'id': 'session-completed-1',
            'title': '测试完成提醒',
            'status': 'completed',
          },
        },
      ),
    );

    expect(calls, hasLength(1));
    expect(calls.single.method, 'showCueNotification');
    expect(calls.single.arguments, containsPair('type', 'sessionCompleted'));
    expect(calls.single.arguments, containsPair('title', 'rCodex 已完成'));
    expect(calls.single.arguments, containsPair('island', true));
  });

  test('session-finished 只有顶层 status 时也会触发完成提醒', () async {
    SharedPreferences.setMockInitialValues({});
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });

    await ServiceRegistry.soundCue.playForEvent(
      const GatewayEvent(
        type: 'session-finished',
        sessionId: 'session-completed-2',
        timestamp: '2026-05-22T07:30:53.395Z',
        payload: {'sessionId': 'session-completed-2', 'status': 'completed'},
      ),
    );

    expect(calls, hasLength(1));
    expect(calls.single.method, 'showCueNotification');
    expect(calls.single.arguments, containsPair('type', 'sessionCompleted'));
    expect(calls.single.arguments, containsPair('island', true));
  });

  test('通知正文优先使用最近需求文案', () async {
    SharedPreferences.setMockInitialValues({});
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });

    await ServiceRegistry.soundCue.playForEvent(
      const GatewayEvent(
        type: 'session-finished',
        sessionId: 'session-completed-latest-prompt',
        timestamp: '2026-05-22T07:45:53.395Z',
        payload: {
          'sessionId': 'session-completed-latest-prompt',
          'status': 'completed',
          'session': {
            'id': 'session-completed-latest-prompt',
            'title': '第一次需求标题',
            'latestPrompt': '最近一轮需求文案',
            'status': 'completed',
          },
        },
      ),
    );

    expect(calls, hasLength(1));
    expect(calls.single.arguments, containsPair('body', '最近一轮需求文案 已处理完成'));
    expect(calls.single.arguments, containsPair('island', true));
  });

  test('同一轮完成通过不同事件时间抵达时只播放一次', () async {
    SharedPreferences.setMockInitialValues({});
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });

    const payload = {
      'sessionId': 'session-completed-dedupe',
      'status': 'completed',
      'session': {
        'id': 'session-completed-dedupe',
        'title': '去重测试',
        'status': 'completed',
        'lastTurnFinishedAt': '2026-05-22T08:00:00.000Z',
      },
    };

    await ServiceRegistry.soundCue.playForEvent(
      const GatewayEvent(
        type: 'session-finished',
        sessionId: 'session-completed-dedupe',
        timestamp: '2026-05-22T08:00:01.000Z',
        payload: payload,
      ),
    );
    await ServiceRegistry.soundCue.playForEvent(
      const GatewayEvent(
        type: 'session-finished',
        sessionId: 'session-completed-dedupe',
        timestamp: '2026-05-22T08:00:02.000Z',
        payload: payload,
      ),
    );

    expect(calls, hasLength(1));
    expect(calls.single.arguments, containsPair('type', 'sessionCompleted'));
    expect(calls.single.arguments, containsPair('island', true));
  });

  test('终态快照缺少完成时间时按 lastUpdatedAt 跨事件去重', () async {
    SharedPreferences.setMockInitialValues({});
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });

    const session = {
      'id': 'session-completed-updated-at',
      'title': '终态时间去重',
      'status': 'completed',
      'lastUpdatedAt': '2026-05-22T08:05:00.000Z',
    };
    await ServiceRegistry.soundCue.playForEvent(
      const GatewayEvent(
        type: 'session-finished',
        sessionId: 'session-completed-updated-at',
        timestamp: '2026-05-22T08:05:01.000Z',
        payload: {
          'sessionId': 'session-completed-updated-at',
          'status': 'completed',
          'session': session,
        },
      ),
    );
    await ServiceRegistry.soundCue.playForEvent(
      const GatewayEvent(
        type: 'session-finished',
        sessionId: 'session-completed-updated-at',
        timestamp: '2026-05-22T08:05:02.000Z',
        payload: {
          'sessionId': 'session-completed-updated-at',
          'status': 'completed',
          'session': session,
        },
      ),
    );

    expect(calls, hasLength(1));
  });

  test('approval-requested 会允许 Android 尝试小米焦点通知', () async {
    SharedPreferences.setMockInitialValues({});
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });

    await ServiceRegistry.soundCue.playForEvent(
      const GatewayEvent(
        type: 'approval-requested',
        sessionId: 'session-approval-island',
        timestamp: '2026-07-02T11:00:00.000Z',
        payload: {
          'approval': {'id': 'approval-island-1', 'command': 'npm test'},
          'session': {'id': 'session-approval-island', 'title': '审批提醒'},
        },
      ),
    );

    expect(calls, hasLength(1));
    expect(calls.single.method, 'showCueNotification');
    expect(calls.single.arguments, containsPair('type', 'approvalRequested'));
    expect(calls.single.arguments, containsPair('island', true));
    expect(
      calls.single.arguments,
      containsPair('islandType', 'approvalRequested'),
    );
    expect(
      calls.single.arguments,
      containsPair('notificationKey', 'pending:session-approval-island'),
    );
  });

  test('待处理状态归零时按会话撤销授权通知', () async {
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });

    await ServiceRegistry.soundCue.dismissPendingActionNotifications(
      'session-clear-approval',
    );

    expect(calls, hasLength(1));
    expect(calls.single.method, 'cancelCueNotification');
    expect(
      calls.single.arguments,
      containsPair('notificationKey', 'pending:session-clear-approval'),
    );
  });

  test('input-requested 会按待处理事件触发焦点通知提醒', () async {
    SharedPreferences.setMockInitialValues({});
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return true;
        });

    await ServiceRegistry.soundCue.playForEvent(
      const GatewayEvent(
        type: 'input-requested',
        sessionId: 'session-input-island',
        timestamp: '2026-07-02T11:10:00.000Z',
        payload: {
          'request': {'id': 'input-island-1', 'summary': '请选择部署方式'},
        },
      ),
    );

    expect(calls, hasLength(1));
    expect(calls.single.method, 'showCueNotification');
    expect(calls.single.arguments, containsPair('type', 'approvalRequested'));
    expect(calls.single.arguments, containsPair('title', 'rCodex 需要回复'));
    expect(calls.single.arguments, containsPair('body', '请选择部署方式'));
    expect(calls.single.arguments, containsPair('island', true));
    expect(
      calls.single.arguments,
      containsPair('islandType', 'inputRequested'),
    );
  });

  test('小米焦点通知诊断会解析协议和样例参数', () async {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          expect(call.method, 'getXiaomiFocusDiagnostics');
          return {
            'protocol': 3,
            'canShowFocus': true,
            'canUseFocus': true,
            'sampleParam': '{"param_v2":{"param_island":{}}}',
          };
        });

    final diagnostics = await ServiceRegistry.soundCue
        .getXiaomiFocusDiagnostics();

    expect(diagnostics.protocol, 3);
    expect(diagnostics.canShowFocus, isTrue);
    expect(diagnostics.canUseFocus, isTrue);
    expect(diagnostics.sampleParam, contains('param_island'));
  });
}
