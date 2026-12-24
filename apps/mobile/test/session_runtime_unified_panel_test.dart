import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/widgets/provider_icon.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_config_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_quick_selector.dart';

void main() {
  const models = [
    RuntimeModelOptionModel(
      id: 'gemini-4-neon',
      label: 'Gemini 4 Neon',
      source: 'antigravity',
      supportedReasoningEfforts: ['low', 'medium', 'high', 'ultra'],
      defaultReasoningEffort: 'high',
    ),
    RuntimeModelOptionModel(
      id: 'gpt-6.1-sol',
      label: 'GPT-6.1 Sol',
      source: 'codex',
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      defaultReasoningEffort: 'medium',
      supportedServiceTiers: ['fast'],
    ),
    RuntimeModelOptionModel(
      id: 'claude-haiku-4-5',
      label: 'Claude Haiku 4.5',
      source: 'claude-code',
    ),
  ];

  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  test('ProviderIcon 准确匹配 9 大模型家族品牌与多模型渠道优先级', () {
    expect(
      ProviderIcon.resolveProviderKey(
        provider: 'antigravity',
        modelLabel: 'claude-opus-5-5',
      ),
      'anthropic',
    );
    expect(
      ProviderIcon.resolveProviderKey(
        provider: 'antigravity',
        modelLabel: 'Gemini 4 Neon',
      ),
      'google',
    );
    expect(
      ProviderIcon.resolveProviderKey(provider: 'codex', modelLabel: 'gpt-6.1-sol'),
      'openai',
    );
    expect(
      ProviderIcon.resolveProviderKey(provider: 'codex', modelLabel: 'grok-4.7'),
      'xai',
    );
    expect(
      ProviderIcon.resolveProviderKey(provider: 'codex', modelLabel: 'qwen-3-max'),
      'qwen',
    );
    expect(
      ProviderIcon.resolveProviderKey(provider: 'codex', modelLabel: 'glm-5.3'),
      'zhipu',
    );
    expect(ProviderIcon.hasKnownBrand('tokenz'), isFalse);
    expect(ProviderIcon.hasKnownBrand('custom-relay'), isFalse);
    expect(
      ProviderIcon.resolveProviderKey(
        provider: 'tokenz-vip',
        modelLabel: 'claude-opus-4-6',
      ),
      'anthropic',
    );
  });

  testWidgets('未内置第三方中转站品牌在亮暗模式下优雅回退默认字母图标', (
    tester,
  ) async {
    for (final brightness in [Brightness.light, Brightness.dark]) {
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(brightness: brightness),
          home: const Scaffold(
            body: Row(
              children: [
                ProviderIcon(providerKey: 'tokenz', size: 24),
                ProviderIcon(providerKey: 'custom-relay', size: 24),
              ],
            ),
          ),
        ),
      );
      expect(find.byType(SvgPicture), findsNothing);
      expect(find.text('T'), findsOneWidget);
      expect(find.text('C'), findsOneWidget);
    }
  });

  testWidgets('一体化弹窗同屏展示品牌图标、模型列表、常驻星光滑轨与 Fast 胶囊，支持中英双语', (
    tester,
  ) async {
    var draft = const SessionRuntimeConfigDraft(
      model: 'gemini-4-neon',
      reasoningEffort: 'high',
    );

    Widget buildApp(AppLocalePreset preset) {
      AppText.setLocalePreset(preset);
      return StatefulBuilder(
        builder: (context, setState) {
          return MaterialApp(
            home: Scaffold(
              body: Align(
                alignment: Alignment.bottomRight,
                child: SessionRuntimeQuickSelector(
                  unifiedPanel: true,
                  providerHint: 'antigravity',
                  modelLabel: draft.model == 'gpt-6.1-sol'
                      ? 'GPT-6.1 Sol'
                      : draft.model == 'claude-haiku-4-5'
                      ? 'Claude Haiku 4.5'
                      : 'Gemini 4 Neon',
                  selectedModel: draft.model,
                  effectiveModel: draft.model ?? '',
                  reasoningEffort: draft.reasoningEffort,
                  serviceTier: draft.serviceTier,
                  enabled: true,
                  loadAvailableModels: () async => models,
                  onSelected: (next) async {
                    setState(() => draft = next);
                  },
                ),
              ),
            ),
          );
        },
      );
    }

    // 1. 中文环境：校验紧凑锚点（品牌图标 + 模型名 + High）与单层直开弹窗
    await tester.pumpWidget(buildApp(AppLocalePreset.zh));
    expect(
      find.byKey(const ValueKey('session-runtime-anchor-brand-icon')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('session-runtime-anchor-reasoning-badge')),
      findsOneWidget,
    );
    expect(find.text('High'), findsOneWidget);

    await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
    await tester.pumpAndSettle();

    // 模型列表与推理等级滑轨同屏展示，且条内常驻星点粒子
    expect(
      find.byKey(const ValueKey('session-runtime-model-panel')),
      findsOneWidget,
    );
    expect(find.text('推理等级'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('session-runtime-effort-slider')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('session-runtime-star-particles')),
      findsOneWidget,
    );
    // Gemini 不支持 Fast，无 Fast 开关
    expect(
      find.byKey(const ValueKey('session-runtime-fast-toggle')),
      findsNothing,
    );

    // 2. 切换至支持 Fast 的 GPT-6.1 Sol：保持弹窗展开并立即显示 Fast 胶囊开关
    await tester.tap(find.text('GPT-6.1 Sol'));
    await tester.pumpAndSettle();
    expect(draft.model, 'gpt-6.1-sol');
    expect(
      find.byKey(const ValueKey('session-runtime-control-panel')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('session-runtime-fast-toggle')),
      findsOneWidget,
    );

    // 点击 Ultra 档位与开启 Fast（注意开启 Fast 后粒子循环动画运行，使用 pump 推进）
    await tester.tap(
      find.byKey(const ValueKey('session-runtime-effort-stop-ultra')),
    );
    await tester.pump(const Duration(milliseconds: 200));
    expect(draft.reasoningEffort, 'ultra');

    await tester.tap(find.byKey(const ValueKey('session-runtime-fast-toggle')));
    await tester.pump(const Duration(milliseconds: 200));
    expect(draft.serviceTier, 'fast');
    expect(
      find.byKey(const ValueKey('session-runtime-fast-particles')),
      findsOneWidget,
    );

    // 3. 切换至无推理且无 Fast 的 Claude Haiku 4.5：短暂勾选反馈后自动收起弹窗
    await tester.tap(find.text('Claude Haiku 4.5'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pumpAndSettle();
    expect(draft.model, 'claude-haiku-4-5');
    expect(
      find.byKey(const ValueKey('session-runtime-control-panel')),
      findsNothing,
    );

    // 4. 英文环境校验双语文案（Reasoning Level / Refresh models）
    draft = const SessionRuntimeConfigDraft(
      model: 'gpt-6.1-sol',
      reasoningEffort: 'high',
    );
    await tester.pumpWidget(buildApp(AppLocalePreset.en));
    await tester.tap(
      find.byTooltip('Choose model, speed, and reasoning effort'),
    );
    await tester.pumpAndSettle();
    expect(find.text('Reasoning Level'), findsOneWidget);
    expect(find.byTooltip('Refresh models'), findsOneWidget);
  });

  testWidgets('右侧带上下文圆环与权限按钮时，一体化弹窗仍靠右贴齐 16dp 屏幕安全线且保留内部安全边距', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(393, 852);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              child: Row(
                children: [
                  const Expanded(child: Text('就绪')),
                  SessionRuntimeQuickSelector(
                    unifiedPanel: true,
                    providerHint: 'antigravity',
                    modelLabel: 'Gemini 4 Neon',
                    selectedModel: 'gemini-4-neon',
                    effectiveModel: 'gemini-4-neon',
                    reasoningEffort: 'high',
                    showContextUsage: true,
                    contextUsedTokens: 32000,
                    contextWindowTokens: 128000,
                    enabled: true,
                    loadAvailableModels: () async => models,
                    onSelected: (_) async {},
                  ),
                  const SizedBox(width: 36, height: 36), // 模拟右侧权限盾牌按钮
                ],
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
    await tester.pumpAndSettle();

    final cardRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-menu-background')),
    );
    final listRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-model-panel')),
    );
    final sliderRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-effort-slider')),
    );

    // 卡片净宽 280dp，右边缘精准对齐屏幕右侧 16dp 安全线（393 - 16 = 377），不再偏在屏幕中间
    expect(cardRect.width, closeTo(280, 0.5));
    expect(cardRect.right, closeTo(393 - 16, 0.5));
    expect(cardRect.left, closeTo(393 - 16 - 280, 0.5));

    // 卡片内部四周保留充足的边缘安全距离（左右 >= 12dp，上 >= 10dp，下 >= 12dp）
    expect(listRect.left - cardRect.left, greaterThanOrEqualTo(12));
    expect(cardRect.right - listRect.right, greaterThanOrEqualTo(12));
    expect(sliderRect.left - cardRect.left, greaterThanOrEqualTo(14));
    expect(cardRect.right - sliderRect.right, greaterThanOrEqualTo(14));
    expect(cardRect.bottom - sliderRect.bottom, greaterThanOrEqualTo(12));
    expect(tester.takeException(), isNull);
  });
}
