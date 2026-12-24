import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import '../../widgets/running_mascot_indicator.dart';
import '../../theme/app_theme_tokens.dart';

class AmbientBackgroundPainter extends CustomPainter {
  AmbientBackgroundPainter({
    required this.tokens,
    required this.brightness,
    required this.mascotState,
    required this.showDotGrid,
  });

  final AppThemeTokens tokens;
  final Brightness brightness;
  final SessionMascotState? mascotState;
  final bool showDotGrid;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) {
      return;
    }

    // 铺满主题页面底色，让上层透明 Scaffold 在键盘缩放时不再牵动背景重绘。
    canvas.drawRect(Offset.zero & size, Paint()..color = tokens.pageBackground);

    final isDark = brightness == Brightness.dark;
    final maxDim = math.max(size.width, size.height);
    // 暖纸浅色的主色为深墨色，搭配温暖杏金与鼠尾草青光晕更有纸感层次。
    final isNeutralWarmLight =
        !isDark && tokens.primary.toARGB32() == 0xFF20201E;

    // 1. 右上角环境主光晕
    final topRightCenter = Offset(size.width * 0.90, size.height * 0.08);
    final topRightRadius = maxDim * 0.66;
    final topRightColor = isDark
        ? tokens.primary.withValues(alpha: 0.22)
        : isNeutralWarmLight
        ? const Color(0xFFDFA763).withValues(alpha: 0.28)
        : const Color(0xFF3B82F6).withValues(alpha: 0.16);
    _drawRadialGlow(canvas, topRightCenter, topRightRadius, topRightColor);

    // 2. 左下角对角线辅光晕
    final bottomLeftCenter = Offset(size.width * 0.08, size.height * 0.88);
    final bottomLeftRadius = maxDim * 0.60;
    final bottomLeftColor = isDark
        ? const Color(0xFF818CF8).withValues(alpha: 0.18)
        : isNeutralWarmLight
        ? const Color(0xFF6DC2A5).withValues(alpha: 0.24)
        : const Color(0xFF14B8A6).withValues(alpha: 0.14);
    _drawRadialGlow(
      canvas,
      bottomLeftCenter,
      bottomLeftRadius,
      bottomLeftColor,
    );

    // 3. 中部边缘柔光过渡，避免大面积空白过平
    final midLeftCenter = Offset(-size.width * 0.06, size.height * 0.42);
    final midLeftRadius = maxDim * 0.42;
    final midLeftColor = isDark
        ? tokens.accent.withValues(alpha: 0.10)
        : isNeutralWarmLight
        ? const Color(0xFFC9B496).withValues(alpha: 0.15)
        : tokens.primarySoft.withValues(alpha: 0.35);
    _drawRadialGlow(canvas, midLeftCenter, midLeftRadius, midLeftColor);

    // 4. 顶部状态感知微光：随会话运行状态变化顶部色温
    if (mascotState != null) {
      final auraColor = _resolveStatusAuraColor(
        mascotState!,
        isDark: isDark,
        isNeutralWarmLight: isNeutralWarmLight,
      );
      final auraCenter = Offset(size.width * 0.50, -size.height * 0.03);
      final auraRadius = maxDim * 0.46;
      _drawRadialGlow(canvas, auraCenter, auraRadius, auraColor);
    }

    // 5. 极细装饰几何弧线：强化工程工具空间感，不进入正中密集阅读区
    _drawAccentArcs(canvas, size, isDark);

    // 6. 渐隐工程点阵
    if (showDotGrid) {
      _drawDotGrid(canvas, size, isDark);
    }
  }

  Color _resolveStatusAuraColor(
    SessionMascotState state, {
    required bool isDark,
    required bool isNeutralWarmLight,
  }) {
    final halo = switch (state) {
      SessionMascotState.idle => tokens.mascotIdle.halo,
      SessionMascotState.working =>
        isNeutralWarmLight
            ? const Color(0xFFD5A05A)
            : tokens.mascotWorking.halo,
      SessionMascotState.waiting => tokens.mascotWaiting.halo,
      SessionMascotState.blocked => tokens.mascotError.halo,
    };
    return halo.withValues(alpha: isDark ? 0.18 : 0.22);
  }

  void _drawRadialGlow(
    Canvas canvas,
    Offset center,
    double radius,
    Color innerColor,
  ) {
    final paint = Paint()
      ..shader = ui.Gradient.radial(
        center,
        radius,
        [
          innerColor,
          innerColor.withValues(alpha: innerColor.a * 0.42),
          innerColor.withValues(alpha: 0),
        ],
        const [0.0, 0.46, 1.0],
      );
    canvas.drawCircle(center, radius, paint);
  }

  void _drawAccentArcs(Canvas canvas, Size size, bool isDark) {
    final linePaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.0
      ..color = tokens.textMuted.withValues(alpha: isDark ? 0.09 : 0.08);
    final topRight = Offset(size.width * 1.04, size.height * 0.02);
    canvas.drawCircle(topRight, size.width * 0.42, linePaint);
    canvas.drawCircle(topRight, size.width * 0.62, linePaint);

    final bottomLeft = Offset(-size.width * 0.06, size.height * 0.96);
    canvas.drawCircle(bottomLeft, size.width * 0.46, linePaint);
  }

  void _drawDotGrid(Canvas canvas, Size size, bool isDark) {
    const spacing = 22.0;
    final center = Offset(size.width * 0.5, size.height * 0.5);
    final fadeRadius = math.max(size.width, size.height) * 0.62;
    final edgeAlpha = isDark ? 0.16 : 0.18;
    final centerAlpha = isDark ? 0.05 : 0.055;

    // 径向渐变着色器让正中阅读区点阵更轻、四周清晰可感，单次 drawPoints 完成绘制。
    final paint = Paint()
      ..strokeWidth = 2.0
      ..strokeCap = StrokeCap.round
      ..shader = ui.Gradient.radial(
        center,
        fadeRadius,
        [
          tokens.textMuted.withValues(alpha: centerAlpha),
          tokens.textMuted.withValues(alpha: edgeAlpha),
        ],
        const [0.18, 1.0],
      );

    final startX = (size.width % spacing) * 0.5;
    final startY = (size.height % spacing) * 0.5;
    final points = <Offset>[];
    for (var y = startY; y <= size.height; y += spacing) {
      for (var x = startX; x <= size.width; x += spacing) {
        points.add(Offset(x, y));
      }
    }
    if (points.isNotEmpty) {
      canvas.drawPoints(ui.PointMode.points, points, paint);
    }
  }

  @override
  bool shouldRepaint(covariant AmbientBackgroundPainter oldDelegate) {
    return oldDelegate.tokens != tokens ||
        oldDelegate.brightness != brightness ||
        oldDelegate.mascotState != mascotState ||
        oldDelegate.showDotGrid != showDotGrid;
  }
}
