part of 'taskbots_test.dart';

void _registerComposerTests(AuthConfig config) {
  testWidgets('TaskBotDetailScreen uses session-style composer and model switcher', (
    tester,
  ) async {
    var updateCalls = 0;
    String? savedModel;
    String? savedProvider;
    String? savedEffort;
    String? savedConfig;
    final saving = Completer<void>();
    final latest = Completer<void>();
    const bot = TaskBotModel(
      id: 'fulcrum-dev',
      name: 'fulcrum研发小助手',
      provider: 'codex',
      providerConfigId: 'prov-codex',
      model: 'gpt-5.4',
      reasoningEffort: 'medium',
      workspacePath: '/data/fulcrum',
    );
    final providerRepo = AgentProviderRepository(
      api: _FakeProviderGatewayApi([
        AgentProviderConfigModel.fromJson({
          'id': 'prov-codex',
          'type': 'codex',
          'sessionProvider': 'codex',
          'displayName': 'OpenClaw Codex',
          'enabled': true,
          'defaultModel': 'gpt-5.4',
          'models': ['gpt-5.4', 'gpt-5.3-codex'],
        }),
        AgentProviderConfigModel.fromJson({
          'id': 'prov-claude',
          'type': 'claude-code',
          'sessionProvider': 'claude',
          'displayName': 'Claude Code',
          'enabled': true,
          'defaultModel': 'claude-sonnet-4-6',
          'models': ['claude-sonnet-4-6'],
        }),
      ]),
    );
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
            {
              'id': 'gpt-5.3-codex',
              'label': 'GPT-5.3 Codex',
              'supportedReasoningEfforts': ['medium', 'high'],
              'source': 'runtime',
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

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotDetailScreen(
          config: config,
          bot: bot,
          providerRepository: providerRepo,
          fetchChat: (_) async => const TaskBotPrimaryChatView(
            thread: TaskBotChatThread(
              id: 'primary',
              botId: 'fulcrum-dev',
              title: 'fulcrum研发小助手',
            ),
          ),
          loadModelCatalog: ({bool forceRefresh = false}) async => catalog,
          updateRuntime: ({
            required String provider,
            String? providerConfigId,
            String? model,
            String? reasoningEffort,
          }) async {
            updateCalls += 1;
            savedProvider = provider;
            savedModel = model;
            savedEffort = reasoningEffort;
            savedConfig = providerConfigId;
            if (updateCalls == 1) await saving.future;
            if (updateCalls == 2) await latest.future;
            if (updateCalls == 3) throw Exception('保存失败');
            return TaskBotModel(
              id: bot.id,
              name: bot.name,
              provider: provider,
              providerConfigId: providerConfigId,
              model: model,
              reasoningEffort: reasoningEffort,
              workspacePath: bot.workspacePath,
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 首次加载解析已有 Provider 时不发多余 PUT。
    expect(updateCalls, 0);
    expect(find.byKey(const ValueKey('session-creation-controls')), findsOneWidget);
    final trigger = find.byKey(const ValueKey('taskbot-model-selector'));
    final slider = find.byType(SessionRuntimeReasoningSlider);
    final target = find.byKey(const ValueKey('session-runtime-effort-touch-target'));
    String? selected() => tester.widget<SessionRuntimeReasoningSlider>(slider).selectedEffort;
    expect(find.byKey(const ValueKey('session-provider-selector')), findsNothing);
    expect(find.byKey(const ValueKey('taskbot-composer-surface')), findsOneWidget);
    expect(find.text('fulcrum'), findsOneWidget);
    expect(find.text('GPT-5.4'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('taskbot-model-effort-badge')),
      findsOneWidget,
    );
    expect(find.byIcon(Icons.expand_more_rounded), findsOneWidget);
    await tester.tap(trigger);
    await tester.pumpAndSettle();
    expect(find.byType(BottomSheet), findsNothing);
    expect(find.text('选择模型'), findsNothing);
    expect(find.text('推理等级'), findsOneWidget);
    expect(find.byIcon(Icons.expand_less_rounded), findsOneWidget);
    expect(find.byKey(const ValueKey('session-runtime-menu-background')), findsOneWidget);
    expect(find.text('确定'), findsNothing);
    expect(find.text('Claude Sonnet 4.6'), findsNothing);
    expect(selected(), 'medium');
    await tester.tap(
      find.byKey(
        const ValueKey(('session-model-picker-model', 'prov-codex', 'gpt-5.4')),
      ),
    );
    await tester.pump();
    expect(updateCalls, 0);
    await tester.tap(find.text('GPT-5.3 Codex'));
    await tester.pump();
    expect(selected(), 'medium');
    expect(updateCalls, 1);
    expect(savedProvider, 'codex');
    expect(savedConfig, 'prov-codex');
    expect(savedModel, 'gpt-5.3-codex');
    expect(savedEffort, 'medium');
    await tester.tapAt(tester.getTopLeft(target) + const Offset(4, 12));
    await tester.pump();
    expect(selected(), isNull);
    await tester.drag(target, const Offset(200, 0));
    await tester.pump();
    expect(selected(), 'high');
    expect(updateCalls, 1);
    saving.complete();
    await tester.pump();
    expect(updateCalls, 2);
    expect(savedEffort, 'high');
    expect(selected(), 'high');
    await tester.tapAt(const Offset(2, 2));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(slider, findsNothing);
    expect(
      find.descendant(of: trigger, matching: find.text('GPT-5.3 Codex')),
      findsOneWidget,
    );
    latest.complete();
    await tester.pumpAndSettle();

    await tester.tap(trigger);
    await tester.pumpAndSettle();
    expect(selected(), 'high');
    final gesture = await tester.startGesture(tester.getTopRight(target) + const Offset(-8, 10));
    await gesture.moveBy(const Offset(-30, 0));
    await gesture.moveTo(tester.getCenter(target));
    await tester.pump();
    expect(updateCalls, 2);
    await gesture.up();
    await tester.pumpAndSettle();
    expect(updateCalls, 3);
    expect(savedEffort, 'medium');
    expect(selected(), 'high');
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('session-model-picker-provider-prov-claude')));
    await tester.pumpAndSettle();
    expect(find.text('GPT-5.4'), findsNothing);
    expect(updateCalls, 3);
    await tester.ensureVisible(find.text('Claude Sonnet 4.6'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Claude Sonnet 4.6'));
    await tester.pumpAndSettle();
    expect(slider, findsNothing);
    expect(find.byIcon(Icons.expand_more_rounded), findsOneWidget);
    expect(updateCalls, 4);
    expect(savedConfig, 'prov-claude');
    expect(savedEffort, isNull);
    expect(savedProvider, 'claude');
    expect(savedModel, 'claude-sonnet-4-6');
  });
}
