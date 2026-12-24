import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_config_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_model_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_quick_selector.dart';

const _models = [
  RuntimeModelOptionModel(
    id: 'sol',
    label: 'Sol',
    source: 'test',
    supportedReasoningEfforts: ['high', 'ultra'],
    supportedServiceTiers: ['fast'],
  ),
  RuntimeModelOptionModel(
    id: 'terra',
    label: 'Terra',
    source: 'test',
    supportedReasoningEfforts: ['high', 'ultra'],
    supportedServiceTiers: ['fast'],
  ),
  RuntimeModelOptionModel(
    id: 'luna',
    label: 'Luna',
    source: 'test',
    supportedReasoningEfforts: ['high'],
  ),
];
const _modelButton = ValueKey('session-runtime-model-button');
const _panel = ValueKey('session-runtime-model-panel');
const _list = ValueKey('session-runtime-model-list');
const _search = ValueKey('session-runtime-model-search');

List<RuntimeModelOptionModel> _longCatalog() => List.generate(
  256,
  (index) => RuntimeModelOptionModel(
    id: 'custom-$index',
    label: '模型 ${index.toString().padLeft(3, '0')}',
    source: 'test',
  ),
);

Future<void> _settle(WidgetTester tester) async {
  // Fast 粒子按设计持续播放；推进普通转场即可，不能等待所有动画永久停下。
  await tester.pump();
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 550));
}

class _Harness {
  int loads = 0;
  final submitted = <SessionRuntimeConfigDraft>[];
  SessionRuntimeConfigDraft config;
  _Harness({String? selectedModel = 'sol'})
    : config = SessionRuntimeConfigDraft(
        model: selectedModel,
        reasoningEffort: 'high',
        serviceTier: 'fast',
      );

  Future<void> mount(
    WidgetTester tester, {
    List<RuntimeModelOptionModel> models = _models,
    ThemeData? theme,
    double textScale = 1,
    double? keyboardHeight,
    String defaultModel = 'luna',
    Future<void> Function()? save,
  }) async {
    if (keyboardHeight != null) {
      tester.view.viewInsets = FakeViewPadding(
        bottom: keyboardHeight * tester.view.devicePixelRatio,
      );
      addTearDown(tester.view.resetViewInsets);
    }
    var saving = false;
    final catalog = RuntimeModelProviderModel(
      provider: 'test',
      label: 'Test',
      models: models,
      capabilities: ProviderCapabilitiesModel.safe(),
      defaultModel: defaultModel,
      defaultModelSource: 'provider-default',
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: theme ?? AppThemeFactory.warmPaper(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!,
        ),
        home: StatefulBuilder(
          builder: (context, setState) => Scaffold(
            body: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Align(
                alignment: Alignment.bottomRight,
                child: SessionRuntimeQuickSelector(
                  modelLabel: models
                      .firstWhere(
                        (model) => model.id == (config.model ?? defaultModel),
                        orElse: () => models.first,
                      )
                      .label,
                  selectedModel: config.model,
                  effectiveModel: config.model ?? defaultModel,
                  reasoningEffort: config.reasoningEffort,
                  serviceTier: config.serviceTier,
                  enabled: !saving,
                  loadAvailableModels: () async => models,
                  loadProviderCatalog: () async {
                    loads += 1;
                    return catalog;
                  },
                  onSelected: (draft) async {
                    submitted.add(draft);
                    setState(() => saving = true);
                    try {
                      await save?.call();
                      setState(() => config = draft);
                    } catch (_) {
                      // 与页面已有错误处理相同：保存失败保留服务端原配置。
                    } finally {
                      setState(() => saving = false);
                    }
                  },
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byTooltip(AppText.current('选择模型、速度和推理强度')));
    await _settle(tester);
    await openModels(tester);
  }

  Future<void> openModels(WidgetTester tester) async {
    await tester.tap(find.byKey(_modelButton));
    await _settle(tester);
  }
}

void main() {
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('整行点选后即时返回并保留兼容档位，只提交一次', (tester) async {
    final harness = _Harness();
    await harness.mount(tester);
    expect(find.byKey(_search), findsNothing);
    final row = find
        .ancestor(of: find.text('Terra'), matching: find.byType(InkWell))
        .first;
    final rect = tester.getRect(row);
    expect(rect.height, greaterThanOrEqualTo(48));
    await tester.tapAt(Offset(rect.right - 16, rect.center.dy));
    await _settle(tester);
    expect(harness.submitted, hasLength(1));
    expect(harness.config.model, 'terra');
    expect(harness.config.reasoningEffort, 'high');
    expect(harness.config.serviceTier, 'fast');
    expect(find.byKey(_panel), findsNothing);
    expect(
      find.descendant(
        of: find.byKey(_modelButton),
        matching: find.text('Terra'),
      ),
      findsOneWidget,
    );
    await harness.openModels(tester);
    expect(harness.loads, 1);
    expect(
      tester.getSemantics(
        find.descendant(
          of: find.byKey(_list),
          matching: find.text('Terra'),
        ),
      ),
      matchesSemantics(
        isSelected: true,
        isButton: true,
        hasTapAction: true,
        hasEnabledState: true,
        isEnabled: true,
        hasSelectedState: true,
        isFocusable: true,
        hasFocusAction: true,
        label: 'Terra',
        textDirection: TextDirection.ltr,
      ),
    );
  });

  testWidgets('不同高度的长名称完整显示，当前项定位和悬浮勾选保持准确', (tester) async {
    tester.view.physicalSize = const Size(320, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final models = List.generate(
      32,
      (i) => RuntimeModelOptionModel(
        id: 'long-$i',
        label: '$i Claude Enterprise Extended Context 超长模型名称',
        source: 'test',
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(2)),
          child: child!,
        ),
        home: Scaffold(
          body: SessionRuntimeModelPanel(
            models: models,
            selectedModel: 'long-28',
            enabled: true,
            maxHeight: 650,
            onBack: () {},
            onSelected: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final text = find.text(models[28].label);
    expect(text, findsOneWidget);
    final paragraph = tester.renderObject<RenderParagraph>(text);
    expect(paragraph.didExceedMaxLines, isFalse);
    final rect = tester.getRect(text);
    final list = tester.getRect(find.byKey(_list));
    expect(rect.top, greaterThanOrEqualTo(list.top));
    expect(rect.bottom, lessThanOrEqualTo(list.bottom));
    expect(rect.height, greaterThan(60));
    expect(
      tester.getRect(find.byIcon(Icons.check_rounded)).bottom,
      lessThanOrEqualTo(rect.top),
    );
    expect(
      find
          .descendant(of: find.byKey(_list), matching: find.byType(Text))
          .evaluate()
          .length,
      lessThan(15),
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('模型列表不提供默认项，只列具体模型', (tester) async {
    final harness = _Harness();
    await harness.mount(tester);
    expect(find.text('默认 · Luna'), findsNothing);
    expect(find.textContaining('默认'), findsNothing);
    expect(find.text('Luna'), findsOneWidget);
  });

  testWidgets('256 项目录只构建可见区域，当前模型与末项均可达', (tester) async {
    final harness = _Harness(selectedModel: 'custom-220');
    await harness.mount(
      tester,
      models: _longCatalog(),
      defaultModel: 'custom-0',
    );
    expect(tester.getRect(find.byKey(_panel)).height, lessThanOrEqualTo(360));
    final listModels = find.descendant(
      of: find.byKey(_list),
      matching: find.byType(Text),
    );
    expect(listModels.evaluate().length, lessThan(24));
    expect(
      find.descendant(
        of: find.byKey(_list),
        matching: find.text('模型 220'),
      ),
      findsOneWidget,
    );
    final scrollable = find.descendant(
      of: find.byKey(_list),
      matching: find.byType(Scrollable),
    );
    await tester.scrollUntilVisible(
      find.text('模型 255'),
      280,
      scrollable: scrollable,
    );
    await tester.tap(find.text('模型 255'));
    await _settle(tester);
    expect(harness.config.model, 'custom-255');
    expect(harness.submitted, hasLength(1));
    expect(harness.loads, 1);
    expect(tester.takeException(), isNull);
  });

  testWidgets('本地搜索支持名称和 ID，清空、无结果与返回不增加请求', (tester) async {
    final harness = _Harness(selectedModel: 'custom-0');
    await harness.mount(
      tester,
      models: _longCatalog(),
      defaultModel: 'custom-0',
    );
    final search = find.byKey(_search);
    await tester.enterText(search, ' CUSTOM-255 ');
    await tester.pumpAndSettle();
    expect(find.text('模型 255'), findsOneWidget);
    expect(find.text('默认 · 模型 000'), findsNothing);
    await tester.enterText(search, '模型 200');
    await tester.pumpAndSettle();
    expect(
      find.descendant(of: find.byKey(_list), matching: find.text('模型 200')),
      findsOneWidget,
    );
    await tester.enterText(search, '不存在的模型');
    await tester.pumpAndSettle();
    expect(find.text('没有匹配的模型'), findsOneWidget);
    await tester.tap(find.byTooltip('清空搜索'));
    await tester.pumpAndSettle();
    expect(find.text('没有匹配的模型'), findsNothing);
    expect(
      find.descendant(
        of: find.byKey(_list),
        matching: find.text('模型 000'),
      ),
      findsOneWidget,
    );
    await tester.tap(
      find.byKey(const ValueKey('session-runtime-model-menu-back')),
    );
    await _settle(tester);
    await harness.openModels(tester);
    expect(
      tester.widget<TextField>(find.byKey(_search)).controller!.text,
      isEmpty,
    );
    expect(harness.submitted, isEmpty);
    expect(harness.loads, 1);
    expect(tester.takeException(), isNull);
  });

  testWidgets('保存期间禁用重复选择，失败后保持原配置', (tester) async {
    final pending = Completer<void>();
    final harness = _Harness();
    await harness.mount(tester, save: () => pending.future);
    await tester.tap(find.text('Terra'));
    await tester.pump();
    expect(find.byKey(_panel), findsNothing);
    expect(find.byKey(_modelButton), findsNothing);
    expect(harness.submitted, hasLength(1));
    pending.completeError(Exception('保存失败'));
    await _settle(tester);
    expect(harness.config.model, 'sol');
    expect(
      find.descendant(
        of: find.byKey(_modelButton),
        matching: find.text('Sol'),
      ),
      findsOneWidget,
    );
    await harness.openModels(tester);
    expect(harness.loads, 1);
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
  });

  testWidgets('搜索过程中弹出键盘仍保留焦点与完整可操作区域', (tester) async {
    tester.view.physicalSize = const Size(320, 568);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetViewInsets);
    final harness = _Harness(selectedModel: 'custom-0');
    await harness.mount(
      tester,
      models: _longCatalog(),
      defaultModel: 'custom-0',
    );
    await tester.tap(find.byKey(_search));
    await tester.showKeyboard(find.byKey(_search));
    tester.view.viewInsets = const FakeViewPadding(bottom: 216);
    await _settle(tester);
    expect(find.byKey(_panel), findsOneWidget);
    final field = tester.widget<EditableText>(find.byType(EditableText));
    expect(field.focusNode.hasFocus, isTrue);
    expect(tester.getRect(find.byKey(_panel)).bottom, lessThanOrEqualTo(352));
    await tester.enterText(find.byKey(_search), 'custom-255');
    await _settle(tester);
    await tester.tap(find.text('模型 255'));
    await _settle(tester);
    expect(harness.config.model, 'custom-255');
    expect(tester.takeException(), isNull);
  });

  for (final (name, theme) in [
    ('专业浅色', AppThemeFactory.professionalLight()),
    ('暖纸浅色', AppThemeFactory.warmPaper()),
    ('开发者深色', AppThemeFactory.developerDark()),
  ]) {
    testWidgets('$name 下英文小屏大字体和键盘仍可选择', (tester) async {
      tester.view.physicalSize = const Size(320, 568);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      AppText.setLocalePreset(AppLocalePreset.en);
      final harness = _Harness(selectedModel: 'custom-0');
      await harness.mount(
        tester,
        models: _longCatalog(),
        defaultModel: 'custom-0',
        theme: theme,
        textScale: 2,
        keyboardHeight: 216,
      );
      expect(find.text('Choose model'), findsOneWidget);
      final panelRect = tester.getRect(find.byKey(_panel));
      expect(panelRect.left, 0);
      expect(panelRect.right, 320);
      expect(panelRect.bottom, lessThanOrEqualTo(568 - 216));
      await tester.enterText(find.byKey(_search), 'custom-255');
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.tap(find.text('模型 255'));
      await tester.pumpAndSettle();
      expect(harness.config.model, 'custom-255');
      expect(tester.takeException(), isNull);
    });
  }
}
