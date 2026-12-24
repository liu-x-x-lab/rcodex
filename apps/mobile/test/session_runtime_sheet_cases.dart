part of 'session_runtime_config_sheet_test.dart';

void _registerRuntimeSheetTests() {
  testWidgets('Codex Sol 配置弹层展示速度、Ultra 和 Max', (tester) async {
    SessionRuntimeConfigResult? selected;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: FilledButton(
              onPressed: () async {
                selected = await showSessionRuntimeConfigSheet(
                  context: context,
                  initialConfig: const SessionRuntimeConfigDraft(
                    model: 'gpt-5.6-sol',
                  ),
                  provider: 'codex',
                  loadAvailableModels: () async => const [
                    RuntimeModelOptionModel(
                      id: 'gpt-5.6-sol',
                      label: 'GPT-5.6 Sol',
                      source: 'config',
                      supportedReasoningEfforts: [
                        'low',
                        'medium',
                        'high',
                        'xhigh',
                        'ultra',
                        'max',
                      ],
                      supportedServiceTiers: ['fast'],
                    ),
                  ],
                  title: '运行配置',
                  primaryLabel: '应用',
                );
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    // 推理强度只列模型真实档位，不再提供“默认”chip。
    expect(find.text('默认 Default'), findsNothing);
    expect(find.text('极高 XHigh'), findsOneWidget);
    expect(find.text('超高 Ultra'), findsOneWidget);
    expect(find.text('最高 Max'), findsOneWidget);
    expect(find.text('速度'), findsOneWidget);
    expect(find.text('标准'), findsOneWidget);
    expect(find.text('快速'), findsOneWidget);

    await tester.tap(find.text('快速'));
    await tester.ensureVisible(find.text('应用'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('应用'));
    await tester.pumpAndSettle();

    expect(selected?.config.serviceTier, 'fast');
  });

  for (final effort in ['max', 'ultra']) {
    testWidgets('GPT-6.1 Sol 配置弹层只列六档并保存 $effort', (tester) async {
      SessionRuntimeConfigResult? selected;
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: FilledButton(
                onPressed: () async {
                  selected = await showSessionRuntimeConfigSheet(
                    context: context,
                    initialConfig: const SessionRuntimeConfigDraft(
                      model: 'gpt-6.1-sol',
                    ),
                    provider: 'codex',
                    loadAvailableModels: () async => const [
                      RuntimeModelOptionModel(
                        id: 'gpt-6.1-sol',
                        label: 'gpt-6.1-sol',
                        source: 'config',
                        supportedReasoningEfforts: [
                          'low',
                          'medium',
                          'high',
                          'xhigh',
                          'max',
                          'ultra',
                        ],
                      ),
                    ],
                    title: '运行配置',
                    primaryLabel: '应用',
                  );
                },
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('打开'));
      await tester.pumpAndSettle();
      expect(find.text('默认 Default'), findsNothing);
      for (final level in ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']) {
        expect(find.text(reasoningEffortDisplayName(level)), findsOneWidget);
      }
      expect(find.text('速度'), findsNothing);
      expect(find.text('快速'), findsNothing);
      await tester.ensureVisible(find.text(reasoningEffortDisplayName(effort)));
      await tester.tap(find.text(reasoningEffortDisplayName(effort)));
      await tester.ensureVisible(find.text('应用'));
      await tester.tap(find.text('应用'));
      await tester.pumpAndSettle();
      expect(selected?.config.model, 'gpt-6.1-sol');
      expect(selected?.config.reasoningEffort, effort);
      expect(selected?.config.serviceTier, isNull);
    });
  }

  testWidgets('日常助手运行配置不保留权限模式', (tester) async {
    SessionRuntimeConfigResult? selected;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: FilledButton(
              onPressed: () async {
                selected = await showSessionRuntimeConfigSheet(
                  context: context,
                  initialConfig: const SessionRuntimeConfigDraft(
                    model: 'gpt-5.6-sol',
                    permissionMode: 'full',
                  ),
                  provider: 'codex',
                  loadAvailableModels: () async => const [
                    RuntimeModelOptionModel(
                      id: 'gpt-5.6-sol',
                      label: 'GPT-5.6 Sol',
                      source: 'config',
                    ),
                  ],
                  title: '运行配置',
                  primaryLabel: '应用',
                  preservePermissionMode: false,
                );
              },
              child: const Text('打开助手配置'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开助手配置'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('应用'));
    await tester.tap(find.text('应用'));
    await tester.pumpAndSettle();

    expect(selected?.config.permissionMode, isNull);
  });

  testWidgets('PI Agent 运行配置可保存到后续轮次且不提供速度配置', (tester) async {
    SessionRuntimeConfigResult? selected;
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: FilledButton(
              onPressed: () async {
                selected = await showSessionRuntimeConfigSheet(
                  context: context,
                  initialConfig: const SessionRuntimeConfigDraft(
                    model: 'pi-model',
                    reasoningEffort: 'high',
                    serviceTier: 'fast',
                  ),
                  provider: 'pi-agent',
                  capabilities: ProviderCapabilitiesModel.fallback(
                    sessionProvider: 'pi-agent',
                  ),
                  loadAvailableModels: () async => const [
                    RuntimeModelOptionModel(
                      id: 'pi-model',
                      label: 'PI Model',
                      source: 'config',
                      supportedReasoningEfforts: ['off', 'high'],
                    ),
                  ],
                  title: '运行配置',
                  primaryLabel: '应用到后续轮次',
                  secondaryLabel: '按此配置重建',
                );
              },
              child: const Text('打开 PI 配置'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开 PI 配置'));
    await tester.pumpAndSettle();

    expect(find.text('模型'), findsOneWidget);
    expect(find.text('推理强度'), findsOneWidget);
    expect(find.text('速度'), findsNothing);
    expect(find.text('应用到后续轮次'), findsOneWidget);
    expect(find.text('按此配置重建'), findsOneWidget);

    await tester.tap(find.text('应用到后续轮次'));
    await tester.pumpAndSettle();
    expect(selected?.action, SessionRuntimeConfigAction.apply);
    expect(selected?.config.model, 'pi-model');
    expect(selected?.config.reasoningEffort, 'high');
    expect(selected?.config.serviceTier, isNull);
  });
}
