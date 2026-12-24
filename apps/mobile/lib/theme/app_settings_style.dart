import 'app_density_tokens.dart';
import 'package:flutter/material.dart';

import 'app_button_style.dart';
import 'app_theme_tokens.dart';

/// 设置与用量页面共用平面圆角层级；投影留给菜单和弹层。
abstract final class AppSettingsStyle {
  static const panelRadius = BorderRadius.all(Radius.circular(20));
  static const controlRadius = BorderRadius.all(Radius.circular(12));
  static const touchTarget = 48.0;
  static const contentMaxWidth = 680.0;

  static ThemeData theme(ThemeData base, AppThemeTokens tokens) {
    final density =
        base.extension<AppDensityTokens>() ??
        AppDensityTokens(AppDisplayDensity.platformDefault);
    final input = OutlineInputBorder(
      borderRadius: BorderRadius.circular(density.controlRadius),
      borderSide: BorderSide.none,
    );
    const pill = StadiumBorder();
    final button = AppButtonStyle.action.copyWith(
      // 胶囊只占 36dp，保留 Material 外层 48dp 点击区。
      minimumSize: const WidgetStatePropertyAll(Size(44, 36)),
      fixedSize: WidgetStatePropertyAll(
        Size.fromHeight(density.actionButtonVisualHeight),
      ),
      tapTargetSize: MaterialTapTargetSize.padded,
      elevation: const WidgetStatePropertyAll(0),
    );
    return base.copyWith(
      cardTheme: CardThemeData(
        color: tokens.surface,
        elevation: 0,
        margin: EdgeInsets.zero,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        clipBehavior: Clip.antiAlias,
        shape: const RoundedRectangleBorder(borderRadius: panelRadius),
      ),
      inputDecorationTheme: base.inputDecorationTheme.copyWith(
        filled: true,
        fillColor: tokens.surfaceSoft,
        border: input,
        enabledBorder: input,
        disabledBorder: input,
        focusedBorder: input.copyWith(
          borderSide: BorderSide(color: tokens.primary, width: 1.5),
        ),
        errorBorder: input.copyWith(
          borderSide: BorderSide(color: tokens.danger),
        ),
        focusedErrorBorder: input.copyWith(
          borderSide: BorderSide(color: tokens.danger, width: 1.5),
        ),
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 14,
          vertical: 13,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        // merge 只补空属性，圆角和触控尺寸必须由新规范优先提供。
        style: button.merge(base.filledButtonTheme.style),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: button.merge(AppButtonStyle.secondary(tokens)),
      ),
      textButtonTheme: TextButtonThemeData(
        style: button.merge(base.textButtonTheme.style),
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: const ButtonStyle(
          shape: WidgetStatePropertyAll(pill),
          minimumSize: WidgetStatePropertyAll(Size(48, 48)),
          padding: WidgetStatePropertyAll(
            EdgeInsets.symmetric(horizontal: 20, vertical: 12),
          ),
          elevation: WidgetStatePropertyAll(0),
          tapTargetSize: MaterialTapTargetSize.padded,
          side: WidgetStatePropertyAll(BorderSide.none),
        ),
      ),
      chipTheme: base.chipTheme.copyWith(
        shape: pill,
        side: BorderSide.none,
        backgroundColor: tokens.surface,
        selectedColor: tokens.primarySoft,
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        elevation: 0,
        pressElevation: 0,
      ),
      listTileTheme: base.listTileTheme.copyWith(
        shape: const RoundedRectangleBorder(borderRadius: controlRadius),
        minVerticalPadding: 8,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
      ),
      expansionTileTheme: base.expansionTileTheme.copyWith(
        shape: const RoundedRectangleBorder(borderRadius: panelRadius),
        collapsedShape: const RoundedRectangleBorder(borderRadius: panelRadius),
        backgroundColor: tokens.surface,
        collapsedBackgroundColor: tokens.surface,
        tilePadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
        childrenPadding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: (base.iconButtonTheme.style ?? const ButtonStyle()).copyWith(
          minimumSize: const WidgetStatePropertyAll(Size(48, 48)),
        ),
      ),
    );
  }
}
