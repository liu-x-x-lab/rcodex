import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/screens/botgroup_detail_screen.dart';
import 'package:remote_vibecoding_mobile/screens/botgroup_settings_screen.dart';
import 'package:remote_vibecoding_mobile/screens/taskbots_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_claim_and_markdown_mentions.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_drawer_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_editor_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_live_trace_parser.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_mention_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/session_list_section_header.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_skills_tab.dart';

void main() {
  const config = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'tester',
    token: 'test-token',
  );

  test('BotGroupModel 与 BotGroupTimelineResponse 完整反序列化', () {
    final timeline = BotGroupTimelineResponse.fromJson({
      'group': {
        'id': 'core-rd',
        'name': '核心研发群',
        'description': '多模型自主协作群',
        'workspacePath': '/repo/demo',
        'members': [
          {
            'botId': 'lead-1',
            'role': 'lead',
            'handle': 'lead',
            'name': '架构师',
            'provider': 'claude-code',
            'model': 'claude-sonnet',
            'available': true,
          },
          {
            'botId': 'dev-1',
            'role': 'dev',
            'handle': 'dev',
            'name': '开发小助手',
            'provider': 'codex',
            'model': 'gpt-5.4',
            'available': true,
          },
        ],
        'orchestration': {
          'autonomousEnabled': true,
          'maxAutonomousHops': 10,
          'guidelines': '简洁汇报结论',
        },
        'stats': {
          'messageCount': 10,
          'latestSeq': 10,
        },
      },
      'messages': [
        {
          'seq': 1,
          'id': 'gm-1',
          'groupId': 'core-rd',
          'senderType': 'bot',
          'senderBotId': 'lead-1',
          'senderName': '架构师',
          'senderRole': 'lead',
          'senderModel': 'claude-sonnet',
          'kind': 'chat',
          'content': '# 方案建议\n新增缓存层',
        },
      ],
      'latestSeq': 10,
      'hasMore': true,
      'liveActivities': [
        {
          'botId': 'dev-1',
          'botName': '开发小助手',
          'status': 'running',
          'label': '正在分析代码',
        },
      ],
    });

    expect(timeline.group.id, 'core-rd');
    expect(timeline.group.members.length, 2);
    expect(timeline.group.orchestration.maxAutonomousHops, 10);
    expect(timeline.group.stats.messageCount, 10);
    expect(timeline.messages.first.content, contains('新增缓存层'));
    expect(timeline.liveActivities.first.botName, '开发小助手');
  });

  testWidgets('TaskBotsScreen 支持在「智能体」与「协作群」之间切换并展示群卡片', (tester) async {
    final bot = TaskBotModel.fromJson({
      'id': 'lead-1',
      'name': '架构师',
      'provider': 'claude-code',
    });
    final group = BotGroupModel.fromJson({
      'id': 'core-rd',
      'name': '核心研发群',
      'description': '自主协作群聊',
      'members': [
        {'botId': 'lead-1', 'role': 'lead', 'handle': 'lead', 'name': '架构师'},
      ],
      'stats': {'messageCount': 6, 'latestSeq': 6},
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotsScreen(
          config: config,
          initialBots: [bot],
          initialGroups: [group],
          fetchBots: () async => [bot],
          fetchGroups: () async => [group],
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('架构师'), findsOneWidget);
    await tester.tap(find.text('协作群'));
    await tester.pumpAndSettle();

    expect(find.text('核心研发群'), findsOneWidget);
  });

  testWidgets('BotGroupDetailScreen 渲染群聊消息并支持 @ 提及成员（无旧需求单与发起需求入口）', (
    tester,
  ) async {
    final group = BotGroupModel.fromJson({
      'id': 'core-rd',
      'name': '核心研发群',
      'members': [
        {'botId': 'lead-1', 'role': 'lead', 'handle': 'lead', 'name': '架构师'},
      ],
    });
    final response = BotGroupTimelineResponse.fromJson({
      'group': {
        'id': 'core-rd',
        'name': '核心研发群',
        'members': [
          {'botId': 'lead-1', 'role': 'lead', 'handle': 'lead', 'name': '架构师'},
        ],
      },
      'messages': [
        {
          'seq': 1,
          'id': 'gm-1',
          'groupId': 'core-rd',
          'senderType': 'bot',
          'senderBotId': 'lead-1',
          'senderName': '架构师',
          'senderRole': 'lead',
          'kind': 'chat',
          'content': '已整理完整技术建议',
        },
      ],
      'latestSeq': 1,
      'hasMore': false,
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: BotGroupDetailScreen(
          config: config,
          initialGroup: group,
          fetchTimeline: ({beforeSeq, afterSeq}) async => response,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('已整理完整技术建议'), findsOneWidget);
    expect(find.text('发起需求'), findsNothing);
    expect(find.text('全部动态'), findsNothing);

    // 输入 @ 应弹出成员候选浮层，点选后自动补全 @昵称
    final textField = find.byKey(const ValueKey('botgroup-composer-text-field'));
    await tester.enterText(textField, '@');
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-mention-popup')), findsOneWidget);
    await tester.tap(find.text('@lead'));
    await tester.pumpAndSettle();
    final editable = tester.widget<TextField>(textField);
    expect(editable.controller?.text, contains('@架构师'));
    expect(find.byKey(const ValueKey('remove-mention-lead')), findsNothing);
  });

  testWidgets('侧栏 协作群 一级分组头与 BotGroupDrawerTile 展示成员并可点击直达', (tester) async {
    var tappedGroup = false;
    var tappedAdd = false;
    final group = BotGroupModel.fromJson({
      'id': 'rd-team',
      'name': '全栈研发主力群',
      'workspacePath': '/data/remote_vibecoding_app',
      'members': [
        {
          'botId': 'lead-1',
          'role': 'lead',
          'handle': 'lead',
          'name': '架构师',
          'avatar': {
            'mascot': 'orca',
            'accessory': 'visor',
            'palette': 'ocean',
            'mediaUrl': '/taskbots/avatars/av-1234567890abcdef1234.mp4',
            'mediaKind': 'video',
            'posterUrl': '/taskbots/avatars/av-abcdef1234567890abcd.webp',
          },
        },
        {'botId': 'dev-1', 'role': 'dev', 'handle': 'dev', 'name': '主力研发'},
      ],
      'stats': {
        'messageCount': 12,
        'latestSeq': 12,
      },
    });

    // 验证小视频头像在 App 端自动映射到首帧封面图
    expect(
      group.members.first.avatar?.displayImagePath,
      '/taskbots/avatars/av-abcdef1234567890abcd.webp',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              SessionListSectionHeader(
                key: const ValueKey('drawer-botgroups-section-header'),
                icon: Icons.groups_outlined,
                title: '协作群',
                count: 1,
                collapsed: false,
                onTap: () {},
                trailingActionIcon: Icons.add_rounded,
                trailingActionTooltip: '新建协作群',
                onTrailingAction: () => tappedAdd = true,
              ),
              BotGroupDrawerTile(
                group: group,
                onOpen: () => tappedGroup = true,
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('协作群'), findsOneWidget);
    expect(find.text('全栈研发主力群'), findsOneWidget);

    await tester.tap(find.byIcon(Icons.add_rounded));
    expect(tappedAdd, isTrue);

    await tester.tap(find.byKey(const ValueKey('drawer-botgroup-tile-rd-team')));
    expect(tappedGroup, isTrue);
  });

  test('extractBotGroupLiveTrace 解析命令/文件步骤并整理思考摘要分行', () {
    final trace = extractBotGroupLiveTrace([
      GatewayEvent(
        type: 'session-output',
        timestamp: '2026-12-01T14:00:01.000Z',
        payload: {
          'eventType': 'item/completed',
          'jsonPayload': {
            'item': {
              'id': 'cmd-1',
              'type': 'commandExecution',
              'status': 'completed',
              'command': ['/bin/bash', '-lc', 'npm test'],
            },
          },
        },
      ),
      GatewayEvent(
        type: 'session-output',
        timestamp: '2026-12-01T14:00:05.000Z',
        payload: {
          'eventType': 'item/reasoning/summaryTextDelta',
          'jsonPayload': {
            'delta': '**Checking cache****Locating failing test**核对结果',
          },
        },
      ),
      GatewayEvent(
        type: 'session-output',
        timestamp: '2026-12-01T14:00:08.000Z',
        payload: {
          'eventType': 'item/agentMessage/delta',
          'jsonPayload': {'delta': '审计通过，准备输出报告'},
        },
      ),
    ]);

    expect(trace.steps.length, 1);
    expect(trace.steps.first.title, '执行命令：npm test');
    expect(trace.steps.first.status, 'completed');
    expect(trace.reasoning, 'Checking cache\nLocating failing test\n核对结果');
    expect(trace.preview, '审计通过，准备输出报告');
  });

  testWidgets('BotGroupDetailScreen 展示实时工作看板并支持展开查看角色执行流水', (
    tester,
  ) async {
    final group = BotGroupModel.fromJson({
      'id': 'core-rd',
      'name': '核心全栈BOT群',
      'members': [
        {'botId': 'lead-1', 'role': 'lead', 'handle': 'lead', 'name': '架构师 Lead'},
      ],
    });
    final response = BotGroupTimelineResponse.fromJson({
      'group': {
        'id': 'core-rd',
        'name': '核心全栈BOT群',
        'members': [
          {'botId': 'lead-1', 'role': 'lead', 'handle': 'lead', 'name': '架构师 Lead'},
        ],
      },
      'messages': const [],
      'latestSeq': 1,
      'hasMore': false,
      'liveActivities': [
        {
          'botId': 'lead-1',
          'botName': '架构师 Lead',
          'status': 'running',
          'label': '处理中…',
          'sessionId': 'sess-live-1',
          'startedAt': DateTime.now().toIso8601String(),
        },
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: BotGroupDetailScreen(
          config: config,
          initialGroup: group,
          fetchTimeline: ({beforeSeq, afterSeq}) async => response,
          fetchLiveSessionEvents: (sessionId) async => [
            GatewayEvent(
              type: 'session-output',
              timestamp: '2026-12-01T14:01:00.000Z',
              payload: {
                'eventType': 'item/completed',
                'jsonPayload': {
                  'item': {
                    'id': 'c1',
                    'type': 'commandExecution',
                    'status': 'completed',
                    'command': 'git status -s',
                  },
                },
              },
            ),
            GatewayEvent(
              type: 'session-output',
              timestamp: '2026-12-01T14:01:02.000Z',
              payload: {
                'eventType': 'item/reasoning/summaryTextDelta',
                'jsonPayload': {'delta': '**Inspecting diff**检查变更范围'},
              },
            ),
          ],
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.byKey(const ValueKey('botgroup-live-capsule')), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('botgroup-live-capsule')),
        matching: find.text('架构师 Lead'),
      ),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const ValueKey('botgroup-live-capsule')));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('botgroup-live-sheet')), findsOneWidget);
    final traceBox = find.byKey(const ValueKey('botgroup-live-trace-sess-live-1'));
    expect(traceBox, findsOneWidget);
    expect(
      find.descendant(of: traceBox, matching: find.text('执行命令：git status -s')),
      findsOneWidget,
    );
    expect(find.text('思考摘要'), findsOneWidget);
    expect(find.text('Inspecting diff\n检查变更范围'), findsOneWidget);

    // 卸载页面释放周期定时器
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('BotGroupEditorSheet 提供目录选择按钮、默认折叠高级设置并支持调整自主协作步数提交', (
    tester,
  ) async {
    Map<String, dynamic>? result;
    final bots = [
      TaskBotModel.fromJson({
        'id': 'bot-lead',
        'name': '架构师',
        'provider': 'codex',
        'model': 'gpt-6.2',
      }),
    ];

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (ctx) => FilledButton(
              onPressed: () async {
                result = await showModalBottomSheet<Map<String, dynamic>>(
                  context: ctx,
                  isScrollControlled: true,
                  builder: (_) => BotGroupEditorSheet(
                    availableBots: bots,
                    config: config,
                  ),
                );
              },
              child: const Text('打开建群'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开建群'));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('botgroup-pick-dir-btn')), findsOneWidget);
    expect(find.byKey(const ValueKey('botgroup-advanced-tile')), findsOneWidget);
    // 默认折叠时不应直接看到单轮最大接力步数配置
    expect(find.textContaining('单轮最大接力步数'), findsNothing);

    await tester.enterText(
      find.byKey(const ValueKey('botgroup-editor-name-field')),
      '核心BOT群',
    );
    await tester.tap(find.byKey(const ValueKey('botgroup-editor-manage-members-btn')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-member-check-bot-lead')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-member-picker-confirm')));
    await tester.pumpAndSettle();
    // 勾选第 1 位成员后自动设为唯一负责人，无需再从旧版角色下拉选择
    expect(find.byKey(const ValueKey('botgroup-member-badge-bot-lead')), findsOneWidget);
    expect(find.text('负责人'), findsOneWidget);

    final sheetScrollable = find
        .descendant(
          of: find.byType(BotGroupEditorSheet),
          matching: find.byType(Scrollable),
        )
        .first;
    final advancedTile = find.byKey(const ValueKey('botgroup-advanced-tile'));
    await tester.scrollUntilVisible(
      advancedTile,
      180,
      scrollable: sheetScrollable,
    );
    await tester.tap(advancedTile);
    await tester.pumpAndSettle();
    expect(find.textContaining('单轮最大接力步数'), findsOneWidget);
    final decBtn = find.byIcon(Icons.remove_circle_outline_rounded).first;
    await tester.drag(sheetScrollable, const Offset(0, -260));
    await tester.pumpAndSettle();
    await tester.tap(decBtn);
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('botgroup-editor-save-btn')));
    await tester.pumpAndSettle();

    expect(result, isNotNull);
    expect(result!['name'], '核心BOT群');
    final members = (result!['members'] as List).cast<Map<String, dynamic>>();
    expect(members.single['botId'], 'bot-lead');
    expect(members.single['role'], 'lead');
    expect(
      (result!['orchestration'] as Map<String, dynamic>)['maxAutonomousHops'],
      11,
    );
  });

  testWidgets('BotGroupEditorSheet 内联展示校验与服务端错误、支持负责人移交/可写权限与重试提交', (
    tester,
  ) async {
    BotGroupModel? submittedResult;
    final pendingSave = Completer<void>();
    var attempts = 0;
    var shouldFailNext = true;
    Map<String, dynamic>? capturedPayload;

    final bots = [
      TaskBotModel.fromJson({
        'id': 'bot-pm',
        'name': '产品经理',
        'provider': 'codex',
        'description': '需求分析与验收',
      }),
      TaskBotModel.fromJson({
        'id': 'bot-dev',
        'name': '全栈开发',
        'provider': 'claude-code',
        'description': '核心代码实现',
      }),
    ];

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (ctx) => FilledButton(
              onPressed: () async {
                submittedResult = await showModalBottomSheet<BotGroupModel>(
                  context: ctx,
                  isScrollControlled: true,
                  builder: (_) => BotGroupEditorSheet(
                    availableBots: bots,
                    config: config,
                    onSubmitGroup: (payload) async {
                      capturedPayload = payload;
                      attempts++;
                      if (shouldFailNext) {
                        await pendingSave.future;
                        throw Exception('研发群名称重复');
                      }
                      return BotGroupModel.fromJson({
                        'id': 'grp-new',
                        'name': payload['name'],
                        'workspacePath': payload['workspacePath'],
                        'worktreeMode': payload['worktreeMode'],
                        'members': payload['members'],
                      });
                    },
                  ),
                );
              },
              child: const Text('打开建群'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开建群'));
    await tester.pumpAndSettle();

    // 未填群名直接保存：在弹窗顶部内联报错，不丢失状态
    await tester.tap(find.byKey(const ValueKey('botgroup-editor-save-btn')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-editor-error-banner')), findsOneWidget);
    expect(find.text('请填写协作群名称'), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('botgroup-editor-name-field')),
      '研发协同群',
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-editor-error-banner')), findsNothing);

    // 填写群名但未选成员：内联提示选成员
    await tester.tap(find.byKey(const ValueKey('botgroup-editor-save-btn')));
    await tester.pumpAndSettle();
    expect(find.text('请至少选择 1 位群成员'), findsOneWidget);

    // 绑定目录并勾选两名成员，将第 2 位移交为负责人，第 1 位设为可改文件
    await tester.enterText(
      find.byKey(const ValueKey('botgroup-editor-workspace-field')),
      '/repo/app',
    );
    await tester.pumpAndSettle();
    expect(find.text('隔离 Git worktree'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('botgroup-editor-manage-members-btn')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-member-check-bot-pm')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-member-check-bot-dev')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-member-picker-confirm')));
    await tester.pumpAndSettle();
    Future<void> openMember(String id) async {
      final row = find.byKey(ValueKey('botgroup-editor-member-row-$id'));
      await tester.ensureVisible(row);
      await tester.pumpAndSettle();
      await tester.tap(row);
      await tester.pumpAndSettle();
    }
    await openMember('bot-dev');
    await tester.tap(find.byKey(const ValueKey('botgroup-member-lead-switch-bot-dev')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-member-detail-done-btn')));
    await tester.pumpAndSettle();
    await openMember('bot-pm');
    await tester.tap(find.byKey(const ValueKey('botgroup-member-write-switch-bot-pm')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('botgroup-member-detail-done-btn')));
    await tester.pumpAndSettle();

    // 同帧连点和等待期间返回都不能打断提交或额外发起请求。
    final save = find.byKey(const ValueKey('botgroup-editor-save-btn'));
    await tester.tap(save);
    await tester.tap(save);
    await tester.pump();
    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(attempts, 1);
    expect(tester.widget<FilledButton>(save).onPressed, isNull);
    pendingSave.complete();
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('botgroup-editor-error-banner')), findsOneWidget);
    expect(find.text('研发群名称重复'), findsOneWidget);
    expect(submittedResult, isNull);

    // 再次点击保存成功并关闭弹窗返回群对象
    shouldFailNext = false;
    await tester.tap(find.byKey(const ValueKey('botgroup-editor-save-btn')));
    await tester.pumpAndSettle();

    expect(submittedResult, isNotNull);
    expect(submittedResult!.id, 'grp-new');
    expect(capturedPayload?['worktreeMode'], 'isolated');
    final savedMembers =
        (capturedPayload?['members'] as List).cast<Map<String, dynamic>>();
    expect(savedMembers, hasLength(2));
    expect(
      savedMembers.firstWhere((m) => m['botId'] == 'bot-pm')['role'],
      'dev',
    );
    expect(
      savedMembers.firstWhere((m) => m['botId'] == 'bot-dev')['role'],
      'lead',
    );
  });

  test('extractBotGroupMentions 支持 @昵称、@handle 与 @全体成员 解析', () {
    final members = [
      BotGroupMemberModel.fromJson({
        'botId': 'ops-1',
        'role': 'ops',
        'handle': 'ops',
        'name': '运维专家',
      }),
      BotGroupMemberModel.fromJson({
        'botId': 'qa-1',
        'role': 'qa',
        'handle': 'qa',
        'name': '测试审查员',
      }),
    ];

    final byName = extractBotGroupMentions('@运维专家 和 @qa 一起检查', members);
    expect(byName.hasAll, isFalse);
    expect(byName.handles, ['ops', 'qa']);
    expect(byName.botIds, {'ops-1', 'qa-1'});

    final all = extractBotGroupMentions('@全体成员 开会对齐', members);
    expect(all.hasAll, isTrue);
    expect(all.handles, ['all']);
  });

  testWidgets('BotGroupDetailScreen 首屏尾锚定显示最新消息，上滑自动拉取更早历史', (
    tester,
  ) async {
    final group = BotGroupModel.fromJson({
      'id': 'scroll-test-group',
      'name': '滚动分页测试群',
      'members': [
        {'botId': 'lead-1', 'role': 'lead', 'handle': 'lead', 'name': '架构师'},
      ],
    });
    final requestedBeforeSeqs = <int>[];

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: BotGroupDetailScreen(
          config: config,
          initialGroup: group,
          fetchTimeline: ({beforeSeq, afterSeq}) async {
            if (beforeSeq != null) {
              requestedBeforeSeqs.add(beforeSeq);
              return BotGroupTimelineResponse.fromJson({
                'group': {
                  'id': 'scroll-test-group',
                  'name': '滚动分页测试群',
                  'members': [
                    {
                      'botId': 'lead-1',
                      'role': 'lead',
                      'handle': 'lead',
                      'name': '架构师',
                    },
                  ],
                },
                'messages': [
                  {
                    'id': 'm-old-1',
                    'seq': 1,
                    'senderType': 'bot',
                    'senderBotId': 'lead-1',
                    'senderName': '架构师',
                    'senderRole': 'lead',
                    'kind': 'chat',
                    'content': '这是更早的一条历史消息',
                  },
                ],
                'latestSeq': 20,
                'hasMore': false,
              });
            }
            return BotGroupTimelineResponse.fromJson({
              'group': {
                'id': 'scroll-test-group',
                'name': '滚动分页测试群',
                'members': [
                  {
                    'botId': 'lead-1',
                    'role': 'lead',
                    'handle': 'lead',
                    'name': '架构师',
                  },
                ],
              },
              'messages': List.generate(
                15,
                (i) => {
                  'id': 'm-${i + 6}',
                  'seq': i + 6,
                  'senderType': 'bot',
                  'senderBotId': 'lead-1',
                  'senderName': '架构师',
                  'senderRole': 'lead',
                  'kind': 'chat',
                  'content': '第 ${i + 6} 条消息内容\n多行占位内容便于撑出可滚动区域',
                },
              ),
              'latestSeq': 20,
              'hasMore': true,
            });
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 首屏直接可见最新第 20 条，且尚未自动拉取更早历史
    expect(find.textContaining('第 20 条消息内容'), findsOneWidget);
    expect(requestedBeforeSeqs, isEmpty);

    // 向上翻看历史消息（reverse: true 下手指向下拖动）直至触发顶部阈值自动加载
    final listFinder = find.byType(ListView).first;
    for (var i = 0; i < 6 && requestedBeforeSeqs.isEmpty; i++) {
      await tester.drag(listFinder, const Offset(0, 500));
      await tester.pumpAndSettle();
    }

    expect(requestedBeforeSeqs, contains(6));
    expect(find.textContaining('这是更早的一条历史消息'), findsOneWidget);
  });

  test('findBotGroupHandoffReply 仅匹配同轮回复以更新委派完成态', () {
    final messages = [
      BotGroupMessageModel.fromJson({
        'seq': 2,
        'id': 'm2',
        'senderType': 'bot',
        'senderBotId': 'pm-1',
        'senderName': '产品经理',
        'kind': 'chat',
        'content': '请两位评审',
      }),
      BotGroupMessageModel.fromJson({
        'seq': 3,
        'id': 'm3',
        'senderType': 'bot',
        'senderBotId': 'sec-1',
        'senderName': '安全顾问',
        'kind': 'chat',
        'content': '**结论**：优先推进 [T1 方案](https://example.com)，避免高危项。',
      }),
      BotGroupMessageModel.fromJson({
        'seq': 4,
        'id': 'm4',
        'senderType': 'user',
        'senderName': '管理员',
        'kind': 'chat',
        'mentions': ['数据专家'],
        'content': '@数据专家 下一轮新问题',
      }),
      BotGroupMessageModel.fromJson({
        'seq': 5,
        'id': 'm5',
        'senderType': 'bot',
        'senderBotId': 'data-1',
        'senderName': '数据专家',
        'kind': 'chat',
        'content': '这是下一轮才发的回复',
      }),
    ];

    final secReply = findBotGroupHandoffReply(
      dispatchSeq: 2,
      targetBotId: 'sec-1',
      targetName: '安全顾问',
      messages: messages,
    );
    expect(secReply?.seq, 3);

    // 遇到面向同一成员的新派发（seq=4 @数据专家）应停止向后匹配，不把下一轮 seq=5 误认为 seq=2 的完成态
    final dataReply = findBotGroupHandoffReply(
      dispatchSeq: 2,
      targetBotId: 'data-1',
      targetName: '数据专家',
      messages: messages,
    );
    expect(dataReply, isNull);
  });

  testWidgets('BotGroupMessageCard 在管理员消息下展示主动认领成员并渲染 Bot 正文头像昵称提及', (
    tester,
  ) async {
    final members = [
      BotGroupMemberModel.fromJson({
        'botId': 'pm-1',
        'role': 'lead',
        'handle': 'pm',
        'name': '产品与需求架构师',
      }),
      BotGroupMemberModel.fromJson({
        'botId': 'ux-1',
        'role': 'specialist',
        'handle': 'ux',
        'name': '交互与用户体验专家',
      }),
      BotGroupMemberModel.fromJson({
        'botId': 'ui-1',
        'role': 'specialist',
        'handle': 'ui',
        'name': 'UI 视觉与设计系统专家',
      }),
    ];

    final userMsg = BotGroupMessageModel.fromJson({
      'seq': 1,
      'id': 'u-1',
      'groupId': 'design-studio',
      'senderType': 'user',
      'senderName': '管理员',
      'kind': 'chat',
      'content': '帮我梳理一下新版本的首屏体验方案',
      'meta': {
        'claims': [
          {
            'botId': 'ux-1',
            'handle': 'ux',
            'name': '交互与用户体验专家',
            'note': '我来先梳理首屏信息层级和关键动线',
          },
          {
            'botId': 'ui-1',
            'handle': 'ui',
            'name': 'UI 视觉与设计系统专家',
            'note': '视觉风格与组件规范这块我一起接了',
          },
        ],
      },
    });

    final botReply = BotGroupMessageModel.fromJson({
      'seq': 2,
      'id': 'b-2',
      'groupId': 'design-studio',
      'senderType': 'bot',
      'senderBotId': 'pm-1',
      'senderName': '产品与需求架构师',
      'senderRole': 'lead',
      'kind': 'chat',
      'content':
          '已同步 `@ui` 和 @ux 一起评估，也通知 @全体成员；保留 `const x = 1` 与邮箱 contact@ui.com。\n\n```\n@ui inside fence\n```',
    });

    final liveActs = [
      BotGroupLiveActivityModel.fromJson({
        'botId': 'ui-1',
        'botName': 'UI 视觉与设计系统专家',
        'status': 'running',
        'label': '正在整理视觉方案',
      }),
    ];

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: SingleChildScrollView(
            child: Column(
              children: [
                BotGroupMessageCard(
                  message: userMsg,
                  members: members,
                  allMessages: [userMsg, botReply],
                  liveActivities: liveActs,
                ),
                for (final claim in userMsg.claims)
                  BotGroupClaimMessageItem(
                    userMessageSeq: userMsg.seq,
                    claim: claim,
                    claimsCount: userMsg.claims.length,
                    members: members,
                    messages: [userMsg, botReply],
                    liveActivities: liveActs,
                    isLatestUserTurn: true,
                  ),
                BotGroupMessageCard(
                  message: botReply,
                  members: members,
                  allMessages: [userMsg, botReply],
                ),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));
    final uxClaim = find.byKey(const ValueKey('botgroup-claim-msg-1-ux-1'));
    final uiClaim = find.byKey(const ValueKey('botgroup-claim-msg-1-ui-1'));
    expect(uxClaim, findsOneWidget);
    expect(uiClaim, findsOneWidget);
    expect(
      find.descendant(of: uxClaim, matching: find.text('交互与用户体验专家')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: uiClaim, matching: find.text('UI 视觉与设计系统专家')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: uiClaim, matching: find.text('处理中')),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: uxClaim,
        matching: find.text('我来先梳理首屏信息层级和关键动线'),
      ),
      findsOneWidget,
    );

    // 2. Bot Markdown 正文将 `@ui`、@ux、@全体成员渲染为真实昵称胶囊
    expect(find.text('@UI 视觉与设计系统专家'), findsOneWidget);
    expect(find.text('@交互与用户体验专家'), findsOneWidget);
    expect(find.text('@全体成员'), findsOneWidget);
    expect(find.byType(BotGroupMentionPill), findsNWidgets(3));
    // 普通行内代码与邮箱、围栏代码块保持原样
    expect(find.textContaining('const x = 1', findRichText: true), findsOneWidget);
    expect(
      find.textContaining('contact@ui.com', findRichText: true),
      findsOneWidget,
    );
    expect(
      find.textContaining('@ui inside fence', findRichText: true),
      findsOneWidget,
    );
  });

  test('describeBotGroupRouteModel 完整展示所选模型源与模型名并兼容未配置兜底文案', () {
    final catalog = [
      const RuntimeModelProviderModel(
        provider: 'codex',
        providerConfigId: 'mistral-id',
        label: 'mistral',
        defaultModel: 'deepseek-v4-1-flash-1017',
        models: [
          RuntimeModelOptionModel(
            id: 'deepseek-v4-1-flash-1017',
            label: 'deepseek-v4-1-flash-1017',
            source: 'manual',
          ),
        ],
        capabilities: ProviderCapabilitiesModel.safe(),
      ),
    ];

    expect(
      describeBotGroupRouteModel(
        catalogProviders: catalog,
        providerConfigId: null,
        model: null,
        emptyLabel: '跟随系统设置（默认）',
      ),
      '跟随系统设置（默认）',
    );
    expect(
      describeBotGroupRouteModel(
        catalogProviders: catalog,
        providerConfigId: 'mistral-id',
        model: 'deepseek-v4-1-flash-1017',
        emptyLabel: '跟随系统设置（默认）',
      ),
      'mistral · deepseek-v4-1-flash-1017',
    );
  });

  testWidgets('BotGroupDrawerTile 展示成员头像堆叠与最新动态缩略，TaskBotSkillsTab 渲染技能卡片', (
    tester,
  ) async {
    final group = BotGroupModel.fromJson({
      'id': 'design-studio',
      'name': '产品设计与体验专家群',
      'members': [
        {'botId': 'pm-1', 'role': 'lead', 'handle': 'pm', 'name': '产品经理'},
        {'botId': 'ux-1', 'role': 'specialist', 'handle': 'ux', 'name': 'UX专家'},
        {'botId': 'ui-1', 'role': 'specialist', 'handle': 'ui', 'name': 'UI专家'},
      ],
      'stats': {
        'messageCount': 10,
        'latestSeq': 10,
        'lastMessageSenderName': '产品经理',
        'lastMessagePreview': '收到，立即按双线并行推进移动端方案',
        'lastMessageAt': '2026-12-03T07:10:00.000Z',
      },
    });
    const skills = [
      TaskBotSkillBindingModel(
        id: 'shadcn',
        name: 'shadcn',
        path: '/home/test/.agents/skills/shadcn/SKILL.md',
        description: 'Manages shadcn components and projects.',
      ),
      TaskBotSkillBindingModel(
        id: 'ui-ux-pro-max',
        name: 'ui-ux-pro-max',
        path: '/home/test/.agents/skills/ui-ux-pro-max/SKILL.md',
        description: 'UI/UX design intelligence.',
        note: '配套本地检索脚本',
      ),
    ];

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Column(
            children: [
              BotGroupDrawerTile(group: group, onOpen: () {}),
              Expanded(
                child: TaskBotSkillsTab(
                  config: config,
                  botId: 'ux-architect',
                  botName: 'UX 交互体验专家',
                  initialSkills: skills,
                  gatewayApi: const GatewayApi(),
                ),
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(BotGroupAvatarStackBox), findsOneWidget);
    expect(find.text('产品设计与体验专家群'), findsOneWidget);
    expect(find.text('产品经理：收到，立即按双线并行推进移动端方案'), findsOneWidget);

    expect(find.byKey(const ValueKey('taskbot-skill-card-shadcn')), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-skill-card-ui-ux-pro-max')), findsOneWidget);
    expect(find.text('shadcn'), findsOneWidget);
    expect(find.text('配套本地检索脚本'), findsOneWidget);
  });

  testWidgets('空 note 认领取消假消息：进行中单行可点击、完成后隐去、失败与中断单行提示', (
    tester,
  ) async {
    AppText.setLocalePreset(AppLocalePreset.zh);
    addTearDown(() => AppText.setLocalePreset(AppLocalePreset.system));

    final members = [
      BotGroupMemberModel.fromJson({
        'botId': 'pm-1',
        'role': 'lead',
        'handle': 'pm',
        'name': '产品经理',
      }),
    ];
    final userMsg = BotGroupMessageModel.fromJson({
      'seq': 1,
      'id': 'u1',
      'groupId': 'g1',
      'senderType': 'user',
      'senderName': '管理员',
      'kind': 'chat',
      'content': '请选择方案 1',
      'createdAt': DateTime.now().toIso8601String(),
      'meta': {
        'claims': [
          {'botId': 'pm-1', 'handle': 'pm', 'name': '产品经理', 'note': ''},
        ],
      },
    });
    final claim = userMsg.claims.single;
    String? openedBotId;

    Widget buildClaim({
      List<BotGroupMessageModel>? extraMessages,
      List<BotGroupLiveActivityModel> live = const [],
      bool isLatest = true,
    }) {
      return MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: BotGroupClaimMessageItem(
            userMessageSeq: userMsg.seq,
            userCreatedAt: userMsg.createdAt,
            claim: claim,
            claimsCount: 1,
            members: members,
            messages: [userMsg, ...?extraMessages],
            liveActivities: live,
            isLatestUserTurn: isLatest,
            onOpenLiveSheet: (id) => openedBotId = id,
          ),
        ),
      );
    }

    // 1. running 态：单行状态条，无“已接手跟进。”假消息，点击热区 >=40dp
    await tester.pumpWidget(
      buildClaim(
        live: [
          BotGroupLiveActivityModel.fromJson({
            'botId': 'pm-1',
            'botName': '产品经理',
            'status': 'running',
            'label': '处理中',
          }),
        ],
      ),
    );
    await tester.pump();
    expect(find.text('已接手跟进。'), findsNothing);
    expect(find.text('产品经理 正在处理…'), findsOneWidget);
    final runningTap = find.byKey(const ValueKey('botgroup-claim-status-running-pm-1'));
    expect(tester.getSize(runningTap).height, greaterThanOrEqualTo(40));
    await tester.tap(runningTap);
    expect(openedBotId, 'pm-1');

    // 2. waitingApproval 态 + 英文切换
    AppText.setLocalePreset(AppLocalePreset.en);
    await tester.pumpWidget(
      buildClaim(
        live: [
          BotGroupLiveActivityModel.fromJson({
            'botId': 'pm-1',
            'botName': '产品经理',
            'status': 'waiting_approval',
            'label': '待审批',
          }),
        ],
      ),
    );
    await tester.pump();
    expect(find.text('产品经理 awaiting approval'), findsOneWidget);

    // 3. failed 态
    AppText.setLocalePreset(AppLocalePreset.zh);
    await tester.pumpWidget(
      buildClaim(
        extraMessages: [
          BotGroupMessageModel.fromJson({
            'seq': 2,
            'id': 'e1',
            'groupId': 'g1',
            'senderType': 'bot',
            'senderBotId': 'pm-1',
            'senderName': '产品经理',
            'kind': 'stage_event',
            'content': '产品经理 回复失败',
          }),
        ],
      ),
    );
    await tester.pump();
    expect(find.text('产品经理 回复失败'), findsOneWidget);
    expect(find.text('已接手跟进。'), findsNothing);

    // 4. completed 态：自动隐去，不留假消息或文字
    await tester.pumpWidget(
      buildClaim(
        extraMessages: [
          BotGroupMessageModel.fromJson({
            'seq': 3,
            'id': 'r1',
            'groupId': 'g1',
            'senderType': 'bot',
            'senderBotId': 'pm-1',
            'senderName': '产品经理',
            'kind': 'chat',
            'content': '收到，已完成处理。',
            'meta': {
              'sourceMessageSeqs': [1],
            },
          }),
        ],
      ),
    );
    await tester.pump();
    expect(find.textContaining('产品经理'), findsNothing);
    expect(find.text('已接手跟进。'), findsNothing);
  });
}
