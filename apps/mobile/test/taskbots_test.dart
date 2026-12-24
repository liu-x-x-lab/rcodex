import 'dart:async';
import 'package:remote_vibecoding_mobile/widgets/drawer_category_tabs.dart';
import 'package:remote_vibecoding_mobile/models/workspace_session_group.dart';
import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_reasoning_slider.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/bot_memory_text.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/screens/taskbot_detail_screen.dart';
import 'package:remote_vibecoding_mobile/screens/taskbots_screen.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_drawer_entry.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_drawer_tile.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_skeleton_views.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_region.dart';

part 'taskbot_composer_cases.dart';
part 'taskbot_picker_cases.dart';

class _FakeProviderGatewayApi extends GatewayApi {
  const _FakeProviderGatewayApi(this.providers);

  final List<AgentProviderConfigModel> providers;

  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config,
  ) async => providers;
}

void main() {
  test('置顶时间优先于待确认，超过限制仍保留，取消置顶清除时间', () {
    const busy = TaskBotModel(id:'busy',name:'busy',stats:TaskBotStats(awaitingConfirmation:1));
    const old = TaskBotModel(id:'old',name:'old',pinnedAt:'2026-01-01');
    const recent = TaskBotModel(id:'recent',name:'recent',enabled:false,pinned:true,pinnedAt:'2026-02-01');
    final bots = [busy,old,TaskBotModel.fromJson(recent.toJson())];
    expect(sortDrawerTaskBotsForTab(bots).map((b)=>b.id), ['recent','old','busy']);
    expect(selectDrawerVisibleTaskBots(bots,limit:1).visibleItems.length,3);
    final cleared = recent.copyWith(pinned:false,clearPinnedAt:true);
    expect(cleared.isPinned,false);
    expect(sortDrawerTaskBotsForTab([cleared,busy]).first.id,'busy');
  });
  const config = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'tester',
    token: 'test-token',
  );

  test('TaskBotModel & TaskBotPrimaryChatView parse full payload', () {
    final bot = TaskBotModel.fromJson({
      'id': 'fulcrum-dev',
      'name': 'fulcrum研发小助手',
      'description': '群任务分析与研发执行',
      'avatar': {'mascot': 'orca', 'accessory': 'hardhat', 'palette': 'ocean'},
      'provider': 'antigravity',
      'model': 'gemini-4-hydrogen',
      'stats': {'totalTasks': 3, 'activeTasks': 1, 'awaitingConfirmation': 2},
      'personaState': {
        'bootstrapStatus': 'pending',
        'completeness': 25,
        'missingDimensions': ['沟通语气与风格'],
      },
    });
    expect(bot.id, 'fulcrum-dev');
    expect(bot.stats.awaitingConfirmation, 2);
    expect(bot.personaState?.isPending, isTrue);

    final view = TaskBotPrimaryChatView.fromJson({
      'thread': {
        'id': 'primary',
        'botId': 'fulcrum-dev',
        'title': 'fulcrum研发小助手',
        'status': 'idle',
        'messages': [
          {
            'id': 'm1',
            'role': 'user',
            'content': '分析引用消息需求',
            'taskId': 'tb_001',
            'taskEvent': 'submitted',
            'sourceLabel': 'Fulcrum · Jyunere',
          },
        ],
      },
      'activeTasks': [
        {
          'id': 'tb_001',
          'title': '引用消息方案',
          'status': 'awaiting_confirmation',
          'stage': 'analyze',
        },
      ],
      'liveActivity': {
        'kind': 'task',
        'taskId': 'tb_002',
        'status': 'analyzing',
        'label': '执行命令：rg -n plugin_webhooks app/',
        'steps': [
          {
            'id': 's1',
            'kind': 'command',
            'title': 'rg -n plugin_webhooks app/',
            'status': 'running',
          },
        ],
        'reasoning': '核对签名校验逻辑',
      },
    });
    expect(view.thread.messages.length, 1);
    expect(view.activeTasks.length, 1);
    expect(view.liveActivity?.steps.length, 1);
    expect(view.liveActivity?.reasoning, '核对签名校验逻辑');
  });

  testWidgets('TaskBotDrawerEntry displays count, pending badge, and handles tap', (
    tester,
  ) async {
    var tapped = false;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: TaskBotDrawerEntry(
            botCount: 3,
            awaitingConfirmationCount: 2,
            activeTaskCount: 1,
            loading: false,
            onTap: () => tapped = true,
          ),
        ),
      ),
    );

    expect(find.byKey(const ValueKey('drawer-taskbots-entry')), findsOneWidget);
    expect(find.text('智能体'), findsOneWidget);
    expect(find.text('2'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('drawer-taskbots-entry')));
    expect(tapped, isTrue);
  });

  testWidgets('智能体入口在英文界面显示 Agents 与数量', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    addTearDown(() => AppText.setLocalePreset(AppLocalePreset.system));

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: TaskBotDrawerEntry(
            botCount: 1,
            awaitingConfirmationCount: 0,
            activeTaskCount: 0,
            loading: false,
            onTap: () {},
          ),
        ),
      ),
    );

    expect(find.text('Agents'), findsOneWidget);
    expect(find.text('1 agent'), findsOneWidget);
    expect(BotMemoryText.agentCount(2), '2 agents');
    expect(AppText.current('关联的智能体已停用'), 'The linked agent is disabled');
  });

  testWidgets('TaskBotsScreen renders bot list cards and TaskBotDetailScreen renders unified stream', (
    tester,
  ) async {
    const sampleBot = TaskBotModel(
      id: 'fulcrum-dev',
      name: 'fulcrum研发小助手',
      description: '负责 Fulcrum 后端分析',
      provider: 'antigravity',
      model: 'gemini-4-hydrogen',
      workspacePath: '/data/fulcrum',
      stats: TaskBotStats(totalTasks: 2, awaitingConfirmation: 1),
      personaState: TaskBotPersonaState(
        bootstrapStatus: 'pending',
        completeness: 25,
        missingDimensions: ['沟通语气与风格'],
      ),
    );
    const sampleChat = TaskBotPrimaryChatView(
      thread: TaskBotChatThread(
        id: 'primary',
        botId: 'fulcrum-dev',
        title: 'fulcrum研发小助手',
        status: 'idle',
        messages: [
          TaskBotChatMessage(
            id: 'm1',
            role: 'user',
            content: '请整理群内 Bug',
            taskId: 'tb_01',
            taskEvent: 'submitted',
            sourceLabel: 'Fulcrum · Jyunere',
          ),
          TaskBotChatMessage(
            id: 'm2',
            role: 'assistant',
            content: '已完成方案分析，优先级 P0 如下。',
            model: 'gemini-4-hydrogen',
            taskId: 'tb_01',
            taskEvent: 'plan_ready',
          ),
        ],
      ),
      activeTasks: [
        TaskBotActiveTask(
          id: 'tb_01',
          title: '整理群内 Bug',
          status: 'awaiting_confirmation',
        ),
      ],
      personaState: TaskBotPersonaState(
        bootstrapStatus: 'pending',
        completeness: 25,
        missingDimensions: ['沟通语气与风格'],
      ),
    );

    final providerRepo = AgentProviderRepository(
      api: _FakeProviderGatewayApi([
        AgentProviderConfigModel.fromJson({
          'id': 'prov-codex',
          'type': 'codex',
          'sessionProvider': 'codex',
          'displayName': 'OpenClaw Codex',
          'enabled': true,
        }),
      ]),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotsScreen(
          config: config,
          providerRepository: providerRepo,
          fetchBots: () async => const [sampleBot],
          fetchChat: (_) async => sampleChat,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('taskbot-list-card-fulcrum-dev')), findsOneWidget);
    expect(find.text('fulcrum研发小助手'), findsOneWidget);
    expect(find.text('待确认'), findsOneWidget);

    await tester.longPress(find.byKey(const ValueKey('taskbot-list-card-fulcrum-dev')));
    await tester.pumpAndSettle();
    expect(find.text('置顶智能体'), findsOneWidget);
    Navigator.pop(tester.element(find.text('置顶智能体')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('taskbot-list-card-fulcrum-dev')));
    await tester.pumpAndSettle();

    expect(find.byType(TaskBotDetailScreen), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-persona-guide-card')), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-confirm-card-tb_01')), findsOneWidget);
    expect(find.text('确认并执行'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('taskbot-more-menu-button')));
    await tester.pumpAndSettle();
    expect(find.text('置顶智能体'), findsOneWidget);
  });

  testWidgets('TaskBotDrawerTile renders bot row and triggers onOpen', (
    tester,
  ) async {
    var held = false;
    var opened = false;
    const bot = TaskBotModel(
      id: 'fulcrum-dev',
      name: 'fulcrum研发小助手',
      model: 'gemini-4-hydrogen',
      workspacePath: '/data/fulcrum',
      stats: TaskBotStats(awaitingConfirmation: 1),
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: TaskBotDrawerTile(bot: bot.copyWith(pinned:true), onLongPress:()=>held=true, onOpen: () => opened = true),
        ),
      ),
    );
    expect(find.byKey(const ValueKey('drawer-taskbot-tile-fulcrum-dev')), findsOneWidget);
    expect(find.text('fulcrum研发小助手'), findsOneWidget);
    expect(find.text('待确认'), findsOneWidget);
    expect(find.byIcon(Icons.push_pin_rounded), findsOneWidget);
    await tester.longPress(find.byKey(const ValueKey('drawer-taskbot-tile-fulcrum-dev')));
    expect(held, isTrue);
    expect(opened, isFalse);
    await tester.tap(find.byKey(const ValueKey('drawer-taskbot-tile-fulcrum-dev')));
    expect(opened, isTrue);
  });

  _registerComposerTests(config);
  _registerPickerTests(config);
}
