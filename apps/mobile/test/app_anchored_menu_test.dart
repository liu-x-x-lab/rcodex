import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/shared/composer/unified_chat_composer_view.dart';
import 'package:remote_vibecoding_mobile/theme/app_modal_style.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/app_anchored_menu.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_add_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_permission_selector.dart';

void main() {
  test('四个方向按翻转后的贴边角缩放，窄屏避开键盘与安全边距', () {
    const media = MediaQueryData(
      size: Size(320, 640),
      viewInsets: EdgeInsets.only(bottom: 180),
    );
    for (final right in [false, true]) {
      for (final above in [false, true]) {
        final anchor = Rect.fromLTWH(right ? 276 : 0, above ? 400 : 12, 44, 44);
        final p = PopoverPlacement.resolve(
          media,
          anchor,
          minWidth: 228,
          preferAbove: !above,
        );
        expect(p.origin, Alignment(right ? 1 : -1, above ? 1 : -1));
        expect(p.left, right ? 80 : 12);
        expect(p.edge, above ? 392 : 64);
        expect(p.height, 360);
      }
    }
    final p = PopoverPlacement.resolve(
      media,
      const Rect.fromLTWH(4, 206, 44, 44),
      minWidth: 400,
      maxWidth: 380,
      preferAbove: true,
    );
    expect(p.width, 296);
    expect(p.height, 186);
    expect(p.downward, isFalse);
  });
  test('动效分档与亮暗壁纸材质', () {
    final scale = PopoverMotion.resolve(disabled: false, vivid: true);
    expect(scale.enter.inMilliseconds, 160);
    expect(scale.exit.inMilliseconds, 120);
    final fade = PopoverMotion.resolve(disabled: false, vivid: false);
    expect(fade, PopoverMotion.fade);
    expect(fade.enter.inMilliseconds, 150);
    for (final vivid in [false, true]) {
      final off = PopoverMotion.resolve(disabled: true, vivid: vivid);
      expect(off.enter, Duration.zero);
      expect(off.exit, Duration.zero);
    }
    for (final t in [
      AppThemeTokens.professionalLight,
      AppThemeTokens.warmCharcoal,
      AppThemeTokens.developerDark,
    ]) {
      for (final paper in [false, true]) {
        final d = AppModalStyle.popoverDecoration(t, wallpaper: paper);
        expect(d.border == null, !paper && !AppModalStyle.isDark(t));
        expect(d.boxShadow, hasLength(2));
        if (AppModalStyle.isDark(t)) expect(d.color, isNot(t.surface));
      }
    }
  });
  testWidgets('320dp 大字下输入框加号上弹，取消保留键盘和草稿，附件只提交一次', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 720);
    tester.view.viewInsets = const FakeViewPadding(bottom: 240);
    addTearDown(tester.view.reset);
    final node = FocusNode();
    final draft = TextEditingController(text: '草稿');
    final hasText = ValueNotifier(true);
    addTearDown(node.dispose);
    addTearDown(draft.dispose);
    addTearDown(hasText.dispose);
    const plus = ValueKey('plus');
    final results = <SessionAddAction?>[];
    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.5)),
          child: child!,
        ),
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: UnifiedChatComposerShell(
              controller: draft,
              focusNode: node,
              hasTextListenable: hasText,
              hintText: '输入',
              enabled: true,
              submitting: false,
              onSubmit: () {},
              attachButtonKey: plus,
              onPickAttachmentsWithContext: (anchor) async {
                results.add(
                  await showAttachmentMenu(
                    anchor,
                    remaining: 2,
                    showWorkspaceReference: true,
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
    await tester.showKeyboard(find.byType(TextField));
    draft.selection = const TextSelection.collapsed(offset: 1);
    await tester.pumpAndSettle();
    Future<void> open() async {
      await tester.tap(find.byKey(plus));
      await tester.pumpAndSettle();
      final menu = tester.getRect(
        find.byKey(const ValueKey('attachment-menu')),
      );
      final trigger = tester.getRect(find.byKey(plus));
      expect(menu.bottom, closeTo(trigger.top - 8, .1));
      expect(menu.left, closeTo(trigger.left.clamp(12, 104), .1));
      expect(menu.width, 204);
      expect(find.text('还可添加 2 个'), findsOneWidget);
      expect(find.text('文件引用'), findsOneWidget);
      expect(node.hasFocus, isTrue);
      expect(tester.testTextInput.isVisible, isTrue);
    }

    await open();
    await tester.tapAt(const Offset(300, 40));
    await tester.pumpAndSettle();
    expect(node.hasFocus, isTrue);
    expect(tester.testTextInput.isVisible, isTrue);
    expect(draft.selection.baseOffset, 1);
    expect(draft.text, '草稿');
    await open();
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(results, [null, null]);
    await open();
    final point = tester.getCenter(find.text('相册').hitTestable());
    await tester.tapAt(point);
    await tester.tapAt(point);
    await tester.pumpAndSettle();
    expect(results, [null, null, SessionAddAction.album]);
    expect(tester.takeException(), isNull);
  });
  testWidgets('锚点销毁和旋转时只关闭浮层', (tester) async {
    final visible = ValueNotifier(true);
    addTearDown(visible.dispose);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ValueListenableBuilder(
            valueListenable: visible,
            builder: (context, value, _) => value
                ? Builder(
                    builder: (anchor) => IconButton(
                      icon: const Icon(Icons.add),
                      onPressed: () => showAttachmentMenu(
                        anchor,
                        remaining: 5,
                      ),
                    ),
                  )
                : const SizedBox.shrink(),
          ),
        ),
      ),
    );
    for (final rotate in [false, true]) {
      visible.value = true;
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.add));
      await tester.pumpAndSettle();
      expect(find.text('相册'), findsOneWidget);
      expect(find.text('文件'), findsOneWidget);
      expect(find.text('还可添加 5 个'), findsNothing);
      if (rotate) {
        tester.view.physicalSize = const Size(500, 800);
      } else {
        visible.value = false;
      }
      await tester.pumpAndSettle();
      expect(find.text('相册'), findsNothing);
      expect(find.byType(Scaffold), findsOneWidget);
    }
  });
  testWidgets('权限同项只关闭，完全访问亮色对比度达标且异步提交防重入', (tester) async {
    final done = Completer<void>();
    final calls = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SessionPermissionQuickSelector(
              permissionMode: 'ask',
              enabled: true,
              supported: true,
              appliesNextTurn: false,
              onSelected: (value) async {
                calls.add(value);
                await done.future;
              },
            ),
          ),
        ),
      ),
    );
    final button = find.byKey(const ValueKey('session-permission-selector'));
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.text('将在下一轮生效'), findsNothing);
    await tester.tap(find.text('请求批准'));
    await tester.pumpAndSettle();
    expect(calls, isEmpty);
    await tester.tap(button);
    await tester.pumpAndSettle();
    final color = tester.widget<Text>(find.text('完全访问')).style!.color!;
    expect(1.05 / (color.computeLuminance() + .05), greaterThanOrEqualTo(5));
    await tester.tap(find.text('完全访问'));
    await tester.pumpAndSettle();
    expect(calls, ['full']);
    expect(tester.widget<IconButton>(button).onPressed, isNull);
    done.complete();
    await tester.pumpAndSettle();
    expect(tester.widget<IconButton>(button).onPressed, isNotNull);
  });
  testWidgets('横屏极矮键盘才让位，收起后重测锚点并可选择', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(640, 320);
    tester.view.viewInsets = const FakeViewPadding(bottom: 180);
    addTearDown(tester.view.reset);
    final node = FocusNode();
    addTearDown(node.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.bottomCenter,
            child: TextFieldTapRegion(
              child: Row(
                children: [
                  Expanded(child: TextField(focusNode: node)),
                  Builder(
                    builder: (ctx) => IconButton(
                      icon: const Icon(Icons.add),
                      onPressed: () => showAttachmentMenu(ctx, remaining: 5),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    await tester.showKeyboard(find.byType(TextField));
    await tester.tap(find.byIcon(Icons.add));
    await tester.pumpAndSettle();
    expect(node.hasFocus, isFalse);
    tester.view.viewInsets = FakeViewPadding.zero;
    await tester.pumpAndSettle();
    expect(find.text('文件').hitTestable(), findsOneWidget);
    await tester.tap(find.text('文件'));
    await tester.pumpAndSettle();
    expect(find.text('文件'), findsNothing);
  });
}
