import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/screens/botgroup_detail_screen.dart';
import 'package:remote_vibecoding_mobile/screens/taskbot_detail_screen.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_drawer_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/drawer_category_tabs.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/input_request_card.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_drawer_tile.dart';
import 'package:shared_preferences/shared_preferences.dart';

Map<String, dynamic> _sampleInputJson({
  String id = 'inp-1',
  String question = '请选择部署目标环境',
}) => {
  'id': id,
  'sessionId': 'sess-runtime-1',
  'status': 'pending',
  'summary': question,
  'transport': 'acp-elicitation',
  'isBlocking': true,
  'createdAt': '2026-12-13T12:00:00Z',
  'questions': [
    {
      'id': 'q-env',
      'header': '环境',
      'question': question,
      'isOther': false,
      'isSecret': false,
      'multiSelect': false,
      'options': [
        {'label': 'Staging', 'description': '预发测试环境'},
        {'label': 'Production', 'description': '线上生产环境'},
      ],
    },
  ],
};

void main() {
  test('TaskBot 与 BotGroup 模型正确解析 pendingInput 与 pendingInputCount', () {
    final bot = TaskBotModel.fromJson({
      'id': 'bot-1',
      'name': '部署助手',
      'provider': 'antigravity',
      'enabled': true,
      'stats': {'pendingInputCount': 2},
    });
    expect(bot.stats.pendingInputCount, 2);
    expect(bot.needsAttention, isTrue);

    final thread = TaskBotChatThread.fromJson({
      'id': 'primary',
      'botId': 'bot-1',
      'title': '主对话',
      'status': 'waiting_input',
      'pendingInput': _sampleInputJson(id: 'inp-thread'),
      'messages': const [],
    });
    expect(thread.isBusy, isTrue);
    expect(thread.pendingInput?.id, 'inp-thread');
    expect(thread.pendingInput?.isPending, isTrue);

    final task = TaskBotActiveTask.fromJson({
      'id': 'task-1',
      'title': '发布巡检',
      'status': 'waiting_input',
      'pendingInput': _sampleInputJson(id: 'inp-task'),
    });
    expect(task.isRunning, isTrue);
    expect(task.pendingInput?.id, 'inp-task');

    final group = BotGroupModel.fromJson({
      'id': 'group-1',
      'name': '上线群',
      'stats': {'pendingInputCount': 1},
    });
    expect(group.stats.pendingInputCount, 1);

    final activity = BotGroupLiveActivityModel.fromJson({
      'botId': 'bot-1',
      'botName': '前端',
      'status': 'waiting_input',
      'label': '等待你回答：请选择部署目标环境',
      'pendingInput': _sampleInputJson(id: 'inp-group'),
    });
    expect(activity.pendingInput?.id, 'inp-group');
    expect(activity.pendingInput?.questions.single.options.length, 2);
  });

  testWidgets('抽屉列表项与 Tab 提醒点对齐 pendingInputCount 待回答高亮', (tester) async {
    final bot = TaskBotModel.fromJson({
      'id': 'bot-input',
      'name': '问答助手',
      'provider': 'antigravity',
      'enabled': true,
      'activeSummary': '等待你回答：请选择环境',
      'stats': {'pendingInputCount': 1},
    });
    final groupWaitingInput = BotGroupModel.fromJson({
      'id': 'group-input',
      'name': '研发协作群',
      'stats': {'pendingInputCount': 1},
    });
    final groupIdle = BotGroupModel.fromJson({
      'id': 'group-idle',
      'name': '空闲群',
      'stats': {'lastMessageAt': '2026-12-13T12:10:00Z'},
    });

    expect(
      resolveBotGroupsTabAlertTone([groupIdle, groupWaitingInput]),
      DrawerTabAlertTone.warning,
    );
    expect(
      sortDrawerBotGroupsForTab([groupIdle, groupWaitingInput]).first.id,
      'group-input',
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Column(
            children: [
              TaskBotDrawerTile(bot: bot, onOpen: () {}),
              BotGroupDrawerTile(group: groupWaitingInput, onOpen: () {}),
            ],
          ),
        ),
      ),
    );

    expect(find.text('待回答'), findsNWidgets(2));
    expect(
      find.byKey(const ValueKey('drawer-botgroup-pending-input-group-input')),
      findsOneWidget,
    );
  });

  testWidgets('TaskBotDetailScreen 复用 InputRequestCard、去重触觉并提交 resolve', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final previousOverrides = HttpOverrides.current;
    HttpOverrides.global = null;
    final haptics = <String>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'HapticFeedback.vibrate') {
          haptics.add(call.arguments?.toString() ?? 'default');
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );

    final server = (await tester.runAsync(
      () => HttpServer.bind(InternetAddress.loopbackIPv4, 0),
    ))!;
    addTearDown(() async {
      await tester.runAsync(() => server.close(force: true));
      HttpOverrides.global = previousOverrides;
    });

    var resolved = false;
    Map<String, dynamic>? submittedPayload;
    String? resolvePath;

    server.listen((req) async {
      final path = req.uri.path;
      dynamic body = <String, dynamic>{'ok': true};
      if (path == '/taskbots/bot-1/chat') {
        body = {
          'ok': true,
          'thread': {
            'id': 'primary',
            'botId': 'bot-1',
            'title': '主对话',
            'status': resolved ? 'idle' : 'waiting_input',
            if (!resolved) 'pendingInput': _sampleInputJson(id: 'inp-bot-1'),
            'messages': const [],
          },
          'activeTasks': const [],
        };
      } else if (path == '/taskbots/bot-1/chat/inputs/inp-bot-1/resolve') {
        resolvePath = path;
        final raw = await utf8.decoder.bind(req).join();
        submittedPayload = jsonDecode(raw) as Map<String, dynamic>;
        resolved = true;
        body = {
          'ok': true,
          'request': {
            ..._sampleInputJson(id: 'inp-bot-1'),
            'status': 'submitted',
            'revision': 2,
          },
        };
      } else if (path == '/models') {
        body = {'providers': const []};
      }
      req.response.persistentConnection = false;
      req.response.statusCode = 200;
      req.response.headers.contentType = ContentType.json;
      req.response.write(jsonEncode(body));
      await req.response.close();
    });

    final bot = TaskBotModel.fromJson({
      'id': 'bot-1',
      'name': '测试智能体',
      'provider': 'antigravity',
      'enabled': true,
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotDetailScreen(
          config: AuthConfig(
            baseUrl: 'http://127.0.0.1:${server.port}',
            username: 'tester',
            token: 'tok',
          ),
          bot: bot,
        ),
      ),
    );

    for (var i = 0; i < 40; i += 1) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 20));
      if (find.byType(InputRequestCard).evaluate().isNotEmpty) break;
    }

    expect(find.byType(InputRequestCard), findsOneWidget);
    expect(find.text('请选择部署目标环境'), findsOneWidget);
    expect(haptics.length, 1);

    await tester.tap(find.text('回答问题'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Staging'));
    await tester.pump();
    await tester.tap(find.text('提交回答'));
    for (var i = 0; i < 40; i += 1) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 20));
      if (find.byType(InputRequestCard).evaluate().isEmpty) break;
    }
    await tester.pumpAndSettle();

    expect(resolvePath, '/taskbots/bot-1/chat/inputs/inp-bot-1/resolve');
    expect(submittedPayload?['answers'], {
      'q-env': ['Staging'],
    });
    expect(find.byType(InputRequestCard), findsNothing);
    expect(haptics.length, 1);

    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pump(const Duration(seconds: 13));
    await tester.runAsync(() => server.close(force: true));
    await tester.pump(const Duration(seconds: 13));
  });

  testWidgets('群混合待办可选回答或审批，列表打开期间失效不转给另一成员', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.binding.setSurfaceSize(const Size(320, 680));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final group = BotGroupModel.fromJson({'id': 'mixed', 'name': '协作群'});
    final question = BotGroupLiveActivityModel.fromJson({
      'botId': 'dev',
      'botName': '研发',
      'status': 'waiting_input',
      'pendingInput': _sampleInputJson(),
    });
    final approval = BotGroupLiveActivityModel.fromJson({
      'botId': 'ops',
      'botName': '运维',
      'status': 'waiting_approval',
      'pendingApproval': {'id': 'a', 'sessionId': 's', 'summary': '确认操作'},
    });
    var activities = [question, approval];
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.developerDark(),
        home: BotGroupDetailScreen(
          config: const AuthConfig(
            baseUrl: 'https://example.invalid',
            username: 'test',
            token: 'test',
          ),
          initialGroup: group,
          fetchTimeline: ({beforeSeq, afterSeq}) async =>
              BotGroupTimelineResponse(
                group: group,
                messages: const [],
                latestSeq: 0,
                hasMore: false,
                liveActivities: activities,
              ),
          fetchLiveSessionEvents: (_) async => [],
        ),
      ),
    );
    await tester.pumpAndSettle();
    Future<void> choose(String label) async {
      await tester.tap(find.text('待处理 · 2'));
      await tester.pumpAndSettle();
      await tester.tap(find.text(label));
      await tester.pumpAndSettle();
    }

    await choose('待审批 · 运维');
    expect(
      find.byKey(const ValueKey('botgroup-approval-card-a')),
      findsOneWidget,
    );
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    await choose('待回答 · 研发');
    expect(find.text('提交回答'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    await tester.tap(find.text('待处理 · 2'));
    await tester.pumpAndSettle();
    activities = [approval];
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
    await tester.tap(find.text('待回答 · 研发'));
    await tester.pumpAndSettle();
    expect(find.text('提交回答'), findsNothing);
    expect(find.byKey(const ValueKey('botgroup-live-sheet')), findsNothing);
    expect(find.text('去审批'), findsOneWidget);
    await tester.tap(find.text('去审批'));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('botgroup-approval-card-a')),
      findsOneWidget,
    );
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 4));
  });

  testWidgets('BotGroupDetailScreen 渲染运行时问答卡并提交 /botgroups/:groupId/inputs/:requestId/resolve', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    final previousOverrides = HttpOverrides.current;
    HttpOverrides.global = null;
    final haptics = <String>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'HapticFeedback.vibrate') {
          haptics.add(call.arguments?.toString() ?? 'default');
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );

    final server = (await tester.runAsync(
      () => HttpServer.bind(InternetAddress.loopbackIPv4, 0),
    ))!;
    addTearDown(() async {
      await tester.runAsync(() => server.close(force: true));
      HttpOverrides.global = previousOverrides;
    });

    var resolved = false;
    String? resolvePath;
    Map<String, dynamic>? submittedPayload;

    final groupJson = {
      'id': 'grp-1',
      'name': '问答测试群',
      'members': [
        {
          'botId': 'bot-1',
          'name': '前端工程师',
          'role': 'dev',
          'handle': 'claude',
        },
      ],
      'stats': {'pendingInputCount': 1},
    };

    server.listen((req) async {
      final path = req.uri.path;
      dynamic body = <String, dynamic>{'ok': true};
      if (path == '/botgroups/grp-1/timeline') {
        body = {
          'ok': true,
          'group': {
            ...groupJson,
            'stats': {'pendingInputCount': 1},
          },
          'messages': const [],
          'latestSeq': 0,
          'hasMore': false,
          'liveActivities': resolved
              ? const []
              : [
                  {
                    'botId': 'bot-1',
                    'botName': '前端工程师',
                    'status': 'waiting_input',
                    'label': '等待你回答：确认构建目标',
                    'pendingInput': _sampleInputJson(
                      id: 'inp-grp-1',
                      question: '确认构建目标',
                    ),
                  },
                ],
        };
      } else if (path == '/botgroups/grp-1/inputs/inp-grp-1/resolve') {
        resolvePath = path;
        final raw = await utf8.decoder.bind(req).join();
        submittedPayload = jsonDecode(raw) as Map<String, dynamic>;
        resolved = true;
        body = {
          'ok': true,
          'request': {
            ..._sampleInputJson(id: 'inp-grp-1', question: '确认构建目标'),
            'status': 'submitted',
            'revision': 2,
          },
        };
      }
      req.response.persistentConnection = false;
      req.response.statusCode = 200;
      req.response.headers.contentType = ContentType.json;
      req.response.write(jsonEncode(body));
      await req.response.close();
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: BotGroupDetailScreen(
          config: AuthConfig(
            baseUrl: 'http://127.0.0.1:${server.port}',
            username: 'tester',
            token: 'tok',
          ),
          initialGroup: BotGroupModel.fromJson(groupJson),
        ),
      ),
    );

    for (var i = 0; i < 40; i += 1) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 20));
      if (find.byType(InputRequestCard).evaluate().isNotEmpty) break;
    }

    expect(find.byType(InputRequestCard), findsOneWidget);
    expect(find.text('前端工程师 · 待回答'), findsOneWidget);
    expect(find.text('确认构建目标'), findsOneWidget);
    expect(haptics.length, 1);

    expect(find.text('去审批'), findsNothing);
    await tester.tap(find.text('去回答'));
    await tester.tap(find.text('去回答'), warnIfMissed: false);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Production'));
    await tester.pump();
    await tester.tap(find.text('提交回答'));
    for (var i = 0; i < 40; i += 1) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 20));
      if (find.byType(InputRequestCard).evaluate().isEmpty) break;
    }
    await tester.pumpAndSettle();

    expect(resolvePath, '/botgroups/grp-1/inputs/inp-grp-1/resolve');
    expect(submittedPayload?['answers'], {
      'q-env': ['Production'],
    });
    expect(find.byType(InputRequestCard), findsNothing);

    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pump(const Duration(seconds: 13));
    await tester.runAsync(() => server.close(force: true));
    await tester.pump(const Duration(seconds: 13));
  });
}
