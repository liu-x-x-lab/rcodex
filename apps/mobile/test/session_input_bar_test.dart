import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/models/workspace_file_reference.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/session_input_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/session_input_mode_aura.dart';
import 'package:remote_vibecoding_mobile/widgets/session_permission_selector.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_quick_selector.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  testWidgets('SessionInputBar 中英文均只展示轮次总计时', (tester) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    Future<void> pumpBar() {
      return tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SessionInputBar(
              controller: controller,
              enabled: true,
              submitting: false,
              statusText: '执行中',
              elapsedText: '02:15',
              runtimeConfigControl: const Text('GPT 5.6 Sol · 最高 Max'),
              actionLabel: '发送',
              onSubmit: () {},
            ),
          ),
        ),
      );
    }

    await pumpBar();
    expect(find.text('02:15'), findsOneWidget);
    expect(find.textContaining('12K'), findsNothing);
    expect(find.textContaining('计时'), findsNothing);
    expect(find.textContaining('本轮'), findsNothing);
    expect(find.textContaining('总'), findsNothing);

    AppText.setLocalePreset(AppLocalePreset.en);
    await pumpBar();
    expect(find.text('02:15'), findsOneWidget);
    expect(find.textContaining('12K'), findsNothing);
    expect(find.textContaining('Timer'), findsNothing);
    expect(find.textContaining('Turn'), findsNothing);
    expect(find.textContaining('Total'), findsNothing);
  });

  testWidgets('SessionInputBar 计时由时钟驱动时只刷新耗时文本', (tester) async {
    final controller = TextEditingController();
    final clock = ValueNotifier(DateTime.utc(2026, 1, 1, 0, 2, 15));
    addTearDown(controller.dispose);
    addTearDown(clock.dispose);
    String format(DateTime now) {
      final seconds = now.difference(DateTime.utc(2026)).inSeconds;
      return '${(seconds ~/ 60).toString().padLeft(2, '0')}:'
          '${(seconds % 60).toString().padLeft(2, '0')}';
    }

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            statusText: '执行中',
            elapsedText: '02:15',
            elapsedClock: clock,
            elapsedTextAt: format,
            actionLabel: '发送',
            onSubmit: () {},
          ),
        ),
      ),
    );
    expect(find.text('02:15'), findsOneWidget);

    clock.value = DateTime.utc(2026, 1, 1, 0, 2, 16);
    await tester.pump();
    expect(find.text('02:16'), findsOneWidget);
    expect(find.text('02:15'), findsNothing);
  });

  testWidgets('真实模型选择器贴近状态条右侧且强度弹窗铺满屏幕', (tester) async {
    const models = [
      RuntimeModelOptionModel(
        id: 'gpt-5.6-sol',
        label: 'GPT-5.6 Sol',
        source: 'codex',
        supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      ),
    ];
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.devicePixelRatio = 1;

    Future<({double indicatorGap, double screenGap, double verticalGap})>
    geometryAt(double width) async {
      tester.view.physicalSize = Size(width, 800);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            bottomNavigationBar: SessionInputBar(
              controller: controller,
              enabled: true,
              submitting: false,
              statusText: '执行中',
              runtimeConfigControl: SessionRuntimeQuickSelector(
                modelLabel: 'GPT 5.6 Sol',
                selectedModel: 'gpt-5.6-sol',
                effectiveModel: 'gpt-5.6-sol',
                reasoningEffort: 'high',
                enabled: true,
                loadAvailableModels: () async => models,
                onSelected: (_) async {},
              ),
              actionLabel: '发送',
              onSubmit: () {},
            ),
          ),
        ),
      );

      final stripRect = tester.getRect(
        find.byKey(const ValueKey('session-input-status-strip')),
      );
      final indicatorRect = tester.getRect(
        find.byKey(const ValueKey('session-runtime-selector-indicator')),
      );
      final anchor = find.byTooltip('选择模型、速度和推理强度');
      await tester.tap(anchor);
      // MenuAnchor 入场约 500ms，测最终位置而非动画中间帧。
      await tester.pump();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));
      final anchorRect = tester.getRect(anchor);
      final menuRect = tester.getRect(
        find.byKey(const ValueKey('session-runtime-control-panel')),
      );
      expect(menuRect.left, closeTo(0, 0.01));
      expect(menuRect.width, closeTo(width, 0.01));

      await tester.tapAt(const Offset(12, 12));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600));

      return (
        indicatorGap: stripRect.right - indicatorRect.right,
        screenGap: width - menuRect.right,
        verticalGap: anchorRect.top - menuRect.bottom,
      );
    }

    final wide = await geometryAt(400);
    final compact = await geometryAt(360);

    expect(wide.indicatorGap, inInclusiveRange(3, 5));
    expect(compact.indicatorGap, inInclusiveRange(3, 5));
    expect(wide.screenGap, closeTo(0, 0.01));
    expect(compact.screenGap, closeTo(0, 0.01));
    expect(wide.verticalGap, inInclusiveRange(0, 12));
    expect(compact.verticalGap, inInclusiveRange(0, 12));
  });

  testWidgets('输入状态栏在不同屏幕宽度下始终保持单行', (tester) async {
    const models = [
      RuntimeModelOptionModel(
        id: 'gpt-5.6-sol',
        label: 'GPT-5.6 Sol',
        source: 'codex',
        supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      ),
    ];
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.devicePixelRatio = 1;

    Future<void> expectSingleLine(double width) async {
      tester.view.physicalSize = Size(width, 800);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            bottomNavigationBar: SessionInputBar(
              controller: controller,
              enabled: true,
              submitting: false,
              statusText: '执行中',
              elapsedText: '02:15',
              runtimeConfigControl: SessionRuntimeQuickSelector(
                modelLabel: 'GPT 5.6 Sol',
                selectedModel: 'gpt-5.6-sol',
                effectiveModel: 'gpt-5.6-sol',
                reasoningEffort: 'high',
                enabled: true,
                loadAvailableModels: () async => models,
                onSelected: (_) async {},
              ),
              actionLabel: '发送',
              onSubmit: () {},
            ),
          ),
        ),
      );

      final statusRect = tester.getRect(find.text('执行中'));
      final runtimeRect = tester.getRect(find.byTooltip('选择模型、速度和推理强度'));
      final stripRect = tester.getRect(
        find.byKey(const ValueKey('session-input-status-strip')),
      );
      expect(
        (statusRect.center.dy - runtimeRect.center.dy).abs(),
        lessThanOrEqualTo(1),
        reason: '$width px 下状态和模型入口必须处于同一行',
      );
      if (width <= 380) {
        expect(stripRect.height, lessThanOrEqualTo(48));
      }
      if (width >= 360) {
        final metricRender = tester.renderObject<RenderParagraph>(
          find.text('02:15'),
        );
        final metricWidget = tester.widget<Text>(find.text('02:15'));
        final naturalMetric = TextPainter(
          text: TextSpan(text: metricWidget.data, style: metricWidget.style),
          textDirection: TextDirection.ltr,
          maxLines: 1,
        )..layout();
        const modelLabel = 'GPT 5.6 Sol';
        expect(
          metricRender.didExceedMaxLines,
          isFalse,
          reason:
              '$width px 下计时应完整显示 '
              '(allocated=${metricRender.size.width}, '
              'natural=${naturalMetric.width}, runtime=${runtimeRect.width})',
        );
        expect(
          find.byKey(const ValueKey('session-runtime-anchor-reasoning-icon')),
          findsOneWidget,
        );
        final modelWidget = tester.widget<Text>(find.text(modelLabel));
        final modelContext = tester.element(find.text(modelLabel));
        expect(modelWidget.maxLines, 1);
        expect(modelWidget.overflow, TextOverflow.ellipsis);
        expect(
          modelWidget.style?.fontSize,
          Theme.of(modelContext).textTheme.bodySmall?.fontSize,
          reason: '$width px 下模型入口只能省略，不能缩小字号',
        );
        expect(
          find.descendant(
            of: find.byTooltip('选择模型、速度和推理强度'),
            matching: find.byType(FittedBox),
          ),
          findsNothing,
        );
      }
      expect(tester.takeException(), isNull);
    }

    for (final width in [320.0, 360.0, 375.0, 400.0]) {
      await expectSingleLine(width);
    }
  });

  testWidgets('输入状态栏在大字体窄屏下仍保持单行', (tester) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(360, 800);

    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.3)),
          child: child!,
        ),
        home: Scaffold(
          bottomNavigationBar: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            statusText: '执行中',
            elapsedText: '02:15',
            runtimeConfigControl: SessionRuntimeQuickSelector(
              modelLabel: 'GPT 5.6 Sol',
              selectedModel: 'gpt-5.6-sol',
              effectiveModel: 'gpt-5.6-sol',
              reasoningEffort: 'max',
              enabled: true,
              loadAvailableModels: () async => const [],
              onSelected: (_) async {},
            ),
            actionLabel: '发送',
            onSubmit: () {},
          ),
        ),
      ),
    );

    final statusRect = tester.getRect(find.text('执行中'));
    final runtimeRect = tester.getRect(find.byTooltip('选择模型、速度和推理强度'));
    expect(
      (statusRect.center.dy - runtimeRect.center.dy).abs(),
      lessThanOrEqualTo(1),
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('隐藏用量后模型入口会使用状态条剩余宽度', (tester) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(480, 800);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          bottomNavigationBar: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            statusText: '执行中',
            runtimeConfigControl: SessionRuntimeQuickSelector(
              modelLabel: 'GPT 5.6 Sol',
              selectedModel: 'gpt-5.6-sol',
              effectiveModel: 'gpt-5.6-sol',
              reasoningEffort: 'high',
              enabled: true,
              loadAvailableModels: () async => const [],
              onSelected: (_) async {},
            ),
            actionLabel: '发送',
            onSubmit: () {},
          ),
        ),
      ),
    );

    final modelRender = tester.renderObject<RenderParagraph>(
      find.text('GPT 5.6 Sol'),
    );
    final modelWidget = tester.widget<Text>(find.text('GPT 5.6 Sol'));
    final naturalModel = TextPainter(
      text: TextSpan(text: modelWidget.data, style: modelWidget.style),
      textDirection: TextDirection.ltr,
      maxLines: 1,
    )..layout();
    final modelRect = tester.getRect(find.text('GPT 5.6 Sol'));
    final runtimeRect = tester.getRect(find.byTooltip('选择模型、速度和推理强度'));
    expect(
      find.byKey(const ValueKey('session-runtime-anchor-reasoning-icon')),
      findsOneWidget,
    );
    expect(
      modelRender.didExceedMaxLines,
      isFalse,
      reason:
          '隐藏用量后剩余宽度应让给模型入口，避免提前省略模型名称 '
          '(model=${modelRect.width}, natural=${naturalModel.width}, '
          'runtime=${runtimeRect.width})',
    );
    expect(find.textContaining('2K'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('模型、上下文圆环与权限盾牌在右侧依次排列', (tester) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(480, 800);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          bottomNavigationBar: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            statusText: '执行中',
            runtimeConfigControl: SessionRuntimeQuickSelector(
              modelLabel: 'GPT 5.6 Sol',
              selectedModel: 'gpt-5.6-sol',
              effectiveModel: 'gpt-5.6-sol',
              reasoningEffort: 'high',
              contextUsedTokens: 42000,
              contextWindowTokens: 100000,
              enabled: true,
              loadAvailableModels: () async => const [],
              onSelected: (_) async {},
            ),
            permissionControl: SessionPermissionQuickSelector(
              permissionMode: 'auto',
              enabled: true,
              supported: true,
              appliesNextTurn: false,
              onSelected: (_) async {},
            ),
            actionLabel: '发送',
            onSubmit: () {},
          ),
        ),
      ),
    );

    final modelRect = tester.getRect(find.byTooltip('选择模型、速度和推理强度'));
    final contextRect = tester.getRect(
      find.byKey(const ValueKey('context-window-usage-button')),
    );
    final shieldRect = tester.getRect(
      find.byKey(const ValueKey('session-permission-selector')),
    );

    expect(modelRect.right, lessThanOrEqualTo(contextRect.left));
    expect(contextRect.right, lessThanOrEqualTo(shieldRect.left));
    expect(find.textContaining('246K'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('SessionInputBar 展示并移除工作区引用文件', (tester) async {
    var removedIndex = -1;
    final controller = TextEditingController(text: '检查这个文件');
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            actionLabel: '发送',
            onSubmit: () {},
            onOpenAddMenu: () {},
            pendingWorkspaceFileRefs: const [
              WorkspaceFileReferenceModel(
                name: 'app.dart',
                path: 'apps/mobile/lib/app.dart',
                size: 120,
                modifiedAt: '2026-05-28T00:00:00Z',
              ),
            ],
            onRemoveWorkspaceFileRef: (index) {
              removedIndex = index;
            },
          ),
        ),
      ),
    );

    expect(find.textContaining('apps/mobile/lib/app.dart'), findsOneWidget);
    await tester.tap(find.byTooltip('移除引用'));
    await tester.pump();

    expect(removedIndex, 0);
  });

  testWidgets('SessionInputBar 使用低对比度占位文案和紧凑键盘入口', (tester) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            actionLabel: '发送',
            onSubmit: () {},
            onOpenAddMenu: () {},
          ),
        ),
      ),
    );

    final textField = tester.widget<TextField>(find.byType(TextField));
    expect(textField.decoration?.hintText, '描述你的需求…');
    expect(textField.decoration?.hintMaxLines, 1);
    expect(
      textField.decoration?.hintStyle?.color,
      AppThemeTokens.professionalLight.textMuted.withValues(alpha: 0.68),
    );
    expect(textField.maxLines, greaterThan(1));
    final contentPadding = textField.decoration?.contentPadding as EdgeInsets;
    expect(contentPadding.left, 0);
    expect(contentPadding.right, lessThanOrEqualTo(4));
    expect(contentPadding.top, 12);
    expect(contentPadding.bottom, 12);
    expect(find.byTooltip('收起键盘'), findsNothing);
    final unfocusedTextFieldRect = tester.getRect(find.byType(TextField));
    final sendButtonRect = tester.getRect(find.byType(FilledButton));
    expect(
      sendButtonRect.left - unfocusedTextFieldRect.right,
      lessThanOrEqualTo(4),
    );

    await tester.tap(find.byType(TextField));
    await tester.pump();

    expect(find.byTooltip('收起键盘'), findsOneWidget);
    final keyboardButtonRect = tester.getRect(
      find.widgetWithIcon(IconButton, Icons.keyboard_hide_rounded),
    );
    expect(keyboardButtonRect.width, lessThanOrEqualTo(36));

    await tester.tap(find.byTooltip('收起键盘'));
    await tester.pump();

    expect(find.byTooltip('收起键盘'), findsNothing);
  });

  testWidgets('SessionInputBar 使用加号入口和圆形发送按钮', (tester) async {
    var openedAddMenu = false;
    var submitted = false;
    final controller = TextEditingController(text: '继续处理');
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            actionLabel: '发送',
            onSubmit: () {
              submitted = true;
            },
            onOpenAddMenu: () {
              openedAddMenu = true;
            },
          ),
        ),
      ),
    );

    expect(find.byTooltip('添加'), findsOneWidget);
    expect(find.byIcon(Icons.add_rounded), findsOneWidget);
    expect(find.byTooltip('发送'), findsOneWidget);
    expect(find.byIcon(Icons.arrow_upward_rounded), findsOneWidget);
    expect(find.byKey(const ValueKey('session-input-surface')), findsOneWidget);
    expect(
      find.descendant(
        of: find.byType(FilledButton),
        matching: find.byType(AnimatedSwitcher),
      ),
      findsOneWidget,
    );
    final filledButton = tester.widget<FilledButton>(find.byType(FilledButton));
    expect(filledButton.style?.shape?.resolve({}), isA<CircleBorder>());

    await tester.tap(find.byTooltip('添加'));
    await tester.pump();
    expect(openedAddMenu, isTrue);

    await tester.tap(find.byTooltip('发送'));
    await tester.pump();
    expect(submitted, isTrue);
  });

  testWidgets('运行中空输入显示停止并在输入后切换为发送', (tester) async {
    var interrupted = false;
    var submitted = false;
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            canInterrupt: true,
            interrupting: false,
            actionLabel: '插话',
            onSubmit: () => submitted = true,
            onInterrupt: () => interrupted = true,
          ),
        ),
      ),
    );

    expect(find.byTooltip('中断当前轮'), findsOneWidget);
    expect(find.byIcon(Icons.stop_rounded), findsOneWidget);
    await tester.tap(find.byTooltip('中断当前轮'));
    await tester.pump();
    expect(interrupted, isTrue);
    expect(submitted, isFalse);

    await tester.enterText(find.byType(TextField), '补充要求');
    await tester.pump();
    expect(find.byTooltip('插话'), findsOneWidget);
    expect(find.byIcon(Icons.arrow_upward_rounded), findsOneWidget);
    await tester.tap(find.byTooltip('插话'));
    await tester.pump();
    expect(submitted, isTrue);
  });

  testWidgets('空闲空输入禁用且中断处理中不可重复点击', (tester) async {
    var actionCount = 0;
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    Future<void> pumpBar({
      required bool canInterrupt,
      required bool interrupting,
    }) {
      return tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SessionInputBar(
              controller: controller,
              enabled: true,
              submitting: false,
              canInterrupt: canInterrupt,
              interrupting: interrupting,
              actionLabel: '发送',
              onSubmit: () => actionCount += 1,
              onInterrupt: () => actionCount += 1,
            ),
          ),
        ),
      );
    }

    await pumpBar(canInterrupt: false, interrupting: false);
    final idleButton = tester.widget<FilledButton>(find.byType(FilledButton));
    expect(idleButton.onPressed, isNull);

    await pumpBar(canInterrupt: false, interrupting: true);
    expect(find.byIcon(Icons.more_horiz), findsOneWidget);
    final busyButton = tester.widget<FilledButton>(find.byType(FilledButton));
    expect(busyButton.onPressed, isNull);
    await tester.tap(find.byType(FilledButton));
    expect(actionCount, 0);
  });

  testWidgets('SessionInputBar 常用指令只填入输入框', (tester) async {
    SharedPreferences.setMockInitialValues({
      'session_quick_prompts_v1': ['检查日志'],
    });
    var submitted = false;
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            actionLabel: '发送',
            onSubmit: () {
              submitted = true;
            },
            onOpenAddMenu: () {},
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('继续'), findsOneWidget);
    expect(find.byTooltip('管理常用指令'), findsOneWidget);
    expect(find.byIcon(Icons.bolt_rounded), findsNothing);
    expect(find.byIcon(Icons.tune_rounded), findsOneWidget);
    expect(find.byIcon(Icons.more_horiz_rounded), findsNothing);

    final promptStrip = find.byKey(
      const ValueKey('session-quick-prompt-strip'),
    );
    final statusStrip = find.byKey(
      const ValueKey('session-input-status-strip'),
    );
    expect(promptStrip, findsOneWidget);
    expect(
      tester.getTopLeft(promptStrip).dy,
      lessThan(tester.getTopLeft(statusStrip).dy),
    );

    final promptStripContainer = tester.widget<Container>(promptStrip);
    final promptStripDecoration =
        promptStripContainer.decoration! as BoxDecoration;
    expect(promptStripDecoration.color, Colors.transparent);
    expect(promptStripDecoration.borderRadius, BorderRadius.circular(12));
    expect(promptStripDecoration.boxShadow, isNull);

    final manageButton = tester.widget<IconButton>(
      find.widgetWithIcon(IconButton, Icons.tune_rounded),
    );
    expect(manageButton.style?.side?.resolve({}), isNull);
    final promptRect = tester.getRect(find.text('继续'));
    final manageIconRect = tester.getRect(find.byIcon(Icons.tune_rounded));
    expect(
      (promptRect.center.dy - manageIconRect.center.dy).abs(),
      lessThanOrEqualTo(1),
    );

    final promptList = find.descendant(
      of: promptStrip,
      matching: find.byType(ListView),
    );
    await tester.drag(promptList, const Offset(-400, 0));
    await tester.pump();
    expect(find.text('检查日志'), findsOneWidget);

    await tester.tap(find.text('检查日志'));
    await tester.pump();

    expect(controller.text, '检查日志');
    expect(submitted, isFalse);

    controller.clear();
    await tester.pump();
    await tester.tap(find.byTooltip('管理常用指令'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('常用指令'), findsOneWidget);
  });

  testWidgets('快捷话术随输入内容自动隐藏并在清空后恢复', (tester) async {
    var submitted = false;
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            actionLabel: '发送',
            onSubmit: () {
              submitted = true;
            },
            onOpenAddMenu: () {},
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));

    const promptStripKey = ValueKey('session-quick-prompt-strip');
    expect(find.byKey(promptStripKey), findsOneWidget);
    expect(find.byType(AnimatedSize), findsNothing);

    await tester.enterText(find.byType(TextField), '正在输入');
    await tester.pump();
    expect(find.byKey(promptStripKey), findsNothing);

    await tester.enterText(find.byType(TextField), '   ');
    await tester.pump();
    expect(find.byKey(promptStripKey), findsOneWidget);

    await tester.tap(find.text('继续'));
    await tester.pump();
    expect(controller.text, '继续');
    expect(find.byKey(promptStripKey), findsNothing);
    expect(submitted, isFalse);
  });

  testWidgets('快捷话术按内容收缩且长文案不超过上限', (tester) async {
    const shortPrompt = '短话术';
    const longPrompt = '这是一条用于验证快捷话术最大宽度限制的较长文案内容并且不会撑开整个输入区域';
    SharedPreferences.setMockInitialValues({
      'session_quick_prompts_v1': [shortPrompt, longPrompt],
      'hidden_default_session_quick_prompts_v1': [
        '继续',
        '开干',
        '给我整理思路',
        '给我设计一下',
      ],
    });
    tester.view.physicalSize = const Size(600, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            actionLabel: '发送',
            onSubmit: () {},
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));

    final shortRect = tester.getRect(
      find.byKey(const ValueKey('session-quick-prompt-chip-$shortPrompt')),
    );
    final longRect = tester.getRect(
      find.byKey(const ValueKey('session-quick-prompt-chip-$longPrompt')),
    );

    expect(shortRect.width, lessThan(longRect.width));
    expect(shortRect.width, lessThan(100));
    expect(longRect.width, lessThanOrEqualTo(180));
    expect(tester.takeException(), isNull);
  });

  testWidgets('SessionInputBar 支持本地隐藏系统预设指令', (tester) async {
    SharedPreferences.setMockInitialValues({
      'session_quick_prompts_v1': ['检查日志'],
    });
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            actionLabel: '发送',
            onSubmit: () {},
            onOpenAddMenu: () {},
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));

    Future<void> expectCustomPromptVisible() async {
      final customPrompt = find.text('检查日志');
      if (customPrompt.evaluate().isEmpty) {
        final promptList = find.descendant(
          of: find.byKey(const ValueKey('session-quick-prompt-strip')),
          matching: find.byType(ListView),
        );
        await tester.drag(promptList, const Offset(-400, 0));
        await tester.pump();
      }
      expect(customPrompt, findsOneWidget);
    }

    expect(find.text('继续'), findsOneWidget);
    await expectCustomPromptVisible();

    await tester.tap(find.byTooltip('管理常用指令'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    await tester.tap(find.byIcon(Icons.close_rounded).at(1));
    await tester.pump();
    await tester.tap(find.text('完成'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    final preferences = await SharedPreferences.getInstance();
    expect(
      preferences.getStringList('hidden_default_session_quick_prompts_v1'),
      ['继续'],
    );
    expect(find.text('继续'), findsNothing);
    await expectCustomPromptVisible();
  });
  testWidgets('窄屏状态栏同时容纳权限和模型控件', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    const models = [
      RuntimeModelOptionModel(
        id: 'gpt-5.6-sol',
        label: 'GPT-5.6 Sol',
        source: 'codex',
        supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      ),
    ];

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            statusText: '空闲中',
            runtimeConfigControl: SessionRuntimeQuickSelector(
              modelLabel: 'GPT 5.6 Sol',
              selectedModel: 'gpt-5.6-sol',
              effectiveModel: 'gpt-5.6-sol',
              reasoningEffort: 'max',
              enabled: true,
              loadAvailableModels: () async => models,
              onSelected: (_) async {},
            ),
            permissionControl: SessionPermissionQuickSelector(
              permissionMode: 'ask',
              enabled: true,
              supported: true,
              appliesNextTurn: false,
              onSelected: (_) async {},
            ),
            actionLabel: '发送',
            onSubmit: () {},
          ),
        ),
      ),
    );

    final model = find.byTooltip('选择模型、速度和推理强度');
    final permission = find.byKey(
      const ValueKey('session-permission-selector'),
    );
    final strip = find.byKey(const ValueKey('session-input-status-strip'));
    final indicator = find.byKey(
      const ValueKey('session-runtime-selector-indicator'),
    );
    final shield = find.descendant(
      of: permission,
      matching: find.byIcon(Icons.shield_outlined),
    );
    expect(find.byIcon(Icons.shield_outlined), findsOneWidget);
    expect(model, findsOneWidget);
    expect(permission, findsOneWidget);
    expect(tester.getSize(permission), const Size.square(44));
    expect(
      tester.getSize(strip).height,
      lessThanOrEqualTo(52),
      reason: '权限热区 44dp，底部外边距 8dp',
    );
    expect(
      tester.getRect(model).right,
      lessThanOrEqualTo(tester.getRect(permission).left),
    );
    expect(
      (tester.getRect(model).center.dy - tester.getRect(permission).center.dy)
          .abs(),
      lessThanOrEqualTo(1),
    );
    expect(
      tester.getRect(shield).left - tester.getRect(indicator).right,
      inInclusiveRange(12, 17),
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('开启 Fast 或 Ultra 后输入栏整个外框显示对应动效层', (tester) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    Future<void> pumpMode({
      required bool fastModeActive,
      required bool ultraModeActive,
    }) {
      return tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Align(
              alignment: Alignment.bottomCenter,
              child: SessionInputBar(
                controller: controller,
                enabled: true,
                submitting: false,
                statusText: '空闲中',
                fastModeActive: fastModeActive,
                ultraModeActive: ultraModeActive,
                actionLabel: '发送',
                onSubmit: () {},
              ),
            ),
          ),
        ),
      );
    }

    await pumpMode(fastModeActive: false, ultraModeActive: false);
    expect(find.byType(SessionInputModeAura), findsNothing);

    await pumpMode(fastModeActive: true, ultraModeActive: false);
    await tester.pump(const Duration(milliseconds: 250));
    var aura = tester.widget<SessionInputModeAura>(
      find.byType(SessionInputModeAura),
    );
    expect(aura.fastEnabled, isTrue);
    expect(aura.ultraEnabled, isFalse);
    expect(
      tester.getRect(find.byKey(const ValueKey('session-input-mode-aura'))),
      tester.getRect(find.byKey(const ValueKey('session-input-surface'))),
    );

    await pumpMode(fastModeActive: false, ultraModeActive: true);
    await tester.pump(const Duration(milliseconds: 250));
    aura = tester.widget<SessionInputModeAura>(
      find.byType(SessionInputModeAura),
    );
    expect(aura.fastEnabled, isFalse);
    expect(aura.ultraEnabled, isTrue);

    await pumpMode(fastModeActive: true, ultraModeActive: true);
    await tester.pump(const Duration(milliseconds: 250));
    aura = tester.widget<SessionInputModeAura>(
      find.byType(SessionInputModeAura),
    );
    expect(aura.fastEnabled, isTrue);
    expect(aura.ultraEnabled, isTrue);
  });

  testWidgets('SessionInputBar 兼容 Android 手势导航与 iOS Home Indicator 底部横条且渐隐直铺到底', (
    tester,
  ) async {
    final controller = TextEditingController();
    addTearDown(controller.dispose);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewPadding);
    addTearDown(tester.view.resetViewInsets);
    addTearDown(tester.view.resetSystemGestureInsets);

    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(393, 852);

    Widget buildHarness() {
      return MaterialApp(
        home: Scaffold(
          bottomNavigationBar: SessionInputBar(
            controller: controller,
            enabled: true,
            submitting: false,
            statusText: '空闲中',
            actionLabel: '发送',
            onSubmit: () {},
          ),
        ),
      );
    }

    // 1. iOS Home Indicator（bottom padding = 34dp）：渐隐背景直贴屏幕底边 852，输入框胶囊底部留出 34 + 8 = 42dp 安全距离
    tester.view.padding = const FakeViewPadding(bottom: 34);
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    await tester.pumpWidget(buildHarness());

    var fadeRect = tester.getRect(
      find.byKey(const ValueKey('session-input-bottom-fade')),
    );
    var surfaceRect = tester.getRect(
      find.byKey(const ValueKey('session-input-surface')),
    );
    expect(fadeRect.bottom, closeTo(852, 0.01));
    expect(852 - surfaceRect.bottom, closeTo(34 + 8, 0.5));

    // 2. Android 隐藏 navigationBars 但保留 systemGestureInsets（bottom = 24dp）：自动保底 20dp 手势横条防误触安全区
    tester.view.padding = FakeViewPadding.zero;
    tester.view.viewPadding = FakeViewPadding.zero;
    tester.view.systemGestureInsets = const FakeViewPadding(bottom: 24);
    await tester.pumpWidget(buildHarness());

    fadeRect = tester.getRect(
      find.byKey(const ValueKey('session-input-bottom-fade')),
    );
    surfaceRect = tester.getRect(
      find.byKey(const ValueKey('session-input-surface')),
    );
    expect(fadeRect.bottom, closeTo(852, 0.01));
    expect(852 - surfaceRect.bottom, closeTo(20 + 8, 0.5));

    // 3. 软键盘弹起时（viewInsets.bottom > 0）：不再重复叠加系统底部横条留白，紧凑贴合软键盘
    tester.view.viewInsets = const FakeViewPadding(bottom: 300);
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    await tester.pumpWidget(buildHarness());

    fadeRect = tester.getRect(
      find.byKey(const ValueKey('session-input-bottom-fade')),
    );
    surfaceRect = tester.getRect(
      find.byKey(const ValueKey('session-input-surface')),
    );
    expect(fadeRect.bottom - surfaceRect.bottom, closeTo(8, 0.5));
  });
}
