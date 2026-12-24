import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';

import 'app_button_style.dart';
import 'app_layout_tokens.dart';
import 'app_modal_style.dart';
import 'app_motion.dart';
import 'app_density_tokens.dart';
import 'app_system_ui.dart';
import 'app_theme_tokens.dart';
import 'warm_charcoal_theme.dart';
import 'warm_paper_theme.dart';

class AppThemeFactory {
  const AppThemeFactory._();

  // ThemeData 与输入区装饰复用单份实例，切换主题之外不增加消息渲染开销。
  static final _warmPaper = WarmPaperTheme.apply(
    _build(tokens: WarmPaperTheme.tokens, brightness: Brightness.light),
  );

  static ThemeData warmPaper() => _warmPaper;

  static final _warmCharcoal = WarmCharcoalTheme.apply(
    _build(tokens: WarmCharcoalTheme.tokens, brightness: Brightness.dark),
  );

  static ThemeData warmCharcoal() => _warmCharcoal;

  static ThemeData professionalLight() {
    return _build(
      tokens: AppThemeTokens.professionalLight,
      brightness: Brightness.light,
    );
  }

  static ThemeData developerDark() {
    return _build(
      tokens: AppThemeTokens.developerDark,
      brightness: Brightness.dark,
    );
  }

  static ThemeData _build({
    required AppThemeTokens tokens,
    required Brightness brightness,
  }) {
    const panelRadius = AppLayoutTokens.panelRadius;
    const controlShape = StadiumBorder();
    final colorScheme =
        ColorScheme.fromSeed(
          seedColor: tokens.primary,
          brightness: brightness,
        ).copyWith(
          primary: tokens.primary,
          onPrimary: tokens.onDarkAction,
          secondary: tokens.accent,
          surface: tokens.surface,
          error: tokens.danger,
          onSurface: tokens.textPrimary,
          onSurfaceVariant: tokens.textSecondary,
          outline: tokens.border,
          outlineVariant: tokens.border.withValues(alpha: 0.72),
        );
    final baseTextTheme = ThemeData(
      brightness: brightness,
      useMaterial3: true,
      fontFamily: 'AlibabaPuHuiTi',
    ).textTheme;
    final textTheme = baseTextTheme
        .copyWith(
          displaySmall: baseTextTheme.displaySmall?.copyWith(
            fontWeight: FontWeight.w700,
            letterSpacing: -0.8,
          ),
          headlineMedium: baseTextTheme.headlineMedium?.copyWith(
            fontWeight: FontWeight.w700,
            letterSpacing: -0.35,
          ),
          headlineSmall: baseTextTheme.headlineSmall?.copyWith(
            fontWeight: FontWeight.w700,
          ),
          titleLarge: baseTextTheme.titleLarge?.copyWith(
            fontWeight: FontWeight.w700,
          ),
          titleMedium: baseTextTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w600,
          ),
          titleSmall: baseTextTheme.titleSmall?.copyWith(
            fontWeight: FontWeight.w600,
          ),
          labelLarge: baseTextTheme.labelLarge?.copyWith(
            fontWeight: FontWeight.w600,
          ),
          labelMedium: baseTextTheme.labelMedium?.copyWith(
            fontWeight: FontWeight.w600,
          ),
        )
        .apply(bodyColor: tokens.textPrimary, displayColor: tokens.textPrimary);

    // 主题工厂收口全局组件形状，页面内保留输入区的自定义效果。
    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      colorScheme: colorScheme,
      fontFamily: 'AlibabaPuHuiTi',
      fontFamilyFallback: const ['sans-serif'],
      textTheme: textTheme,
      scaffoldBackgroundColor: tokens.pageBackground,
      extensions: <ThemeExtension<dynamic>>[
        tokens,
        AppDensityTokens(AppDisplayDensity.platformDefault),
      ],
      pageTransitionsTheme: const PageTransitionsTheme(
        builders: <TargetPlatform, PageTransitionsBuilder>{
          TargetPlatform.android: AppPageTransitionsBuilder(),
          TargetPlatform.fuchsia: AppPageTransitionsBuilder(),
          TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
          TargetPlatform.macOS: CupertinoPageTransitionsBuilder(),
          TargetPlatform.linux: AppPageTransitionsBuilder(),
          TargetPlatform.windows: AppPageTransitionsBuilder(),
        },
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: tokens.pageBackground,
        foregroundColor: tokens.textPrimary,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        centerTitle: false,
        systemOverlayStyle: AppSystemUi.overlayStyleFor(tokens),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: tokens.surface,
        surfaceTintColor: Colors.transparent,
        modalBackgroundColor: tokens.surface,
        modalBarrierColor: AppModalStyle.barrier(tokens),
        // 由 AppBottomSheetChrome 绘制紧凑拖拽条，避免默认 48dp 顶部触控区造成大空白。
        showDragHandle: false,
        dragHandleColor: tokens.border,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(
            top: Radius.circular(AppLayoutTokens.radiusSheet),
          ),
        ),
      ),
      dialogTheme: AppModalStyle.dialogTheme(tokens),
      popupMenuTheme: AppModalStyle.popupMenuTheme(tokens),
      filledButtonTheme: const FilledButtonThemeData(
        style: AppButtonStyle.action,
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: AppButtonStyle.action.merge(AppButtonStyle.secondary(tokens)),
      ),
      textButtonTheme: const TextButtonThemeData(style: AppButtonStyle.action),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: const ButtonStyle(
          shape: WidgetStatePropertyAll(controlShape),
          side: WidgetStatePropertyAll(BorderSide.none),
        ),
      ),
      chipTheme: const ChipThemeData(
        shape: StadiumBorder(),
        side: BorderSide.none,
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith((states) {
          if (states.contains(WidgetState.disabled)) {
            return tokens.surfaceRaised.withValues(alpha: 0.72);
          }
          return tokens.surface;
        }),
        trackColor: WidgetStateProperty.resolveWith((states) {
          if (states.contains(WidgetState.selected)) {
            return tokens.primary;
          }
          return tokens.neutralSoft;
        }),
        trackOutlineColor: WidgetStateProperty.resolveWith((states) {
          if (states.contains(WidgetState.selected)) {
            return tokens.primary.withValues(alpha: 0.16);
          }
          return tokens.border.withValues(alpha: 0.82);
        }),
      ),
      cardTheme: CardThemeData(
        color: Colors.transparent,
        elevation: 0,
        margin: EdgeInsets.zero,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        shape: const RoundedRectangleBorder(borderRadius: panelRadius),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: tokens.surface,
        border: const OutlineInputBorder(
          borderRadius: AppLayoutTokens.controlRadius,
          borderSide: BorderSide.none,
        ),
        contentPadding: const EdgeInsets.symmetric(
          horizontal: AppLayoutTokens.spaceLg,
          vertical: AppLayoutTokens.spaceMd,
        ),
      ),
      dividerTheme: DividerThemeData(color: tokens.border),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: colorScheme.inverseSurface,
        contentTextStyle: TextStyle(color: colorScheme.onInverseSurface),
      ),
    );
  }
}
