import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/drawer_live_activities.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/models/session_open_request.dart';
import 'package:remote_vibecoding_mobile/services/apns_push_service.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

const gateway = 'gw-1234567890abcdef';
const config = AuthConfig(
  baseUrl: 'https://relay.rcodex.org/$gateway',
  username: 'test',
  token: 'test',
  connectionMode: GatewayConnectionMode.primaryOnly,
);
const space = GatewayNamespace(id: 'one', name: 'test', config: config);
const state = GatewayNamespaceState(namespaces: [space], activeId: 'one');
const empty = GatewayNamespaceState(namespaces: [], activeId: null);
const route = {
  'targetType': 'session',
  'targetId': 's1',
  'gatewayId': gateway,
  'eventType': 'task_finished',
  'notificationKey': 'task:s1',
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  const channel = ApnsPushService.channel;
  const live = MethodChannel('rcodex/live_activity');
  late List<MethodCall> native;
  Future<void> emitLive(String method, Object data) async {
    await messenger.handlePlatformMessage(
      live.name,
      live.codec.encodeMethodCall(MethodCall(method, data)),
      null,
    );
    await pumpEventQueue();
  }

  late ApnsPushService service;
  late List<http.Request> requests;
  late bool allowed;
  bool rejectRegistration = false;
  late String token;
  Completer<void>? wait;
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    allowed = true;
    token = 'a' * 64;
    requests = [];
    native = [];
    messenger.setMockMethodCallHandler(live, (call) async {
      native.add(call);
      if (call.method == 'isSupportedAndEnabled') {
        return {
          'supported': true,
          'enabled': true,
          'supportsPushToStart': true,
        };
      }
      return null;
    });
    wait = null;
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'consumePendingLaunchRoute') return route;
      if (call.method == 'getPushToken') {
        return {'token': token, 'environment': 'sandbox'};
      }
      return allowed;
    });
    service = ApnsPushService(
      enabled: true,
      client: MockClient((r) async {
        requests.add(r);
        if (rejectRegistration && r.method == 'POST') {
          return http.Response('{}', 503);
        }
        if (r.method == 'POST') await wait?.future;
        return http.Response('{"ok":true}', 200);
      }),
    );
  });
  tearDown(() {
    service.dispose();
    messenger.setMockMethodCallHandler(channel, null);
    messenger.setMockMethodCallHandler(live, null);
  });
  Future<void> notify(String method, Object args) async {
    await messenger.handlePlatformMessage(
      channel.name,
      channel.codec.encodeMethodCall(MethodCall(method, args)),
      null,
    );
  }

  test('iOS 抽屉将对话人数和同一条拍板的发起者、问题与时间送往原生', () async {
    await service.start(state, (_) {});
    final drawer = DrawerLiveActivities(service, space);
    drawer.botsUpdated([
      TaskBotModel.fromJson({'id': 'bot', 'name': '测试', 'stats': {'runningChatCount': 2}}),
    ]);
    await pumpEventQueue();
    final bot = native.last.arguments as Map;
    expect(bot['phaseLabel'], '对话中');
    expect(bot['activeWorkers'], 2);
    drawer.groupsUpdated([
      BotGroupModel.fromJson({'id': 'group', 'name': '设计', 'stats': {
        'activeWorkerCount': 3,
        'pendingAsks': [
          {'seq': 1, 'question': '旧问题'},
          {'seq': 2, 'question': '上线吗', 'senderName': '产品',
           'options': ['是', '否'], 'createdAt': '2025-01-01T00:00:00Z'},
        ],
      }}),
    ]);
    await pumpEventQueue();
    final group = native.last.arguments as Map;
    expect(group['phaseLabel'], '等待拍板');
    expect(group['activeWorkers'], 3);
    expect(group['pendingCount'], 2);
    expect(group['actorName'], '产品');
    expect(group['stepText'], '上线吗');
    expect(group['startedAtEpochSec'], 1735689600);
  });

  test('不发送邮箱、重复空间或非法步骤对', () async {
    await service.start(state, (_) {});
    service.activity(space, 'session', 's1', 'running',
        title: 'test', actorName: 'a@b.com', stepCurrent: 3, stepTotal: 2);
    await pumpEventQueue();
    final data = native.last.arguments as Map;
    for (final key in ['actorName', 'stepCurrent', 'stepTotal', 'spaceName']) {
      expect(data.containsKey(key), isFalse);
    }
  });

  test('iOS 三类活动允许详情，隐私时仅发送通用信息', () async {
    await service.start(state, (_) {});
    expect(service.supportsLiveUpdates, isFalse);
    for (final hidden in [false, true]) {
      if (hidden) await service.setHideLockScreenDetails(true);
      for (final type in ['session', 'botgroup', 'taskbot']) {
        service.activity(space, type, 'a', 'running',
            title: '设计', phase: '测试', step: '检查', actorName: '成员',
            activeWorkers: 2, pendingCount: 101, stepCurrent: 1, stepTotal: 3);
        await pumpEventQueue();
        final data = native.last.arguments as Map;
        expect(data['hideDetails'], hidden);
        for (final field in {
          'spaceName': 'test', 'actorName': '成员', 'stepText': '检查',
          'activeWorkers': 2, 'pendingCount': 99, 'stepCurrent': 1, 'stepTotal': 3,
        }.entries) {
          if (hidden) {
            expect(data.containsKey(field.key), isFalse);
          } else {
            expect(data[field.key], field.value);
          }
        }
        if (hidden) {
          expect(data['phaseLabel'], '任务进行中');
          expect(data['title'], isNot('设计'));
        }
      }
    }
  });

  test('多项审批重放去重，逐项处理后才恢复', () async {
    await service.start(state, (_) {});
    for (final (kind, id, count) in [
      ('requested', 'a', 1), ('requested', 'b', 2), ('requested', 'b', 2),
      ('resolved', 'a', 1), ('resolved', 'b', null)
    ]) {
      service.sessionActivity(space, GatewayEvent(
        type: 'approval-$kind', timestamp: '', sessionId: 's',
        payload: {'approval': {'id': id, 'command': 'private'}},
      ));
      await pumpEventQueue();
      final data = native.last.arguments as Map;
      expect(data['pendingCount'], count);
      expect(data['status'], count == null ? 'running' : 'waiting_approval');
      expect(data.toString(), isNot(contains('private')));
    }
  });

  test('超级岛摘要仅在允许详情时发送空间、人数和脱敏步骤', () async {
    messenger.setMockMethodCallHandler(live, (call) async {
      native.add(call);
      if (call.method == 'isSupportedAndEnabled') {
        return {'supported': true, 'enabled': true, 'backend': 'android_live_updates'};
      }
      return null;
    });
    await service.start(state, (_) {});
    Future<Map> send(String step) async {
      service.activity(space, 'botgroup', 'g1', 'waiting_decision',
          title: '设计', phase: '等待拍板', activeWorkers: 3, step: step,
          startedAt: '2025-01-01T00:00:00Z');
      await pumpEventQueue();
      return native.last.arguments as Map;
    }
    final rich = await send('甲' * 73);
    expect(service.supportsLiveUpdates, isTrue);
    expect(rich['spaceName'], 'test');
    expect(rich['activeWorkers'], 3);
    expect(rich['stepText'], '${'甲' * 71}…');
    expect(rich['startedAtEpochSec'], 1735689600);
    expect((await send('查看 /tmp/private'))['stepText'], '有待拍板选项，点击处理');
    service.activity(space, 'botgroup', 'g1', 'running', step: '目录：/home/private');
    await pumpEventQueue();
    expect((native.last.arguments as Map).containsKey('startedAtEpochSec'), isFalse);
    expect((native.last.arguments as Map).containsKey('stepText'), isFalse);
    await service.setHideLockScreenDetails(true);
    final hidden = await send('内部问题');
    for (final key in ['spaceName', 'activeWorkers', 'stepText']) {
      expect(hidden.containsKey(key), isFalse);
    }
    expect(hidden.toString(), isNot(contains('设计')));
  });

  test('Android 仅同步本地活动，开关、隐私与节点清理独立于 APNs', () async {
    final calls = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      return null;
    });
    service = ApnsPushService(
      enabled: false,
      liveEnabled: true,
      client: MockClient((request) async {
        requests.add(request);
        return http.Response('{}', 200);
      }),
    );
    await service.start(state, (_) {});
    expect(service.trackingLive, isTrue);
    service.activity(space, 'botgroup', 'g1', 'waiting_decision', title: '设计');
    await pumpEventQueue();
    expect(native.last.arguments, containsPair('namespaceId', 'one'));
    expect(native.last.arguments, containsPair('hideDetails', false));
    await service.setHideLockScreenDetails(true);
    service.sessionActivity(
      space,
      const GatewayEvent(
        type: 'session-started',
        timestamp: '2025-01-01T00:00:00Z',
        sessionId: 's1',
        payload: {
          'session': {'title': '隐藏内容'},
        },
      ),
    );
    await pumpEventQueue();
    expect(native.last.arguments, containsPair('hideDetails', true));
    expect(native.last.arguments, containsPair('namespaceId', 'one'));
    expect(native.last.arguments.toString(), isNot(contains('隐藏内容')));
    service.activity(space, 'session', 's1', 'idle');
    await pumpEventQueue();
    expect(native.last.method, 'endActivity');
    expect(native.last.arguments, containsPair('namespaceId', 'one'));
    await service.setLiveEnabled(false);
    expect(service.trackingLive, isFalse);
    expect((await service.activitySettings()).$3, isFalse);
    await service.setLiveEnabled(true);
    expect(service.trackingLive, isTrue);
    await service.updateSpaces(empty);
    await pumpEventQueue();
    expect(native.last.method, 'endAllActivities');
    expect(native.any((c) => c.method.startsWith('observe')), isFalse);
    expect(calls, isEmpty);
    expect(requests, isEmpty);
  });

  test('冷启动和热点击支持三类目标，拒绝错节点及无效路由', () async {
    final opened = <SessionOpenRequest?>[];
    await service.start(state, opened.add);
    for (final kind in ['botgroup', 'taskbot']) {
      await notify('onNotificationTap', {...route, 'targetType': kind});
    }
    expect(opened.map((e) => e?.targetKind), [
      'session',
      'botgroup',
      'taskbot',
    ]);
    expect(opened.last?.namespaceId, 'one');
    for (final invalid in [
      {'gatewayId': 'other'},
      {'targetType': 'url'},
      {'targetId': '../x'},
    ]) {
      expect(ApnsPushService.parseRoute({...route, ...invalid}, state), isNull);
    }
    final two = GatewayNamespaceState(
      namespaces: [
        space,
        GatewayNamespace(
          name: 'second',
          id: 'two',
          config: config.copyWith(baseUrl: 'https://example.org'),
        ),
      ],
      activeId: 'two',
    );
    expect(ApnsPushService.parseRoute(route, two)?.namespaceId, 'one');
    expect(
      ApnsPushService.parseRoute({...route}..remove('gatewayId'), two),
      isNull,
    );
  });
  test('轮换复用匿名标识，拒绝重复注册，关闭提醒解绑', () async {
    await service.start(state, (_) {});
    await service.refresh();
    expect(requests.single.url.path, '/$gateway/app/push/devices');
    expect(requests.single.headers['Authorization'], 'Bearer test');
    final body = jsonDecode(requests.single.body) as Map<String, dynamic>;
    expect(body['deviceToken'], token);
    expect(body['detailMode'], 'summary');
    expect(
      body['deviceId'],
      await LocalStorageService().loadClientInstanceId(),
    );
    expect(body['deviceId'], matches(RegExp(r'^[a-zA-Z0-9._:-]{1,128}$')));
    token = 'b' * 64;
    await notify('onPushToken', {'token': token, 'environment': 'sandbox'});
    expect(requests.length, 2);
    expect(
      (jsonDecode(requests.last.body) as Map)['deviceId'],
      body['deviceId'],
    );
    await (await SharedPreferences.getInstance()).setBool(
      'sound_cues_enabled',
      false,
    );
    await service.refresh();
    expect(requests.last.method, 'DELETE');
    expect(requests.last.url.path, endsWith('/devices/${body["deviceId"]}'));
  });
  test('未授权及退出后不提交令牌，系统撤权解绑', () async {
    final clientId = await LocalStorageService().loadClientInstanceId();
    allowed = false;
    await service.start(state, (_) {});
    expect(requests, isEmpty);
    allowed = true;
    await service.refresh();
    expect((jsonDecode(requests.single.body) as Map)['deviceId'], clientId);
    allowed = false;
    await service.refresh();
    expect(requests.map((r) => r.method), ['POST', 'DELETE']);
    await service.updateSpaces(empty);
    final count = requests.length;
    allowed = true;
    await service.refresh();
    expect(requests.length, count);
  });
  test('重启后撤权仅解绑已注册节点，成功后不重复删除', () async {
    await service.start(state, (_) {});
    final id = await LocalStorageService().loadClientInstanceId();
    service.dispose();
    allowed = false;
    final two = GatewayNamespaceState(
      namespaces: [
        space,
        GatewayNamespace(
          id: 'two',
          name: 'other',
          config: config.copyWith(baseUrl: 'https://example.org'),
        ),
      ],
      activeId: 'one',
    );
    for (var i = 0; i < 2; i++) {
      service = ApnsPushService(
        enabled: true,
        client: MockClient((r) async {
          requests.add(r);
          return http.Response('{"ok":true}', 200);
        }),
      );
      await service.start(two, (_) {});
      service.dispose();
    }
    expect(requests.map((r) => r.method), ['POST', 'DELETE']);
    expect(requests.last.url.path, '/$gateway/app/push/devices/$id');
  });
  test('注册失败不标记为已绑定，删除空间不发解绑请求', () async {
    service = ApnsPushService(
      enabled: true,
      client: MockClient((r) async {
        requests.add(r);
        return http.Response('{}', 503);
      }),
    );
    await service.start(state, (_) {});
    await service.updateSpaces(empty);
    expect(requests.single.method, 'POST');
  });
  test('退出时等待在途注册再解绑', () async {
    wait = Completer<void>();
    final started = service.start(state, (_) {});
    await pumpEventQueue();
    expect(requests.single.method, 'POST');
    final removed = service.updateSpaces(empty);
    wait!.complete();
    await Future.wait([started, removed]);
    expect(requests.map((r) => r.method), ['POST', 'DELETE']);
  });
  test('解绑失败明确通知，保持关闭时重试直到成功', () async {
    var failures = 0;
    service = ApnsPushService(
      enabled: true,
      client: MockClient((r) async {
        requests.add(r);
        return http.Response('{"ok":true}', requests.length == 2 ? 503 : 200);
      }),
    );
    await service.start(state, (_) {}, onUnbindFailure: () => failures++);
    allowed = false;
    await service.refresh();
    expect(failures, 1);
    await service.refresh();
    await service.refresh();
    expect(requests.map((r) => r.method), ['POST', 'DELETE', 'DELETE']);
  });
  test('实时进度只对已注册空间提交', () async {
    await service.start(state, (_) {});
    await service.registerLiveActivityToken(
      config: config,
      targetType: 'session',
      targetId: 's1',
      activityPushToken: 'c' * 64,
      environment: 'sandbox',
    );
    expect(requests.last.url.path, endsWith('/live-activities'));
    await service.unregisterLiveActivityToken(config, 's1');
    expect(requests.last.method, 'DELETE');
    expect(requests.last.url.path, endsWith('/live-activities/s1'));
    expect(
      requests.last.url.queryParameters['deviceId'],
      await LocalStorageService().loadClientInstanceId(),
    );
  });
  test('实时活动令牌轮换，旧回调不解绑新实例，关闭只清实时活动', () async {
    await service.start(state, (_) {});
    expect(await service.activitySettings(), (true, true, true));
    expect(native.map((c) => c.method), contains('observeActivities'));
    await emitLive('onPushToStartToken', 'c' * 64);
    await emitLive('onPushToStartToken', 'd' * 64);
    expect(
      (jsonDecode(requests.last.body) as Map)['liveActivityStartToken'],
      'd' * 64,
    );
    final payload = {
      ...route,
      'activityId': 'new',
      'activityPushToken': 'e' * 64,
    };
    await emitLive('onActivityPushToken', payload);
    expect(requests.last.url.path, endsWith('/live-activities'));
    expect((jsonDecode(requests.last.body) as Map)['tokenKind'], 'update');
    final count = requests.length;
    await emitLive('onActivityEnded', {...payload, 'activityId': 'old'});
    expect(requests.length, count);
    await service.setLiveEnabled(false);
    expect(native.map((c) => c.method), contains('endAllActivities'));
    expect(requests.last.url.path, endsWith('/live-activities/s1'));
    expect(requests.last.method, 'DELETE');
    final lastDevice = requests.lastWhere(
      (r) => r.url.path.endsWith('/devices'),
    );
    expect(lastDevice.method, 'POST');
    expect(
      jsonDecode(lastDevice.body),
      containsPair('liveActivityStartToken', null),
    );
    await emitLive('onActivityPushToken', payload);
    expect(requests.last.method, 'DELETE');
    expect(await service.activitySettings(), (true, true, false));
  });

  test('隐私偏好持久化并触发设备同步，摘要保留真实阶段和时间', () async {
    await service.start(state, (_) {});
    expect(await service.loadHideLockScreenDetails(), isFalse);
    await service.setHideLockScreenDetails(true);
    expect(await service.loadHideLockScreenDetails(), isTrue);
    expect(
      jsonDecode(requests.last.body),
      containsPair('detailMode', 'private'),
    );
    await service.refresh();
    expect(requests, hasLength(2));
    await service.setHideLockScreenDetails(false);
    expect(
      jsonDecode(requests.last.body),
      containsPair('detailMode', 'summary'),
    );
    service.sessionActivity(
      space,
      const GatewayEvent(
        type: 'session-started',
        timestamp: '2025-01-01T00:00:00Z',
        sessionId: 's1',
        payload: {
          'session': {'title': '发布任务'},
        },
      ),
    );
    service.sessionActivity(
      space,
      const GatewayEvent(
        type: 'session-plan-updated',
        timestamp: '',
        sessionId: 's1',
        payload: {
          'steps': [
            {'status': 'inProgress', 'step': '检查构建'},
          ],
        },
      ),
    );
    service.activity(
      space,
      'taskbot',
      't1',
      'running',
      title: 'sk-123456789',
      step: 'https://example.com',
    );
    await pumpEventQueue();
    final updates = native
        .where((c) => c.method == 'startOrUpdateActivity')
        .map((c) => c.arguments as Map)
        .toList();
    expect(updates.first['phaseLabel'], '思考规划');
    expect(updates[1]['stepCurrent'], 0);
    expect(updates[1]['stepTotal'], 1);
    expect(updates[1]['title'], '发布任务');
    expect(updates[1]['stepText'], '0/1 · 检查构建');
    expect(updates[1]['startedAtEpochSec'], 1735689600);
    expect(updates.last['title'], '智能体任务');
    expect(updates.last.containsKey('stepText'), isFalse);
  });

  test('同步失败保留本机隐私设置并在刷新时重试', () async {
    await service.start(state, (_) {});
    rejectRegistration = true;
    try {
      await expectLater(
        service.setHideLockScreenDetails(true),
        throwsStateError,
      );
    } finally {
      rejectRegistration = false;
    }
    expect(await service.loadHideLockScreenDetails(), isTrue);
    await service.refresh();
    expect(requests, hasLength(3));
    expect(
      jsonDecode(requests.last.body),
      containsPair('detailMode', 'private'),
    );
  });

  test('前台进度只传脱敏状态，首次无百分比，真实计划变更及终态可达', () async {
    await service.start(state, (_) {});
    await service.setHideLockScreenDetails(true);
    void send(String type, Map<String, dynamic> payload) {
      service.sessionActivity(
        space,
        GatewayEvent(
          type: type,
          timestamp: '',
          sessionId: 's1',
          payload: payload,
        ),
      );
    }

    send('session-started', {
      'session': {'id': 's1', 'title': 'private'},
    });
    send('session-plan-updated', {
      'steps': [
        {'status': 'completed', 'step': 'private'},
        {'status': 'pending'},
      ],
    });
    send('approval-requested', {});
    send('session-finished', {'status': 'completed'});
    await pumpEventQueue();
    final updates = native
        .where((c) => c.method == 'startOrUpdateActivity')
        .map((c) => c.arguments as Map)
        .toList();
    expect(updates.map((m) => m['status']), [
      'running',
      'running',
      'waiting_approval',
      'completed',
    ]);
    expect(updates.first.containsKey('progress'), isFalse);
    expect(updates[1]['progress'], 50);
    expect(updates.first['title'], '会话任务');
    expect(updates.first['startedAtEpochSec'], isA<int>());
    expect(
      updates.last['startedAtEpochSec'],
      updates.first['startedAtEpochSec'],
    );
    expect(updates.every((m) => !m.containsKey('stepText')), isTrue);
    expect(updates.toString(), isNot(contains('private')));
    await service.updateSpaces(empty);
    expect(native.last.method, 'endAllActivities');
    expect(requests.last.method, 'DELETE');
  });

  test('旧系统隐藏开关，深链拒绝陌生节点', () async {
    messenger.setMockMethodCallHandler(live, null);
    await service.start(state, (_) {});
    expect((await service.activitySettings()).$1, isFalse);
    expect(service.trackingLive, isFalse);
    final data = {...route, 'eventType': 'live_activity'};
    expect(ApnsPushService.parseRoute(data, state)?.sessionId, 's1');
    expect(
      ApnsPushService.parseRoute({...data, 'gatewayId': 'other'}, state),
      isNull,
    );
  });
  test('直连仅在节点身份一致后交接远程活动令牌', () async {
    final direct = space.copyWith(
      config: config.copyWith(baseUrl: 'https://example.org'),
    );
    service = ApnsPushService(
      enabled: true,
      client: MockClient((r) async {
        requests.add(r);
        if (r.method == 'GET') {
          return http.Response(
            jsonEncode({
              'relayE2ee': {'gatewayId': gateway},
            }),
            200,
          );
        }
        return http.Response('{"ok":true}', 200);
      }),
    );
    await service.start(
      GatewayNamespaceState(namespaces: [direct], activeId: direct.id),
      (_) {},
    );
    final payload = {
      ...route,
      'activityId': 'new',
      'activityPushToken': 'e' * 64,
    };
    await emitLive('onActivityPushToken', {
      ...payload,
      'gatewayId': 'gw-1111111111111111',
    });
    expect(requests.last.method, 'GET');
    await emitLive('onActivityPushToken', payload);
    expect(requests.last.url.path, endsWith('/live-activities'));
    expect(
      requests.where((r) => r.url.path.endsWith('/live-activities')).length,
      1,
    );
  });
}
