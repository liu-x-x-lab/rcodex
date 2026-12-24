import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_layout_tokens.dart';
import 'package:remote_vibecoding_mobile/theme/warm_paper_theme.dart';
import 'package:remote_vibecoding_mobile/widgets/session_input_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('暖纸浅色文字、状态和主按钮保持可读对比度', () {
    final tokens = WarmPaperTheme.tokens;
    final scheme = AppThemeFactory.warmPaper().colorScheme;
    final pairs = <(Color, Color)>[
      (tokens.textPrimary, tokens.pageBackground),
      (tokens.textSecondary, tokens.surfaceSoft),
      (tokens.textMuted, tokens.surfaceSoft),
      (scheme.onPrimary, scheme.primary),
      (scheme.onPrimaryContainer, scheme.primaryContainer),
      (scheme.onSecondaryContainer, scheme.secondaryContainer),
      (tokens.success, tokens.successSoft),
      (tokens.warning, tokens.warningSoft),
      (tokens.danger, tokens.dangerSoft),
    ];
    for (final (foreground, background) in pairs) {
      final a = foreground.computeLuminance();
      final b = background.computeLuminance();
      final ratio = a > b ? (a + 0.05) / (b + 0.05) : (b + 0.05) / (a + 0.05);
      expect(
        ratio,
        greaterThanOrEqualTo(4.5),
        reason: '$foreground / $background',
      );
    }
  });

  test('暖纸浅色使用温暖中性色层级和统一组件圆角', () {
    final tokens = WarmPaperTheme.tokens;
    final theme = AppThemeFactory.warmPaper();

    expect(tokens.pageBackground, const Color(0xFFF7F7F5));
    expect(tokens.surface, Colors.white);
    expect(tokens.surfaceSoft, const Color(0xFFF5F4F1));
    expect(tokens.pageBackground, isNot(tokens.surface));
    expect(theme.scaffoldBackgroundColor, tokens.pageBackground);

    final cardShape = theme.cardTheme.shape! as RoundedRectangleBorder;
    expect(theme.cardTheme.color, tokens.surface);
    expect(theme.cardTheme.elevation, 0);
    expect(theme.cardTheme.shadowColor, Colors.transparent);
    expect(cardShape.borderRadius, AppLayoutTokens.panelRadius);
    expect(cardShape.side, BorderSide.none);

    final popupShape = theme.popupMenuTheme.shape! as RoundedRectangleBorder;
    expect(theme.popupMenuTheme.color, tokens.surface);
    expect(theme.popupMenuTheme.elevation, 3);
    expect(popupShape.borderRadius, BorderRadius.circular(26));
    expect(popupShape.side, BorderSide.none);

    final focusedBorder =
        theme.inputDecorationTheme.focusedBorder! as OutlineInputBorder;
    expect(theme.inputDecorationTheme.fillColor, tokens.surfaceSoft);
    expect(focusedBorder.borderRadius, AppLayoutTokens.controlRadius);
    expect(
      focusedBorder.borderSide.color,
      tokens.primary.withValues(alpha: 0.38),
    );

    final dialogShape = theme.dialogTheme.shape! as RoundedRectangleBorder;
    expect(theme.dialogTheme.backgroundColor, tokens.surface);
    expect(dialogShape.borderRadius, BorderRadius.circular(26));
    expect(dialogShape.side, BorderSide.none);
  });

  testWidgets('设置分组在 暖纸浅色 和专业浅色下均使用实体表面', (tester) async {
    Future<void> pumpPanel(ThemeData theme) {
      return tester.pumpWidget(
        MaterialApp(
          theme: theme,
          themeAnimationDuration: Duration.zero,
          home: const Scaffold(
            body: SettingsPanel(
              key: ValueKey('settings-panel-surface'),
              children: [
                SettingsInfoRow(icon: Icons.info_outline, title: '信息'),
              ],
            ),
          ),
        ),
      );
    }

    await pumpPanel(AppThemeFactory.warmPaper());
    final warmPaperMaterial = tester.widget<Material>(
      find.descendant(
        of: find.byKey(const ValueKey('settings-panel-surface')),
        matching: find.byType(Material),
      ),
    );
    expect(warmPaperMaterial.color, WarmPaperTheme.tokens.surface);
    expect(warmPaperMaterial.elevation, 0);

    await pumpPanel(AppThemeFactory.professionalLight());
    final lightMaterial = tester.widget<Material>(
      find.descendant(
        of: find.byKey(const ValueKey('settings-panel-surface')),
        matching: find.byType(Material),
      ),
    );
    expect(lightMaterial.color, AppThemeTokens.professionalLight.surface);
    expect(lightMaterial.elevation, 0);
  });

  for (final width in [320.0, 390.0, 430.0]) {
    testWidgets('暖纸浅色输入框在 $width 宽大字号下可聚焦与发送', (tester) async {
      SharedPreferences.setMockInitialValues({});
      AppText.setLocalePreset(AppLocalePreset.zh);
      tester.view.physicalSize = Size(width, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      var submitted = '';
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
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
              statusText: '就绪',
              actionLabel: '发送',
              onSubmit: () => submitted = controller.text,
            ),
          ),
        ),
      );
      // 状态指示器有持续动画，只等待主题与输入区的有限过渡。
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      final surface = find.byKey(const ValueKey('session-input-surface'));
      BoxDecoration surfaceDecoration() =>
          tester.widget<AnimatedContainer>(surface).decoration!
              as BoxDecoration;
      final idleDecoration = surfaceDecoration();
      final capsuleRadius = idleDecoration.borderRadius! as BorderRadius;
      void expectActionFitsCapsule() {
        final surfaceRect = tester.getRect(surface);
        final actionRect = tester.getRect(find.byType(FilledButton));
        final rightInset = surfaceRect.right - actionRect.right;
        expect(actionRect.width, greaterThanOrEqualTo(48));
        expect(actionRect.width, closeTo(actionRect.height, 0.01));
        expect(actionRect.top - surfaceRect.top, closeTo(rightInset, 0.01));
        expect(
          surfaceRect.bottom - actionRect.bottom,
          closeTo(rightInset, 0.01),
        );
      }

      expectActionFitsCapsule();
      expect(
        capsuleRadius.topLeft.x,
        greaterThanOrEqualTo(tester.getSize(surface).height / 2),
      );
      expect(
        idleDecoration.border!.top.color,
        WarmPaperTheme.tokens.border.withValues(alpha: 0.88),
      );
      final field = find.byKey(const ValueKey('session-composer-text-field'));
      final hint = tester
          .widget<TextField>(field)
          .decoration!
          .hintStyle!
          .color!;
      final effectiveHint = Color.alphaBlend(hint, Colors.white);
      expect(
        1.05 / (effectiveHint.computeLuminance() + 0.05),
        greaterThanOrEqualTo(4.5),
      );
      await tester.tap(field);
      await tester.enterText(field, '检查项目目录');
      // 状态指示器有持续动画，只等待主题与输入区的有限过渡。
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      final decorator = tester.widget<InputDecorator>(
        find.descendant(of: field, matching: find.byType(InputDecorator)),
      );
      expect(decorator.isFocused, isTrue);
      expect(decorator.decoration.focusedBorder, InputBorder.none);
      expect(decorator.decoration.fillColor, Colors.transparent);
      expectActionFitsCapsule();
      expect(
        capsuleRadius.topLeft.x,
        greaterThanOrEqualTo(tester.getSize(surface).height / 2),
      );
      expect(
        surfaceDecoration().border!.top.color,
        WarmPaperTheme.tokens.primary.withValues(alpha: 0.28),
      );
      await tester.tap(find.byTooltip('发送'));
      await tester.pump();
      expect(submitted, '检查项目目录');
      await tester.enterText(field, '第一行\n第二行\n第三行');
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(surfaceDecoration().borderRadius, capsuleRadius);
      expect(
        tester.getSize(surface).height,
        greaterThan(capsuleRadius.topLeft.x * 2),
      );
      expect(tester.takeException(), isNull);
    });
  }
}
