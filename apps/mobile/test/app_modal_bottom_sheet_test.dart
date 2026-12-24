import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/theme/app_modal_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/app_action_sheet_kit.dart';
import 'package:remote_vibecoding_mobile/widgets/app_dialog.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_detail_sheets.dart';
import 'package:remote_vibecoding_mobile/widgets/floating_process_sheet_frame.dart';
import 'package:remote_vibecoding_mobile/widgets/target_schedules_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_detail_sheets.dart';

void main() {
  testWidgets('弹窗拖拽条上方 10dp、下方保留 14dp 内容安全距离，宽 36dp', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: const AppBottomSheetChrome(
          child: SizedBox(
            key: ValueKey('sheet-content'),
            height: 80,
            width: double.infinity,
          ),
        ),
      ),
    );

    final handle = tester.getRect(
      find.byKey(const ValueKey('app-bottom-sheet-handle')),
    );
    final content = tester.getRect(find.byKey(const ValueKey('sheet-content')));
    expect(handle.top, 10);
    expect(handle.width, 36);
    expect(handle.height, 4);
    expect(content.top - handle.bottom, 14);
  });

  testWidgets('统一弹窗入口关闭 Material 默认拖拽条', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showAppModalBottomSheet<void>(
                context: context,
                builder: (_) => const SizedBox(height: 80),
              ),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    final sheet = tester.getRect(
      find.byKey(const ValueKey('app-modal-sheet-surface')),
    );
    final handleFinder = find.byKey(const ValueKey('app-bottom-sheet-handle'));
    final handle = tester.getRect(handleFinder);
    expect(handleFinder, findsOneWidget);
    expect(handle.top - sheet.top, 10);
    expect(handle.height, 4);
  });

  for (final width in [390.0, 900.0]) {
    testWidgets('默认真悬浮底部弹窗在${width.toInt()}宽度保留 12dp 外距且宽屏限宽 440dp', (
      tester,
    ) async {
      tester.view.physicalSize = Size(width, 1000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showAppModalBottomSheet<void>(
                  context: context,
                  builder: (_) => const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 12),
                    child: SizedBox(
                      key: ValueKey('default-sheet-content'),
                      height: 80,
                      width: 40,
                    ),
                  ),
                ),
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('打开'));
      await tester.pumpAndSettle();
      final surface = tester.getRect(
        find.byKey(const ValueKey('app-modal-sheet-surface')),
      );
      final content = tester.getRect(
        find.byKey(const ValueKey('default-sheet-content')),
      );
      final expectedWidth = width <= 464.0 ? width - 24.0 : 440.0;
      expect(surface.width, expectedWidth);
      expect(surface.left, (width - expectedWidth) / 2);
      expect(content.left, surface.left + 12);
      expect(content.right, surface.right - 12);
      expect(tester.takeException(), isNull);
    });
  }

  for (final fullWidth in [false, true]) {
    for (final keyboard in [false, true]) {
      testWidgets(
        '${fullWidth ? '全宽' : '悬浮'}弹层消耗一次${keyboard ? '键盘' : '底部安全区'}并保留边距',
        (tester) async {
          tester.view.physicalSize = const Size(390, 800);
          tester.view.devicePixelRatio = 1;
          tester.view.padding = const FakeViewPadding(top: 24, bottom: 16);
          tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 16);
          tester.view.viewInsets = FakeViewPadding(bottom: keyboard ? 300 : 0);
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          addTearDown(tester.view.resetPadding);
          addTearDown(tester.view.resetViewPadding);
          addTearDown(tester.view.resetViewInsets);
          late MediaQueryData contentMedia;
          await tester.pumpWidget(
            MaterialApp(
              theme: AppThemeFactory.warmPaper(),
              home: Scaffold(
                body: Builder(
                  builder: (context) => TextButton(
                    onPressed: () => showAppModalBottomSheet<void>(
                      context: context,
                      isScrollControlled: true,
                      fullWidth: fullWidth,
                      builder: (context) {
                        contentMedia = MediaQuery.of(context);
                        return SafeArea(
                          child: Padding(
                            padding: EdgeInsets.only(
                              bottom: contentMedia.viewInsets.bottom,
                            ),
                            child: const SizedBox(
                              height: 80,
                              width: double.infinity,
                            ),
                          ),
                        );
                      },
                    ),
                    child: const Text('打开'),
                  ),
                ),
              ),
            ),
          );
          await tester.tap(find.text('打开'));
          await tester.pumpAndSettle();
          final rect = tester.getRect(
            find.byKey(const ValueKey('app-modal-sheet-surface')),
          );
          expect(rect.left, fullWidth ? 0 : 12);
          expect(rect.right, fullWidth ? 390 : 378);
          expect(rect.bottom, keyboard ? 488 : 772);
          expect(rect.height, 108);
          expect(contentMedia.padding.bottom, 0);
          expect(contentMedia.viewPadding.bottom, 0);
          expect(contentMedia.viewInsets.bottom, 0);
          expect(tester.takeException(), isNull);
        },
      );
    }
  }

  testWidgets('AppModalStyle 暗色外壳与分组卡分层无撞色且无框', (tester) async {
    final lightTokens = AppThemeTokens.professionalLight;
    final lightDeco = AppModalStyle.sheetDecoration(
      lightTokens,
      isDark: false,
      hasWallpaper: false,
    );
    expect(lightDeco.color, lightTokens.surface);
    expect(lightDeco.border, isNull);

    final darkDeco = AppModalStyle.sheetDecoration(
      AppThemeTokens.warmCharcoal,
      isDark: true,
      hasWallpaper: false,
    );
    expect(darkDeco.color, AppThemeTokens.warmCharcoal.surface);
    expect(darkDeco.color, isNot(AppThemeTokens.warmCharcoal.surfaceSoft));
    expect(darkDeco.border, isNotNull);
  });

  testWidgets('formatTargetScheduleMenuParts 格式化胶囊与去冗余年份相对时间', (tester) async {
    late BuildContext captured;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Builder(
          builder: (context) {
            captured = context;
            return const SizedBox.shrink();
          },
        ),
      ),
    );

    final now = DateTime(2026, 12, 10, 14, 0);
    final today = formatTargetScheduleMenuParts(
      captured,
      activeCount: 1,
      runningCount: 0,
      nextRunAt: DateTime(2026, 12, 10, 18, 30).toIso8601String(),
      now: now,
    );
    expect(today.statusLabel, '1 项启用');
    expect(today.isRunning, isFalse);
    expect(today.nextRunLabel, '下次 今天 18:30');

    final tomorrow = formatTargetScheduleMenuParts(
      captured,
      activeCount: 2,
      runningCount: 1,
      nextRunAt: DateTime(2026, 12, 11, 9, 0).toIso8601String(),
      now: now,
    );
    expect(tomorrow.statusLabel, '运行中 · 1');
    expect(tomorrow.isRunning, isTrue);
    expect(tomorrow.nextRunLabel, '下次 明天 09:00');

    final sameYear = formatTargetScheduleMenuParts(
      captured,
      activeCount: 1,
      runningCount: 0,
      nextRunAt: DateTime(2026, 12, 25, 8, 5).toIso8601String(),
      now: now,
    );
    expect(sameYear.nextRunLabel, '下次 12-25 08:05');

    final crossYear = formatTargetScheduleMenuParts(
      captured,
      activeCount: 1,
      runningCount: 0,
      nextRunAt: DateTime(2027, 1, 2, 10, 0).toIso8601String(),
      now: now,
    );
    expect(crossYear.nextRunLabel, '下次 2027-01-02 10:00');
  });

  testWidgets('AppActionSheetQuickGrid 大字号 (>1.2x) 自动折为单列', (tester) async {
    Future<void> pumpGrid(double scale) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(scale)),
            child: child!,
          ),
          home: Scaffold(
            body: Center(
              child: SizedBox(
                width: 340,
                child: AppActionSheetQuickGrid(
                  items: [
                    AppActionSheetQuickItem(
                      tileKey: const ValueKey('tile-a'),
                      icon: Icons.add_comment_outlined,
                      label: '新话题',
                      onTap: () {},
                    ),
                    AppActionSheetQuickItem(
                      tileKey: const ValueKey('tile-b'),
                      icon: Icons.folder_open_outlined,
                      label: '文件/交付物',
                      onTap: () {},
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
    }

    await pumpGrid(1.0);
    final rectA1 = tester.getRect(find.byKey(const ValueKey('tile-a')));
    final rectB1 = tester.getRect(find.byKey(const ValueKey('tile-b')));
    expect(rectA1.top, rectB1.top);
    expect(rectB1.left, greaterThan(rectA1.right));

    await pumpGrid(1.5);
    final rectA2 = tester.getRect(find.byKey(const ValueKey('tile-a')));
    final rectB2 = tester.getRect(find.byKey(const ValueKey('tile-b')));
    expect(rectB2.top, greaterThanOrEqualTo(rectA2.bottom));
    expect(rectA2.left, rectB2.left);
  });

  testWidgets('showAppConfirmDialog 危险态自动锁定提交并支持失败内联重试', (tester) async {
    final completer = Completer<void>();
    var failFirst = true;
    bool? dialogResult;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                dialogResult = await showDeleteBotGroupConfirmDialog(
                  context,
                  groupName: '设计研发群',
                  onConfirm: () async {
                    if (failFirst) {
                      failFirst = false;
                      await completer.future;
                      throw Exception('网络波动，请重试');
                    }
                  },
                );
              },
              child: const Text('删群'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('删群'));
    await tester.pumpAndSettle();

    expect(find.text('删除协作群'), findsOneWidget);
    final confirmBtn = find.byKey(const ValueKey('app-confirm-dialog-confirm'));
    final cancelBtn = find.byKey(const ValueKey('app-confirm-dialog-cancel'));
    expect(confirmBtn, findsOneWidget);
    expect(cancelBtn, findsOneWidget);

    // 确认危险按钮通过 AppDialog 主题注入高对比度 stopActionBg (#E05248)
    final bg = FilledButtonTheme.of(
      tester.element(confirmBtn),
    ).style?.backgroundColor?.resolve({});
    expect(bg, AppThemeTokens.warmCharcoal.motion.stopActionBg);

    await tester.tap(confirmBtn);
    await tester.pump();
    // 异步提交中：显示进度文本且禁用取消与返回键
    expect(find.text('删除中…'), findsOneWidget);
    final cancelButtonWidget = tester.widget<TextButton>(cancelBtn);
    expect(cancelButtonWidget.onPressed, isNull);

    // 模拟失败后弹窗保留并展示行内错态
    completer.complete();
    await tester.pumpAndSettle();
    expect(find.text('网络波动，请重试'), findsOneWidget);
    expect(find.byType(Dialog), findsOneWidget);

    // 再次点击可重试成功关闭
    await tester.tap(confirmBtn);
    await tester.pumpAndSettle();
    expect(dialogResult, isTrue);
    expect(find.byType(Dialog), findsNothing);
  });

  testWidgets('AppDialog 大字号 (>1.2x) 双按钮纵向堆叠且主操作居上', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.5)),
          child: child!,
        ),
        home: Scaffold(
          body: AppDialog(
            title: const Text('确认删除'),
            destructive: true,
            icon: Icons.delete_outline_rounded,
            content: const Text('将删除该内容'),
            actions: [
              TextButton(onPressed: () {}, child: const Text('取消')),
              FilledButton(onPressed: () {}, child: const Text('删除')),
            ],
          ),
        ),
      ),
    );

    final cancelRect = tester.getRect(find.text('取消'));
    final confirmRect = tester.getRect(find.text('删除'));
    expect(confirmRect.bottom, lessThan(cancelRect.top));
  });

  testWidgets('BotGroup 与 TaskBot 更多菜单及 FloatingProcessSheetFrame 渲染无异常', (
    tester,
  ) async {
    final group = BotGroupModel(
      id: 'g-1',
      name: '设计体验群',
      members: const [],
      scheduleSummary: BotGroupScheduleSummaryModel(
        activeCount: 1,
        runningCount: 0,
        nextRunAt: DateTime(2026, 12, 11, 9, 0).toIso8601String(),
      ),
    );
    final bot = TaskBotModel(
      id: 'b-1',
      name: '前端工程师',
      model: 'gemini-4',
      workspacePath: '/repo/app',
    );
    var resetCalled = false;
    var clearCalled = false;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        home: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                TextButton(
                  onPressed: () => showBotGroupActionsSheet(
                    context,
                    group: group,
                    onOpenFiles: () {},
                    onOpenSchedules: () {},
                    onResetContext: () => resetCalled = true,
                    onEditGroup: () {},
                    onDeleteGroup: () {},
                  ),
                  child: const Text('群菜单'),
                ),
                TextButton(
                  onPressed: () => showTaskBotActionsSheet(
                    context,
                    bot: bot,
                    heartbeatEnabled: true,
                    heartbeatEveryMinutes: 15,
                    canClearChat: true,
                    onOpenBrain: () {},
                    onOpenHeartbeat: () {},
                    onOpenSchedules: () {},
                    onOpenFiles: () {},
                    onOpenAvatarPicker: () {},
                    onClearChat: () => clearCalled = true,
                  ),
                  child: const Text('助手菜单'),
                ),
                TextButton(
                  onPressed: () => showFloatingProcessSheet<void>(
                    context,
                    builder: (_) => FloatingProcessSheetFrame(
                      builder: (_, controller) => ListView(
                        controller: controller,
                        shrinkWrap: true,
                        children: const [ListTile(title: Text('过程记录'))],
                      ),
                    ),
                  ),
                  child: const Text('过程抽屉'),
                ),
              ],
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('群菜单'));
    await tester.pumpAndSettle();
    expect(find.text('1 项启用'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('botgroup-reset-context-button')));
    await tester.pumpAndSettle();
    expect(resetCalled, isTrue);

    await tester.tap(find.text('助手菜单'));
    await tester.pumpAndSettle();
    expect(find.text('智能体'), findsOneWidget);
    expect(find.text('已开启'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('taskbot-action-clear')));
    await tester.pumpAndSettle();
    expect(clearCalled, isTrue);

    await tester.tap(find.text('过程抽屉'));
    await tester.pumpAndSettle();
    expect(find.text('过程记录'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
