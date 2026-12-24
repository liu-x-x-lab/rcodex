import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../models/app_icon_preset.dart';
import '../theme/app_theme_tokens.dart';

/// rCodex「r 跃迁支点 · r-Branch」代码绘制品牌标志（SSOT 64×64 网格），
/// 适配亮暗双主题、强调色联动及多色桌面图标 App 内同步。
class AppBrandMark extends StatelessWidget {
  const AppBrandMark({
    super.key,
    this.size = 48,
    this.showSurface = true,
    this.semanticLabel = 'rCodex',
    this.accentColorOverride,
    this.surfaceColorOverride,
    this.inkColorOverride,
    this.borderColorOverride,
    this.borderRadius,
    this.showShadow = true,
  });

  final double size;
  final bool showSurface;
  final String semanticLabel;
  final Color? accentColorOverride;
  final Color? surfaceColorOverride;
  final Color? inkColorOverride;
  final Color? borderColorOverride;
  final double? borderRadius;
  final bool showShadow;

  /// 计算跃迁圆点色：显式覆盖优先；自定义图标预设优先使用其浅/暗点睛色；默认图标下彩色主题跟随 primary，中性主题回退朱砂橘。
  static Color resolveDotColor(
    AppThemeTokens tokens,
    Brightness brightness, {
    Color? accentColorOverride,
    AppIconPreset? iconPreset,
  }) {
    if (accentColorOverride != null) return accentColorOverride;
    if (iconPreset != null && iconPreset != AppIconPreset.vermilionLight) {
      return brightness == Brightness.dark
          ? iconPreset.dotColorDark
          : iconPreset.dotColorLight;
    }
    final defaultDotColor = brightness == Brightness.dark
        ? const Color(0xFFF06440)
        : const Color(0xFFD94E2A);
    final hasChromaticPrimary =
        HSLColor.fromColor(tokens.primary).saturation >= 0.15;
    return hasChromaticPrimary ? tokens.primary : defaultDotColor;
  }

  Widget _buildMark(
    BuildContext context, {
    required AppIconPreset iconPreset,
  }) {
    final tokens = context.appThemeTokens;
    final brightness = Theme.of(context).brightness;
    final isDark = brightness == Brightness.dark;
    final surfaceColor =
        surfaceColorOverride ??
        (isDark ? const Color(0xFF161615) : const Color(0xFFFAF9F6));
    final inkColor =
        inkColorOverride ??
        (isDark ? const Color(0xFFF4F4F2) : const Color(0xFF141413));
    final accentColor = resolveDotColor(
      tokens,
      brightness,
      accentColorOverride: accentColorOverride,
      iconPreset: iconPreset,
    );
    final radius = borderRadius ?? size * 0.28;
    final borderColor =
        borderColorOverride ??
        (isDark
            ? Colors.white.withValues(alpha: 0.15)
            : tokens.border.withValues(alpha: 0.75));

    return Semantics(
      container: true,
      image: true,
      label: semanticLabel,
      child: ExcludeSemantics(
        child: RepaintBoundary(
          child: SizedBox.square(
            dimension: size,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: showSurface ? surfaceColor : Colors.transparent,
                borderRadius: BorderRadius.circular(radius),
                border: showSurface
                    ? Border.all(
                        color: borderColor,
                        width: borderColorOverride != null ? 0.5 : 1.0,
                      )
                    : null,
                boxShadow: showSurface && showShadow
                    ? [
                        BoxShadow(
                          color: tokens.shadow.withValues(alpha: 0.1),
                          blurRadius: size * 0.2,
                          offset: Offset(0, size * 0.08),
                        ),
                      ]
                    : null,
              ),
              child: Padding(
                padding: EdgeInsets.all(showSurface ? size * 0.07 : 0),
                child: CustomPaint(
                  painter: _AppBrandMarkPainter(
                    ink: inkColor,
                    accent: accentColor,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (accentColorOverride != null) {
      return _buildMark(context, iconPreset: AppIconPreset.vermilionLight);
    }
    final settings = AppScope.of(context).appearanceSettings;
    return ListenableBuilder(
      listenable: settings,
      builder: (context, _) =>
          _buildMark(context, iconPreset: settings.appIconPreset),
    );
  }
}

class _AppBrandMarkPainter extends CustomPainter {
  const _AppBrandMarkPainter({
    required this.ink,
    required this.accent,
  });

  final Color ink;
  final Color accent;

  @override
  void paint(Canvas canvas, Size size) {
    final scale = size.shortestSide / 64;
    canvas.save();
    canvas.scale(scale, scale);

    final inkPaint = Paint()
      ..color = ink
      ..style = PaintingStyle.stroke
      ..strokeWidth = 8.2
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;

    // 严格对齐 SSOT 64×64 网格：M 20 49 V 28 A 12 12 0 0 1 32 16 H 44
    final stem = Path()
      ..moveTo(20, 49)
      ..lineTo(20, 28)
      ..arcToPoint(
        const Offset(32, 16),
        radius: const Radius.circular(12),
        clockwise: true,
      )
      ..lineTo(44, 16);
    canvas.drawPath(stem, inkPaint);

    // Agent 核心圆点：cx=40, cy=40, r=7.2
    canvas.drawCircle(
      const Offset(40, 40),
      7.2,
      Paint()..color = accent,
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _AppBrandMarkPainter oldDelegate) {
    return oldDelegate.ink != ink || oldDelegate.accent != accent;
  }
}
