import 'package:flutter/material.dart';

import 'app_button_style.dart';
import 'app_composer_theme.dart';
import 'app_layout_tokens.dart';
import 'app_modal_style.dart';
import 'app_theme_tokens.dart';

/// 暖炭深色：对齐桌面 Console v2 暗色层级（画布 #141413 / 卡片 #1F1F1D / 浮层 #262624）。
abstract final class WarmCharcoalTheme {
  static const tokens = AppThemeTokens.warmCharcoal;

  static ThemeData apply(ThemeData base) {
    const panelShape = RoundedRectangleBorder(
      borderRadius: AppLayoutTokens.panelRadius,
    );
    final scheme = base.colorScheme.copyWith(
      onPrimary: tokens.onDarkAction,
      primaryContainer: tokens.primarySoft,
      onPrimaryContainer: tokens.primary,
      onSecondary: tokens.onDarkAction,
      secondaryContainer: tokens.accentSoft,
      onSecondaryContainer: tokens.textPrimary,
      tertiary: tokens.accent,
      onTertiary: tokens.onDarkAction,
      tertiaryContainer: tokens.neutralSoft,
      onTertiaryContainer: tokens.textPrimary,
      errorContainer: tokens.dangerSoft,
      onErrorContainer: tokens.danger,
      onError: tokens.onDarkAction,
      surfaceDim: const Color(0xFF141413),
      surfaceBright: const Color(0xFF2C2C2A),
      surfaceContainerLowest: const Color(0xFF141413),
      surfaceContainerLow: const Color(0xFF1A1A18),
      surfaceContainer: tokens.surface,
      surfaceContainerHigh: tokens.surfaceRaised,
      surfaceContainerHighest: tokens.surfaceSoft,
      surfaceTint: Colors.transparent,
      inverseSurface: tokens.primary,
      onInverseSurface: tokens.onDarkAction,
      inversePrimary: const Color(0xFF2C2C2A),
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
          blurRadius: 14,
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
          idle: composer(tokens.border.withValues(alpha: 0.72), 0.24),
          focused: composer(tokens.primary.withValues(alpha: 0.30), 0.32),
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
      dialogTheme: AppModalStyle.dialogTheme(
        tokens,
      ).copyWith(backgroundColor: tokens.surfaceRaised),
      popupMenuTheme: AppModalStyle.popupMenuTheme(
        tokens,
      ).copyWith(color: tokens.surfaceRaised),
      filledButtonTheme: FilledButtonThemeData(
        style: AppButtonStyle.action.merge(
          FilledButton.styleFrom(
            backgroundColor: tokens.primary,
            foregroundColor: tokens.onDarkAction,
            elevation: 0,
          ),
        ),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith((states) {
          if (states.contains(WidgetState.disabled)) {
            return tokens.textMuted.withValues(alpha: 0.5);
          }
          if (states.contains(WidgetState.selected)) {
            return tokens.onDarkAction;
          }
          return tokens.textSecondary;
        }),
        trackColor: WidgetStateProperty.resolveWith((states) {
          if (states.contains(WidgetState.selected)) {
            return tokens.primary;
          }
          return tokens.neutralSoft;
        }),
        trackOutlineColor: WidgetStateProperty.resolveWith((states) {
          if (states.contains(WidgetState.selected)) {
            return tokens.primary.withValues(alpha: 0.22);
          }
          return tokens.border;
        }),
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
        selectionColor: tokens.primary.withValues(alpha: 0.20),
        selectionHandleColor: tokens.primary,
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: tokens.surface,
        surfaceTintColor: Colors.transparent,
        indicatorColor: tokens.primarySoft,
        elevation: 0,
      ),
      dividerTheme: DividerThemeData(
        color: tokens.border.withValues(alpha: 0.85),
      ),
    );
  }
}
