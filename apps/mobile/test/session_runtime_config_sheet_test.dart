import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/usage_text.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_config_sheet.dart';

part 'session_runtime_sheet_cases.dart';

void main() {
  test('新建采用默认模型但不替对话指定推理，手选模型优先', () {
    final caps = ProviderCapabilitiesModel.fallback(sessionProvider: 'codex');
    const models = [
      RuntimeModelOptionModel(
        id: 'grok-4.7',
        label: 'Grok',
        source: 'config',
        supportedReasoningEfforts: ['low', 'high'],
        defaultReasoningEffort: 'low',
      ),
    ];
    const empty = SessionRuntimeConfigDraft(permissionMode: 'ask');
    final draft = empty.withDefaultModel(' grok-4.7 ');
    expect(draft.model, 'grok-4.7');
    expect(draft.reasoningEffort, isNull);
    expect(draft.permissionMode, 'ask');
    expect(
      draft.validateForCreation(
        assistantSession: true,
        capabilities: caps.runtimeConfig,
        models: models,
      ),
      isNull,
    );
    expect(
      draft.validateForCreation(
        assistantSession: false,
        capabilities: caps.runtimeConfig,
        models: models,
      ),
      '请选择推理强度。',
    );
    expect(
      empty.validateForCreation(
        assistantSession: true,
        capabilities: caps.runtimeConfig,
        models: models,
      ),
      '请选择模型。',
    );
    expect(empty.withDefaultModel('  '), same(empty));
    expect(draft.withDefaultModel('other-model'), same(draft));
    expect(empty.model, isNull);
  });

  for (final compact in [false, true]) {
    testWidgets('长模型列表${compact ? '小屏双倍字号与键盘' : '普通屏幕'}操作按钮保持可见', (
      tester,
    ) async {
      final size = compact ? const Size(320, 640) : const Size(390, 800);
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      tester.view.viewInsets = FakeViewPadding(bottom: compact ? 240 : 0);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetViewInsets);
      SessionRuntimeConfigResult? result;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(compact ? 2 : 1)),
            child: child!,
          ),
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () async {
                  result = await showSessionRuntimeConfigSheet(
                    context: context,
                    provider: 'codex',
                    initialConfig: const SessionRuntimeConfigDraft(
                      model: 'model-0',
                    ),
                    title: '模型与推理',
                    primaryLabel: '应用',
                    loadAvailableModels: () async => List.generate(
                      256,
                      (i) => RuntimeModelOptionModel(
                        id: 'model-$i',
                        label: '模型 $i',
                        source: 'config',
                      ),
                    ),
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
      final apply = find.widgetWithText(FilledButton, '应用');
      final before = tester.getRect(apply);
      expect(
        before.bottom,
        lessThanOrEqualTo(size.height - (compact ? 240 : 0)),
      );
      expect(tester.takeException(), isNull);
      await tester.drag(
        find.byType(SingleChildScrollView),
        const Offset(0, -180),
      );
      await tester.pumpAndSettle();
      expect(tester.getRect(apply), before);
      await tester.tap(apply);
      await tester.pumpAndSettle();
      expect(result?.action, SessionRuntimeConfigAction.apply);
      expect(result?.config.model, 'model-0');
    });
  }

  test('新建草稿重置本次模型推理Fast，保留权限且不改原草稿', () {
    const original = SessionRuntimeConfigDraft(
      model: 'temporary',
      reasoningEffort: 'high',
      serviceTier: 'fast',
      permissionMode: 'ask',
    );
    final reset = original.forNewSession();
    expect(reset.model, isNull);
    expect(reset.reasoningEffort, isNull);
    expect(reset.serviceTier, isNull);
    expect(reset.permissionMode, 'ask');
    expect(original.model, 'temporary');
    // 新草稿先清空临时选择，再由当前 Provider 补入有效默认模型。
    expect(reset.modelLabel, '选择模型');
  });
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  test('未来档位无需更新白名单且标签不是默认', () {
    const model = RuntimeModelOptionModel(
      id: 'future',
      label: 'Future',
      source: 'config',
      supportedReasoningEfforts: ['NativeDeep'],
      reasoningEffortLabels: {'NativeDeep': '深入'},
    );
    expect(reasoningEffortsForModel(model), ['NativeDeep']);
    expect(normalizeReasoningEffortForModel('NativeDeep', model), 'NativeDeep');
    expect(normalizeReasoningEffortForModel('nativedeep', model), isNull);
    expect(reasoningEffortLabelForModel(model, 'NativeDeep'), '深入');
    expect(reasoningEffortCompactLabel('OtherNative'), 'OtherNative');
  });
  test('模型推理级别由 metadata 决定并保持固定顺序', () {
    const sol = RuntimeModelOptionModel(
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
    );
    expect(reasoningEffortsForModel(sol), [
      'low',
      'medium',
      'high',
      'xhigh',
      'ultra',
      'max',
    ]);
    expect(
      reasoningEffortsForModel(
        const RuntimeModelOptionModel(
          id: 'custom-model',
          label: 'Custom',
          source: 'config',
          supportedReasoningEfforts: ['ultra', 'max'],
        ),
      ),
      ['ultra', 'max'],
    );
    expect(
      reasoningEffortsForModel(
        const RuntimeModelOptionModel(
          id: 'gpt-5.6-sol',
          label: 'GPT-5.6 Sol',
          source: 'config',
        ),
      ),
      [],
    );
  });

  test('切换 metadata 时清除不再支持的推理级别', () {
    const sol = RuntimeModelOptionModel(
      id: 'gpt-5.6-sol',
      label: 'GPT-5.6 Sol',
      source: 'config',
      supportedReasoningEfforts: ['low', 'xhigh', 'ultra', 'max'],
    );
    const terra = RuntimeModelOptionModel(
      id: 'gpt-5.6-terra',
      label: 'GPT-5.6 Terra',
      source: 'config',
      supportedReasoningEfforts: ['low', 'xhigh'],
    );
    expect(normalizeReasoningEffortForModel('max', sol), 'max');
    expect(normalizeReasoningEffortForModel('ultra', sol), 'ultra');
    expect(normalizeReasoningEffortForModel('max', terra), isNull);
    expect(normalizeReasoningEffortForModel('max', null), isNull);
    expect(normalizeReasoningEffortForModel('xhigh', terra), 'xhigh');
  });

  test('GPT-6.1 Sol JSON 元数据保留六档且不增加 Fast', () {
    const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
    final sol = RuntimeModelOptionModel.fromJson({
      'id': 'gpt-6.1-sol',
      'label': 'gpt-6.1-sol',
      'source': 'config',
      'supportedReasoningEfforts': efforts,
      'supportedServiceTiers': <String>[],
    });

    expect(reasoningEffortsForModel(sol), efforts);
    for (final effort in efforts) {
      expect(normalizeReasoningEffortForModel(effort, sol), effort);
    }
    expect(normalizeReasoningEffortForModel(null, sol), isNull);
    expect(normalizeReasoningEffortForModel('none', sol), isNull);
    expect(normalizeReasoningEffortForModel('minimal', sol), isNull);
    expect(normalizeServiceTierForModel('fast', sol), isNull);
  });

  test('Fast 只在模型声明能力时保留', () {
    const fastModel = RuntimeModelOptionModel(
      id: 'gpt-5.6-sol',
      label: 'GPT-5.6 Sol',
      source: 'config',
      supportedServiceTiers: ['fast'],
    );
    const standardModel = RuntimeModelOptionModel(
      id: 'third-party-model',
      label: 'Third Party',
      source: 'config',
    );

    expect(normalizeServiceTierForModel('fast', fastModel), 'fast');
    expect(normalizeServiceTierForModel('fast', standardModel), isNull);
    expect(normalizeServiceTierForModel('fast', null), isNull);
    expect(normalizeServiceTierForModel(null, fastModel), isNull);
  });

  test('推理强度中文模式显示中文和英文且层级映射正确', () {
    expect(reasoningEffortDisplayName(null), '默认 Default');
    expect(reasoningEffortDisplayName('low'), '低 Low');
    expect(reasoningEffortDisplayName('medium'), '中 Medium');
    expect(reasoningEffortDisplayName('high'), '高 High');
    expect(reasoningEffortDisplayName('xhigh'), '极高 XHigh');
    expect(reasoningEffortDisplayName('ultra'), '超高 Ultra');
    expect(reasoningEffortDisplayName('max'), '最高 Max');
    expect(reasoningEffortCompactLabel('xhigh'), '极高 XHigh');
    expect(reasoningEffortCompactLabel('ultra'), '超高 Ultra');
    expect(reasoningEffortCompactLabel('max'), '最高 Max');
    expect(UsageText.reasoningEffortShortLabel('high'), '高');
    expect(UsageText.reasoningEffortShortLabel('max'), '最高');

    AppText.setLocalePreset(AppLocalePreset.en);
    expect(reasoningEffortDisplayName(null), 'Default');
    expect(reasoningEffortDisplayName('xhigh'), 'XHigh');
    expect(reasoningEffortDisplayName('ultra'), 'Ultra');
    expect(reasoningEffortDisplayName('max'), 'Max');
    expect(reasoningEffortCompactLabel('xhigh'), 'XHigh');
    expect(reasoningEffortCompactLabel('ultra'), 'Ultra');
    expect(reasoningEffortCompactLabel('max'), 'Max');
    expect(UsageText.reasoningEffortShortLabel('high'), 'High');
    expect(UsageText.reasoningEffortShortLabel('max'), 'Max');
  });

  _registerRuntimeSheetTests();
}
