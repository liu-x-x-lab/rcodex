import 'package:flutter/material.dart';

import 'app_button_style.dart';
import 'app_composer_theme.dart';
import 'app_layout_tokens.dart';
import 'app_modal_style.dart';
import 'app_theme_tokens.dart';

/// 暖纸浅色：用温暖中性色建立层次，彩色仅承担语义状态。
abstract final class WarmPaperTheme {
  static final tokens = AppThemeTokens.professionalLight.copyWith(
    pageBackground: const Color(0xFFF7F7F5),
    pageBackgroundAlt: const Color(0xFFF0F0EC),
    surface: const Color(0xFFFFFFFF),
    surfaceSoft: const Color(0xFFF5F4F1),
    surfaceRaised: const Color(0xFFECEBE6),
    primary: const Color(0xFF20201E),
    primarySoft: const Color(0xFFEEEDE8),
    accent: const Color(0xFF57554F),
    accentSoft: const Color(0xFFF2F0EB),
    textPrimary: const Color(0xFF20201E),
    textSecondary: const Color(0xFF5B5954),
    // 辅助文字保持 4.5:1 对比度，避免暖灰层级影响小字号可读性。
    textMuted: const Color(0xFF6F6C66),
    border: const Color(0xFFE3E1DC),
    shadow: const Color(0xFF20201E),
    neutral: const Color(0xFF6F6C66),
    neutralSoft: const Color(0xFFF0EFEB),
    info: const Color(0xFF1D4ED8),
    infoSoft: const Color(0xFFEFF6FF),
    infoBorder: const Color(0xFFBFDBFE),
    success: const Color(0xFF1F7A4D),
    successSoft: const Color(0xFFECFDF3),
    successBorder: const Color(0xFFBBF7D0),
    warning: const Color(0xFFB45309),
    warningSoft: const Color(0xFFFFFBEB),
    warningBorder: const Color(0xFFFDE68A),
    danger: const Color(0xFFC23B32),
    dangerSoft: const Color(0xFFFEF2F2),
    dangerBorder: const Color(0xFFFECACA),
    commandGit: const Color(0xFF57554F),
    commandShell: const Color(0xFF45433F),
    commandDiff: const Color(0xFF20744A),
    mascotWorking: const AppMascotTokens(
      halo: Color(0xFFE7E4DE),
      start: Color(0xFFF8F7F4),
      middle: Color(0xFFBDB9B0),
      end: Color(0xFF68655F),
      shadow: Color(0xFF2E2D2A),
      badge: Color(0xFFF0EFEB),
      eye: Color(0xFF20201E),
    ),
    motion: AppMotionVisualTokens.warmPaper,
  );

  static ThemeData apply(ThemeData base) {
    const panelShape = RoundedRectangleBorder(
      borderRadius: AppLayoutTokens.panelRadius,
    );
    final scheme = base.colorScheme.copyWith(
      onPrimary: const Color(0xFFF9F8F5),
      primaryContainer: tokens.primarySoft,
      onPrimaryContainer: tokens.primary,
      onSecondary: Colors.white,
      secondaryContainer: tokens.accentSoft,
      onSecondaryContainer: tokens.accent,
      tertiary: tokens.accent,
      onTertiary: Colors.white,
      tertiaryContainer: tokens.neutralSoft,
      onTertiaryContainer: tokens.textPrimary,
      errorContainer: tokens.dangerSoft,
      onErrorContainer: tokens.danger,
      onError: Colors.white,
      surfaceDim: const Color(0xFFE5E3DE),
      surfaceBright: Colors.white,
      surfaceContainerLowest: Colors.white,
      surfaceContainerLow: const Color(0xFFFAF9F7),
      surfaceContainer: tokens.surfaceSoft,
      surfaceContainerHigh: const Color(0xFFEFEEE9),
      surfaceContainerHighest: const Color(0xFFE7E5E0),
      surfaceTint: Colors.transparent,
      inverseSurface: tokens.primary,
      onInverseSurface: const Color(0xFFF9F8F5),
      inversePrimary: const Color(0xFFE7E5E0),
      shadow: tokens.shadow,
    );
    BoxDecoration composer(Color border, double opacity) => BoxDecoration(
      color: tokens.surface,
      borderRadius: const BorderRadius.all(
        Radius.circular(AppLayoutTokens.radiusSheet),
      ),
      border: Border.all(color: border),
      boxShadow: [
        BoxShadow(
          color: tokens.shadow.withValues(alpha: opacity),
          blurRadius: 12,
          offset: const Offset(0, 4),
        ),
      ],
    );

    return base.copyWith(
      colorScheme: scheme,
      textTheme: base.textTheme.copyWith(
        headlineMedium: base.textTheme.headlineMedium?.copyWith(
          fontWeight: FontWeight.w600,
          letterSpacing: -0.5,
        ),
        headlineSmall: base.textTheme.headlineSmall?.copyWith(
          fontWeight: FontWeight.w600,
        ),
        titleLarge: base.textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w600,
          letterSpacing: -0.3,
        ),
        labelLarge: base.textTheme.labelLarge?.copyWith(
          fontWeight: FontWeight.w500,
        ),
      ),
      extensions: [
        tokens,
        AppComposerTheme(
          idle: composer(tokens.border.withValues(alpha: 0.38), 0.045),
          focused: composer(tokens.primary.withValues(alpha: 0.18), 0.075),
        ),
      ],
      cardTheme: base.cardTheme.copyWith(
        color: tokens.surface,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        elevation: 0,
        clipBehavior: Clip.antiAlias,
        shape: panelShape,
      ),
      dialogTheme: AppModalStyle.dialogTheme(tokens),
      filledButtonTheme: FilledButtonThemeData(
        style: AppButtonStyle.action.merge(
          FilledButton.styleFrom(
            backgroundColor: tokens.primary,
            foregroundColor: Colors.white,
            elevation: 0,
          ),
        ),
      ),
      inputDecorationTheme: base.inputDecorationTheme.copyWith(
        fillColor: tokens.surfaceSoft,
        hintStyle: TextStyle(color: tokens.textMuted),
        focusedBorder: OutlineInputBorder(
          borderRadius: AppLayoutTokens.controlRadius,
          borderSide: BorderSide(color: tokens.primary.withValues(alpha: 0.38)),
        ),
      ),
      textSelectionTheme: TextSelectionThemeData(
        cursorColor: tokens.primary,
        selectionColor: tokens.primary.withValues(alpha: 0.12),
        selectionHandleColor: tokens.primary,
      ),
      popupMenuTheme: AppModalStyle.popupMenuTheme(tokens),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: tokens.surface,
        surfaceTintColor: Colors.transparent,
        indicatorColor: tokens.primarySoft,
        elevation: 0,
      ),
      dividerTheme: DividerThemeData(
        color: tokens.border.withValues(alpha: 0.62),
      ),
    );
  }
}
