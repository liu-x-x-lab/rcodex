part of 'taskbots_test.dart';

void _registerPickerTests(AuthConfig config) {
  testWidgets('智能体模型选择器支持排他手风琴、跨源搜索定位及无溢出布局', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(340, 680));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final catalog = RuntimeModelCatalogModel.fromJson({
      'providers': [
        {
          'provider': 'codex',
          'providerConfigId': 'prov-codex',
          'label': 'OpenClaw Codex',
          'defaultModel': 'gpt-5.4',
          'models': [
            {
              'id': 'gpt-5.4',
              'label': 'GPT-5.4',
              'source': 'runtime',
              'supportedReasoningEfforts': ['low', 'medium', 'high', 'ultra'],
            },
          ],
        },
        {
          'provider': 'claude-code',
          'providerConfigId': 'prov-claude',
          'label': 'Claude Code',
          'defaultModel': 'claude-sonnet-4-6',
          'models': [
            {'id': 'claude-sonnet-4-6', 'label': 'Claude Sonnet 4.6', 'source': 'runtime'},
          ],
        },
      ],
    });
    const bot = TaskBotModel(
      id: 'accordion-bot',
      name: 'accordion-bot',
      provider: 'codex',
      providerConfigId: 'prov-codex',
      model: 'gpt-5.4',
      reasoningEffort: 'ultra',
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.25)),
          child: TaskBotDetailScreen(
            bot: bot,
            config: config,
            fetchChat: (_) async => const TaskBotPrimaryChatView(
              thread: TaskBotChatThread(
                id: 'primary',
                botId: 'accordion-bot',
                title: 'Accordion Bot',
              ),
            ),
            loadModelCatalog: ({bool forceRefresh = false}) async => catalog,
            updateRuntime: ({
              required String provider,
              String? providerConfigId,
              String? model,
              String? reasoningEffort,
            }) async => bot,
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    await tester.tap(find.byKey(const ValueKey('taskbot-model-selector')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    // 1. 排他手风琴：初始仅展开 prov-codex，展开 prov-claude 自动收起前者，再点可收起自身
    expect(find.byKey(const ValueKey(('session-model-picker-model', 'prov-codex', 'gpt-5.4'))), findsOneWidget);
    expect(find.byKey(const ValueKey(('session-model-picker-model', 'prov-claude', 'claude-sonnet-4-6'))), findsNothing);

    await tester.tap(find.byKey(const ValueKey('session-model-picker-provider-prov-claude')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byKey(const ValueKey(('session-model-picker-model', 'prov-claude', 'claude-sonnet-4-6'))), findsOneWidget);
    expect(find.byKey(const ValueKey(('session-model-picker-model', 'prov-codex', 'gpt-5.4'))), findsNothing);

    await tester.tap(find.byKey(const ValueKey('session-model-picker-provider-prov-claude')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byKey(const ValueKey(('session-model-picker-model', 'prov-claude', 'claude-sonnet-4-6'))), findsNothing);

    // 2. 搜索跨源过滤与自动定位首个命中组
    await tester.enterText(find.byKey(const ValueKey('session-model-picker-search')), 'sonnet');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byKey(const ValueKey('session-model-picker-provider-prov-codex')), findsNothing);
    expect(find.byKey(const ValueKey(('session-model-picker-model', 'prov-claude', 'claude-sonnet-4-6'))), findsOneWidget);

    await tester.enterText(find.byKey(const ValueKey('session-model-picker-search')), 'not-exists');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('没有匹配的模型'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('切换智能体时关闭旧选择器并忽略旧配置和流水回包', (tester) async {
    await tester.binding.setSurfaceSize(const Size(340, 680));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final save = Completer<TaskBotModel>();
    final fetch = Completer<TaskBotPrimaryChatView>();
    final catalog = RuntimeModelCatalogModel.fromJson({
      'providers': [{
        'provider': 'codex',
        'label': 'Codex',
        'models': [for (final id in ['one', 'two', 'three']) {'id': id}],
      }],
    });
    Widget app(String id) => MaterialApp(
      theme: AppThemeFactory.warmCharcoal(),
      home: TaskBotDetailScreen(
        bot: TaskBotModel(id: id, name: id, provider: 'codex', model: id == 'a' ? 'one' : 'three'),
        config: config,
        fetchChat: (_) async => id == 'a' ? fetch.future : const TaskBotPrimaryChatView(
          thread: TaskBotChatThread(id: 'b', botId: 'b', title: 'B'),
        ),
        loadModelCatalog: ({bool forceRefresh = false}) async => catalog,
        updateRuntime: ({required String provider, String? providerConfigId, String? model, String? reasoningEffort}) => save.future,
      ),
    );
    await tester.pumpWidget(app('a'));
    await tester.pump(const Duration(milliseconds: 201));
    expect(find.byType(ChatSkeleton), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('taskbot-model-selector')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    await tester.tap(find.text('two'));
    await tester.pump();
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('taskbot-model-selector')),
        matching: find.text('two'),
      ),
      findsOneWidget,
    );
    await tester.pumpWidget(app('b'));
    await tester.pump();
    save.complete(const TaskBotModel(id: 'a', name: 'A', provider: 'codex', model: 'two'));
    fetch.complete(const TaskBotPrimaryChatView(
      thread: TaskBotChatThread(id: 'a', botId: 'a', title: 'A'),
      liveActivity: TaskBotLiveActivity(kind: 'chat', status: 'running', label: '旧进度'),
    ));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.byKey(const ValueKey('session-provider-model-picker')), findsNothing);
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('taskbot-model-selector')),
        matching: find.text('three'),
      ),
      findsOneWidget,
    );
    expect(find.text('旧进度'), findsNothing);
    expect(find.byType(ChatSkeleton), findsNothing);
  });

  testWidgets('TaskBot skeleton views build cleanly', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: const Scaffold(body: TaskBotListSkeleton()),
      ),
    );
    expect(find.byKey(const ValueKey('taskbots-list-skeleton')), findsOneWidget);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: const Scaffold(body: ChatSkeleton()),
      ),
    );
    expect(find.byKey(const ValueKey('chat-skeleton')), findsOneWidget);
  });

  test('TaskBotAvatarConfig 多态头像与 PrimaryChatView 分页/巡检解析', () {
    final avatar = TaskBotAvatarConfig.fromJson({
      'mascot': 'orca',
      'mediaUrl': '/taskbots/avatars/idle.png',
      'states': {
        'working': {'mediaUrl': '/taskbots/avatars/working.png'},
        'patrolling': {
          'mediaUrl': '/taskbots/avatars/patrol.mp4',
          'mediaKind': 'video',
          'posterUrl': '/taskbots/avatars/patrol-poster.webp',
        },
      },
    });
    expect(avatar.displayImagePathForState('working'), '/taskbots/avatars/working.png');
    expect(
      avatar.displayImagePathForState('patrolling'),
      '/taskbots/avatars/patrol-poster.webp',
    );
    expect(avatar.displayImagePathForState('thinking'), '/taskbots/avatars/idle.png');

    final view = TaskBotPrimaryChatView.fromJson({
      'thread': {
        'messages': [
          {'id': 'm1', 'role': 'assistant', 'content': '巡检完成'},
        ],
        'isBusy': false,
      },
      'messagePage': {
        'totalCount': 60,
        'hasMore': true,
        'nextBeforeMessageId': 'm1',
      },
      'heartbeatState': {
        'running': true,
        'recentRuns': [
          {'id': 'r1', 'status': 'ok', 'summary': '一切正常'},
        ],
      },
      'scheduleSummary': {
        'activeCount': 2,
        'runningCount': 1,
      },
    });
    expect(view.messagePage?.hasMore, isTrue);
    expect(view.messagePage?.nextBeforeMessageId, 'm1');
    expect(view.heartbeatState?.running, isTrue);
    expect(view.scheduleSummary?.activeCount, 2);
    expect(view.shouldPoll, isTrue);
  });

  testWidgets('智能体模型小窗复用会话锚定几何、紧凑密度、刷新与 120ms 反馈自动收起', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(390, 720));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    var refreshCalls = 0;
    final catalog = RuntimeModelCatalogModel.fromJson({
      'providers': [
        {
          'provider': 'codex',
          'providerConfigId': 'prov-codex',
          'label': 'OpenClaw Codex',
          'defaultModel': 'gpt-5.4',
          'models': [
            {
              'id': 'gpt-5.4',
              'label': 'GPT-5.4',
              'source': 'runtime',
              'supportedReasoningEfforts': ['medium', 'high'],
            },
          ],
        },
        {
          'provider': 'claude',
          'providerConfigId': 'prov-claude',
          'label': 'Claude Code',
          'defaultModel': 'claude-sonnet-4-6',
          'models': [
            {
              'id': 'claude-sonnet-4-6',
              'label': 'Claude Sonnet 4.6',
              'source': 'runtime',
            },
          ],
        },
      ],
    });
    const bot = TaskBotModel(
      id: 'compact-bot',
      name: 'compact-bot',
      provider: 'codex',
      providerConfigId: 'prov-codex',
      model: 'gpt-5.4',
      reasoningEffort: 'medium',
    );
    Widget buildScreen({double viewInsetBottom = 0}) => MaterialApp(
      theme: AppThemeFactory.warmCharcoal(),
      home: MediaQuery(
        data: MediaQueryData(
          size: const Size(390, 720),
          viewInsets: EdgeInsets.only(bottom: viewInsetBottom),
        ),
        child: TaskBotDetailScreen(
          bot: bot,
          config: config,
          fetchChat: (_) async => const TaskBotPrimaryChatView(
            thread: TaskBotChatThread(
              id: 'primary',
              botId: 'compact-bot',
              title: 'Compact Bot',
            ),
          ),
          loadModelCatalog: ({bool forceRefresh = false}) async {
            if (forceRefresh) refreshCalls += 1;
            return catalog;
          },
          updateRuntime: ({
            required String provider,
            String? providerConfigId,
            String? model,
            String? reasoningEffort,
          }) async => TaskBotModel(
            id: bot.id,
            name: bot.name,
            provider: provider,
            providerConfigId: providerConfigId,
            model: model,
            reasoningEffort: reasoningEffort,
          ),
        ),
      ),
    );

    await tester.pumpWidget(buildScreen());
    await tester.pumpAndSettle();

    final trigger = find.byKey(const ValueKey('taskbot-model-selector'));
    await tester.tap(trigger);
    await tester.pumpAndSettle();

    final triggerRect = tester.getRect(trigger);
    final panelRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-menu-background')),
    );
    expect(panelRect.width, lessThanOrEqualTo(280.1));
    expect(panelRect.height, lessThanOrEqualTo(416.1));
    expect(390 - panelRect.right, closeTo(16, 1.5));
    expect(panelRect.bottom, lessThan(triggerRect.top));

    final searchRect = tester.getRect(
      find.byKey(const ValueKey('session-model-picker-search')),
    );
    expect(searchRect.height, inInclusiveRange(30, 32.1));

    final rowRect = tester.getRect(
      find.byKey(
        const ValueKey(('session-model-picker-model', 'prov-codex', 'gpt-5.4')),
      ),
    );
    expect(rowRect.height, inInclusiveRange(34, 36.1));

    await tester.tap(find.byKey(const ValueKey('taskbot-model-refresh-button')));
    await tester.pumpAndSettle();
    expect(refreshCalls, 1);

    // 键盘弹起时最大高度随 viewInsets.bottom 动态收口，不发生溢出。
    await tester.pumpWidget(buildScreen(viewInsetBottom: 320));
    await tester.pump();
    final shrunkRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-menu-background')),
    );
    expect(shrunkRect.height, lessThanOrEqualTo(336.1));
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(buildScreen(viewInsetBottom: 0));
    await tester.pump();

    // 无推理档位模型点选后短暂反馈（~120ms）再自动收起。
    await tester.tap(
      find.byKey(const ValueKey('session-model-picker-provider-prov-claude')),
    );
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(
        const ValueKey((
          'session-model-picker-model',
          'prov-claude',
          'claude-sonnet-4-6',
        )),
      ),
    );
    await tester.pump(const Duration(milliseconds: 50));
    expect(
      find.byKey(const ValueKey('session-provider-model-picker')),
      findsOneWidget,
    );
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('session-provider-model-picker')),
      findsNothing,
    );
    expect(tester.takeException(), isNull);
  });
}
