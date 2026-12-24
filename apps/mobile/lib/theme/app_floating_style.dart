import 'package:flutter/material.dart';

import 'app_layout_tokens.dart';
import 'app_theme_tokens.dart';
import 'app_wallpaper_probe.dart';

/// 悬浮操作层共用材质。只绘制静态填充和阴影，不对滚动正文做实时模糊。
abstract final class AppFloatingStyle {
  static const double toolbarHeight = 64;
  static const double controlHeight = 48;
  static const double navigationInset = 12;
  static const double groupGap = 8;
  // 悬浮操作入口和弹窗按钮共用胶囊轮廓，避免误用表单控件的小圆角。
  static const OutlinedBorder actionShape = StadiumBorder();

  static bool _isDark(AppThemeTokens tokens) =>
      ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
      Brightness.dark;

  static bool _hasWallpaper(bool isDark) =>
      hasActiveAppWallpaper(isDark ? Brightness.dark : Brightness.light);

  static Color _baseSurface(AppThemeTokens tokens, {required bool isDark}) {
    if (!isDark) return tokens.surface;
    if (tokens.surfaceRaised != tokens.surface) return tokens.surfaceRaised;
    return Color.lerp(tokens.surface, Colors.white, 0.055)!;
  }

  /// 主输入胶囊 / Tier B 弹层四组合质感（亮/暗 × 无壁纸/有壁纸），锁死 1dp 描边防聚焦跳动。
  static BoxDecoration surface(
    AppThemeTokens tokens, {
    bool circular = false,
    BorderRadius radius = const BorderRadius.all(Radius.circular(999)),
    bool focused = false,
    bool reserveFocusBorder = false,
    bool? wallpaperActive,
  }) {
    final isDark = _isDark(tokens);
    final hasWallpaper = wallpaperActive ?? _hasWallpaper(isDark);
    final base = _baseSurface(tokens, isDark: isDark);

    final double bgAlpha;
    final Color borderColor;
    final List<BoxShadow> shadows;

    if (!isDark && !hasWallpaper) {
      bgAlpha = focused ? 0.99 : 0.97;
      borderColor = focused
          ? tokens.primary.withValues(alpha: 0.28)
          : tokens.border.withValues(alpha: 0.88);
      shadows = [
        BoxShadow(
          color: tokens.shadow.withValues(alpha: focused ? 0.08 : 0.06),
          blurRadius: focused ? 6 : 4,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
        BoxShadow(
          color: tokens.shadow.withValues(alpha: focused ? 0.13 : 0.09),
          blurRadius: focused ? 22 : 18,
          offset: Offset(0, focused ? 10 : 8),
        ),
      ];
    } else if (!isDark && hasWallpaper) {
      bgAlpha = focused ? 1.00 : 0.985;
      borderColor = focused
          ? tokens.primary.withValues(alpha: 0.36)
          : tokens.shadow.withValues(alpha: 0.12);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.12 : 0.10),
          blurRadius: focused ? 6 : 5,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.18 : 0.14),
          blurRadius: focused ? 24 : 20,
          offset: Offset(0, focused ? 10 : 8),
        ),
      ];
    } else if (isDark && !hasWallpaper) {
      bgAlpha = focused ? 0.98 : 0.96;
      borderColor = focused
          ? tokens.primary.withValues(alpha: 0.45)
          : Colors.white.withValues(alpha: 0.11);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.40 : 0.34),
          blurRadius: focused ? 8 : 6,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.50 : 0.42),
          blurRadius: focused ? 24 : 20,
          offset: Offset(0, focused ? 10 : 8),
        ),
      ];
    } else {
      bgAlpha = focused ? 0.995 : 0.98;
      borderColor = focused
          ? tokens.primary.withValues(alpha: 0.55)
          : Colors.white.withValues(alpha: 0.16);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.48 : 0.42),
          blurRadius: focused ? 8 : 6,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
        BoxShadow(
          color: Colors.black.withValues(alpha: focused ? 0.60 : 0.52),
          blurRadius: focused ? 26 : 22,
          offset: Offset(0, focused ? 10 : 8),
        ),
      ];
    }

    return BoxDecoration(
      color: base.withValues(alpha: bgAlpha),
      shape: circular ? BoxShape.circle : BoxShape.rectangle,
      borderRadius: circular ? null : radius,
      border: Border.all(width: 1.0, color: borderColor),
      boxShadow: shadows,
    );
  }

  /// Tier A 轻量悬浮浮条 / 药丸材质：支持中性态与 `Color.alphaBlend` 语义高亮态（禁止低透明度透底字糊）。
  static BoxDecoration floatingStrip(
    AppThemeTokens tokens, {
    bool circular = false,
    BorderRadius radius = const BorderRadius.all(Radius.circular(14)),
    Color? tintAccent,
    double? tintAlpha,
    double? borderAlpha,
  }) {
    final isDark = _isDark(tokens);
    final hasWallpaper = _hasWallpaper(isDark);
    final baseOpaque = _baseSurface(tokens, isDark: isDark);

    final Color backgroundColor;
    final Color borderColor;
    if (tintAccent != null) {
      final effectiveTintAlpha = tintAlpha ?? (isDark ? 0.14 : 0.12);
      final bgAlpha = isDark ? 0.96 : (hasWallpaper ? 0.99 : 0.97);
      backgroundColor = Color.alphaBlend(
        tintAccent.withValues(alpha: effectiveTintAlpha),
        baseOpaque,
      ).withValues(alpha: bgAlpha);
      final effectiveBorderAlpha =
          borderAlpha ?? (isDark ? (hasWallpaper ? 0.45 : 0.40) : 0.35);
      borderColor = tintAccent.withValues(alpha: effectiveBorderAlpha);
    } else {
      final double bgAlpha;
      if (!isDark) {
        bgAlpha = hasWallpaper ? 0.97 : 0.94;
        borderColor = hasWallpaper
            ? tokens.shadow.withValues(alpha: borderAlpha ?? 0.10)
            : tokens.border.withValues(alpha: borderAlpha ?? 0.72);
      } else {
        bgAlpha = hasWallpaper ? 0.96 : 0.92;
        borderColor = Colors.white.withValues(
          alpha: borderAlpha ?? (hasWallpaper ? 0.14 : 0.10),
        );
      }
      backgroundColor = baseOpaque.withValues(alpha: bgAlpha);
    }

    final shadows = isDark
        ? [
            BoxShadow(
              color: Colors.black.withValues(alpha: hasWallpaper ? 0.34 : 0.28),
              blurRadius: 4,
              spreadRadius: -1,
              offset: const Offset(0, 1),
            ),
            BoxShadow(
              color: Colors.black.withValues(alpha: hasWallpaper ? 0.44 : 0.36),
              blurRadius: 14,
              offset: const Offset(0, 5),
            ),
          ]
        : [
            BoxShadow(
              color: (hasWallpaper ? Colors.black : tokens.shadow).withValues(
                alpha: hasWallpaper ? 0.08 : 0.05,
              ),
              blurRadius: 3,
              spreadRadius: -1,
              offset: const Offset(0, 1),
            ),
            BoxShadow(
              color: (hasWallpaper ? Colors.black : tokens.shadow).withValues(
                alpha: hasWallpaper ? 0.12 : 0.08,
              ),
              blurRadius: 12,
              offset: const Offset(0, 4),
            ),
          ];

    return BoxDecoration(
      color: backgroundColor,
      shape: circular ? BoxShape.circle : BoxShape.rectangle,
      borderRadius: circular ? null : radius,
      border: Border.all(width: 1.0, color: borderColor),
      boxShadow: shadows,
    );
  }

  /// Tier A 胶囊型药丸快捷材质（30~32dp 状态/模型/快捷提示小药丸）。
  static BoxDecoration floatingChip(
    AppThemeTokens tokens, {
    bool circular = false,
    Color? tintAccent,
    double? tintAlpha,
    double? borderAlpha,
  }) => floatingStrip(
    tokens,
    circular: circular,
    radius: const BorderRadius.all(Radius.circular(999)),
    tintAccent: tintAccent,
    tintAlpha: tintAlpha,
    borderAlpha: borderAlpha,
  );

  /// Tier C「回到底部 / 回到最新」动作药丸材质。
  static BoxDecoration jumpBottom(
    AppThemeTokens tokens, {
    required bool hasUnread,
  }) {
    final isDark = _isDark(tokens);
    final hasWallpaper = _hasWallpaper(isDark);
    if (hasUnread) {
      return BoxDecoration(
        color: tokens.primary,
        borderRadius: BorderRadius.circular(999),
        boxShadow: [
          BoxShadow(
            color: (isDark ? Colors.black : tokens.shadow).withValues(
              alpha: isDark ? 0.36 : 0.14,
            ),
            blurRadius: 6,
            spreadRadius: -1,
            offset: const Offset(0, 2),
          ),
          BoxShadow(
            color: tokens.primary.withValues(alpha: isDark ? 0.34 : 0.24),
            blurRadius: 16,
            offset: const Offset(0, 6),
          ),
        ],
      );
    }
    final base = _baseSurface(tokens, isDark: isDark);
    final double bgAlpha;
    final Color borderColor;
    final List<BoxShadow> shadows;
    if (!isDark && !hasWallpaper) {
      bgAlpha = 0.96;
      borderColor = tokens.border.withValues(alpha: 0.85);
      shadows = [
        BoxShadow(
          color: tokens.shadow.withValues(alpha: 0.06),
          blurRadius: 4,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
        BoxShadow(
          color: tokens.shadow.withValues(alpha: 0.10),
          blurRadius: 14,
          offset: const Offset(0, 5),
        ),
      ];
    } else if (!isDark && hasWallpaper) {
      bgAlpha = 0.99;
      borderColor = tokens.shadow.withValues(alpha: 0.14);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.10),
          blurRadius: 4,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.16),
          blurRadius: 16,
          offset: const Offset(0, 6),
        ),
      ];
    } else if (isDark && !hasWallpaper) {
      bgAlpha = 0.95;
      borderColor = Colors.white.withValues(alpha: 0.14);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.32),
          blurRadius: 6,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.44),
          blurRadius: 16,
          offset: const Offset(0, 6),
        ),
      ];
    } else {
      bgAlpha = 0.98;
      borderColor = Colors.white.withValues(alpha: 0.18);
      shadows = [
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.40),
          blurRadius: 6,
          spreadRadius: -1,
          offset: const Offset(0, 2),
        ),
        BoxShadow(
          color: Colors.black.withValues(alpha: 0.54),
          blurRadius: 18,
          offset: const Offset(0, 6),
        ),
      ];
    }
    return BoxDecoration(
      color: base.withValues(alpha: bgAlpha),
      borderRadius: BorderRadius.circular(999),
      border: Border.all(width: 1.0, color: borderColor),
      boxShadow: shadows,
    );
  }

  static BoxDecoration edgeFade(
    AppThemeTokens tokens, {
    bool fromBottom = false,
  }) => BoxDecoration(
    gradient: LinearGradient(
      begin: fromBottom ? Alignment.bottomCenter : Alignment.topCenter,
      end: fromBottom ? Alignment.topCenter : Alignment.bottomCenter,
      stops: const [0, 0.28, 0.84, 1],
      colors: [
        tokens.surfaceRaised.withValues(alpha: 0.78),
        tokens.surfaceRaised.withValues(alpha: 0.62),
        tokens.surfaceRaised.withValues(alpha: 0),
        tokens.surfaceRaised.withValues(alpha: 0),
      ],
    ),
  );

  static BoxDecoration panel(AppThemeTokens tokens) =>
      surface(tokens, radius: AppLayoutTokens.panelRadius);
}
