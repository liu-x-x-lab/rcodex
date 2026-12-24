import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/screens/taskbot_detail_screen.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';

class _FakeUsageGatewayApi extends GatewayApi {
  const _FakeUsageGatewayApi();

  @override
  Future<List<AgentProviderConfigModel>> fetchProviders(
    AuthConfig config, {
    String? providerType,
  }) async => [
    AgentProviderConfigModel.fromJson({
      'id': 'prov-codex',
      'type': 'codex',
      'sessionProvider': 'codex',
      'displayName': 'OpenClaw Codex',
      'enabled': true,
      'defaultModel': 'gpt-5.4',
      'models': ['gpt-5.4'],
    }),
  ];
}

void main() {
  const config = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'tester',
    token: 'test-token',
  );

  tearDown(() {
    AppText.setLocalePreset(AppLocalePreset.system);
    AppText.setResolvedLocale(const Locale('zh'));
  });

  test('TaskBotChatMessage.fromJson 完整解析 reasoningEffort 与 usage 且过滤无效用量', () {
    final withUsage = TaskBotChatMessage.fromJson({
      'id': 'm-usage',
      'role': 'assistant',
      'content': '已完成全链路改造',
      'provider': 'codex',
      'model': 'gpt-5.4',
      'reasoningEffort': 'xhigh',
      'usage': {
        'inputTokens': 10000,
        'outputTokens': 2340,
        'cachedInputTokens': 8000,
        'totalTokens': 12340,
        'durationMs': 4200,
        'tokensPerSecond': 42.5,
      },
      'createdAt': '2026-12-13T10:15:00.000Z',
    });
    expect(withUsage.reasoningEffort, 'xhigh');
    expect(withUsage.usage, isNotNull);
    expect(withUsage.usage!.inputTokens, 10000);
    expect(withUsage.usage!.outputTokens, 2340);
    expect(withUsage.usage!.cachedInputTokens, 8000);
    expect(withUsage.usage!.totalTokens, 12340);
    expect(withUsage.usage!.durationMs, 4200);
    expect(withUsage.usage!.tokensPerSecond, 42.5);

    final zeroUsage = TaskBotChatMessage.fromJson({
      'id': 'm-zero',
      'role': 'assistant',
      'content': '旧消息',
      'usage': {'inputTokens': 0, 'outputTokens': 0, 'totalTokens': 0},
    });
    expect(zeroUsage.usage, isNull);

    final zeroTotalEvenWithInput = TaskBotChatMessage.fromJson({
      'id': 'm-zero-total',
      'role': 'assistant',
      'content': '异常消息',
      'usage': {'inputTokens': 100, 'outputTokens': 20, 'totalTokens': 0},
    });
    expect(zeroTotalEvenWithInput.usage, isNull);

    final legacyMsg = TaskBotChatMessage.fromJson({
      'id': 'm-legacy',
      'role': 'assistant',
      'content': '历史消息',
      'model': 'claude-opus-4-6',
    });
    expect(legacyMsg.reasoningEffort, isNull);
    expect(legacyMsg.usage, isNull);
  });

  testWidgets('TaskBotDetailScreen 展示 model·effort、tok·tok/s、Tooltip 并支持 300px 窄屏不溢出', (
    tester,
  ) async {
    AppText.setLocalePreset(AppLocalePreset.zh);
    tester.view.physicalSize = const Size(300, 720);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final providerRepo = AgentProviderRepository(api: const _FakeUsageGatewayApi());
    const bot = TaskBotModel(
      id: 'bot-usage',
      name: '全栈助手',
      provider: 'codex',
      model: 'gpt-5.4',
    );
    final view = TaskBotPrimaryChatView.fromJson({
      'thread': {
        'id': 'primary',
        'botId': 'bot-usage',
        'title': '全栈助手',
        'status': 'idle',
        'messages': [
          {
            'id': 'm-user',
            'role': 'user',
            'content': '帮我检查一下性能指标',
            'createdAt': '2026-12-13T10:00:00.000Z',
          },
          {
            'id': 'm-rich',
            'role': 'assistant',
            'content': '第一段结论。\n\n第二段明细。',
            'provider': 'codex',
            'model': 'gpt-5.4',
            'reasoningEffort': 'xhigh',
            'usage': {
              'inputTokens': 10000,
              'outputTokens': 2340,
              'cachedInputTokens': 8000,
              'totalTokens': 12340,
              'durationMs': 4200,
              'tokensPerSecond': 42.5,
            },
            'createdAt': '2026-12-13T10:01:00.000Z',
          },
          {
            'id': 'm-no-speed',
            'role': 'assistant',
            'content': '无速度仅有总用量。',
            'provider': 'codex',
            'model': 'gpt-5.4',
            'reasoningEffort': 'default',
            'usage': {
              'inputTokens': 500,
              'outputTokens': 120,
              'totalTokens': 620,
            },
            'createdAt': '2026-12-13T10:02:00.000Z',
          },
          {
            'id': 'm-legacy',
            'role': 'assistant',
            'content': '历史无用量消息。',
            'model': 'claude-opus-4-6',
            'reasoningEffort': 'default',
            'createdAt': '2026-12-13T10:03:00.000Z',
          },
        ],
      },
      'activeTasks': const [],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotDetailScreen(
          config: config,
          bot: bot,
          providerRepository: providerRepo,
          fetchChat: (_) async => view,
          loadModelCatalog: ({bool forceRefresh = false}) async =>
              const RuntimeModelCatalogModel(providers: []),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('gpt-5.4 · Extra High'), findsOneWidget);
    expect(find.byKey(const ValueKey('taskbot-msg-usage-m-rich')), findsOneWidget);
    expect(find.text('12.3k tok · 42.5 tok/s'), findsOneWidget);

    final richTooltip = tester.widget<Tooltip>(
      find.ancestor(
        of: find.byKey(const ValueKey('taskbot-msg-usage-m-rich')),
        matching: find.byType(Tooltip),
      ),
    );
    expect(
      richTooltip.message,
      '输入 10000 tok · 缓存命中 8000 tok · 输出 2340 tok · 总计 12340 tok · 耗时 4.2s · 生成速度 42.5 tok/s',
    );

    // 仅有 totalTokens 无 tokensPerSecond 时仅展示 tok，不拼 0.0 tok/s
    expect(find.byKey(const ValueKey('taskbot-msg-usage-m-no-speed')), findsOneWidget);
    expect(find.text('620 tok'), findsOneWidget);
    expect(find.textContaining('0.0 tok/s'), findsNothing);

    // 旧消息无 usage 时不显示 0 tok，且忽略 default 推理强度
    expect(find.byKey(const ValueKey('taskbot-msg-usage-m-legacy')), findsNothing);
    expect(find.text('claude-opus-4-6'), findsOneWidget);
    expect(find.textContaining('claude-opus-4-6 · default'), findsNothing);
    expect(find.text('0 tok'), findsNothing);
  });

  testWidgets('TaskBotDetailScreen 支持外层 SelectionArea 跨段选区及用户/助手消息一键复制全文', (
    tester,
  ) async {
    AppText.setLocalePreset(AppLocalePreset.zh);
    final clipboardHistory = <String>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          final args = call.arguments as Map?;
          clipboardHistory.add(args?['text']?.toString() ?? '');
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

    final providerRepo = AgentProviderRepository(api: const _FakeUsageGatewayApi());
    const bot = TaskBotModel(
      id: 'bot-copy',
      name: '复制测试助手',
      provider: 'codex',
      model: 'gpt-5.4',
    );
    const userContent = '用户第一段\n\n用户第二段';
    const assistantContent = '助手第一段结论。\n\n- 要点 A\n- 要点 B';

    final view = TaskBotPrimaryChatView.fromJson({
      'thread': {
        'id': 'primary',
        'botId': 'bot-copy',
        'title': '复制测试助手',
        'status': 'idle',
        'messages': [
          {
            'id': 'm-user',
            'role': 'user',
            'content': userContent,
            'createdAt': '2026-12-13T10:00:00.000Z',
          },
          {
            'id': 'm-bot',
            'role': 'assistant',
            'content': assistantContent,
            'model': 'gpt-5.4',
            'createdAt': '2026-12-13T10:01:00.000Z',
          },
        ],
      },
      'activeTasks': const [],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: TaskBotDetailScreen(
          config: config,
          bot: bot,
          providerRepository: providerRepo,
          fetchChat: (_) async => view,
          loadModelCatalog: ({bool forceRefresh = false}) async =>
              const RuntimeModelCatalogModel(providers: []),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 助手回复正文外层由 SelectionArea 包裹，内部 MarkdownMessageContent(selectable: false)
    final markdownFinder = find.byType(MarkdownMessageContent);
    expect(markdownFinder, findsOneWidget);
    final markdownWidget = tester.widget<MarkdownMessageContent>(markdownFinder);
    expect(markdownWidget.selectable, isFalse);
    expect(
      find.ancestor(of: markdownFinder, matching: find.byType(SelectionArea)),
      findsOneWidget,
    );

    // 点击助手消息头部 `...` 按钮弹出「复制全文」并写入剪贴板
    await tester.tap(find.byKey(const ValueKey('taskbot-msg-actions-m-bot')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('taskbot-msg-menu-m-bot')), findsOneWidget);
    expect(find.text('复制全文'), findsOneWidget);

    await tester.tap(find.text('复制全文'));
    await tester.pump();
    expect(clipboardHistory.last, assistantContent);
    expect(find.text('已复制'), findsOneWidget);
    await tester.pump(const Duration(seconds: 3));
    await tester.pumpAndSettle();

    // 长按用户消息头部弹出「复制全文」并写入剪贴板
    await tester.longPress(find.byKey(const ValueKey('taskbot-msg-actions-m-user')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('taskbot-msg-menu-m-user')), findsOneWidget);
    await tester.tap(find.text('复制全文'));
    await tester.pump();
    expect(clipboardHistory.last, userContent);
    await tester.pump(const Duration(seconds: 3));
    await tester.pumpAndSettle();
  });
}
