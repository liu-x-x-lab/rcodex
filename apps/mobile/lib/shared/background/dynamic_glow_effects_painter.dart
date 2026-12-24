import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import '../../widgets/running_mascot_indicator.dart';
import '../../models/dynamic_glow_preset.dart';

part 'dynamic_glow_orbs_painter.dart';
part 'dynamic_glow_patterns.dart';

class _StarSeed {
  const _StarSeed({
    required this.x0,
    required this.y0,
    required this.phase,
    required this.layer,
    required this.radius,
    required this.yCycles,
    required this.xCycles,
    required this.hueIdx,
  });

  final double x0;
  final double y0;
  final double phase;
  final int layer;
  final double radius;
  final int yCycles;
  final int xCycles;
  final int hueIdx;
}

class DynamicGlowPainter extends CustomPainter {
  DynamicGlowPainter({
    required this.preset,
    required this.brightness,
    required this.intensityMultiplier,
    required this.mascotState,
    this.animation,
    this.staticPhase,
  }) : super(repaint: animation);

  final DynamicGlowPreset preset;
  final Brightness brightness;
  final double intensityMultiplier;
  final SessionMascotState? mascotState;
  final Animation<double>? animation;
  final double? staticPhase;

  static const _stops = <double>[0.0, 0.34, 0.68, 1.0];
  static const _causticStops = <double>[0.0, 0.5, 1.0];

  // 预计算 34 颗星尘确定性种子表，零每帧堆分配；整数循环次数保证 t=1->0 无缝衔接。
  static final List<_StarSeed> _stars = List<_StarSeed>.unmodifiable(
    List<_StarSeed>.generate(34, (i) {
      final s1 = math.sin(i * 12.9898 + 78.233) * 43758.5453;
      final s2 = MathHelper.fract(math.sin(i * 39.346 + 11.135) * 24634.6345);
      final s3 = MathHelper.fract(math.sin(i * 73.156 + 52.712) * 19283.4211);
      final layer = i % 3;
      return _StarSeed(
        x0: MathHelper.fract(s1),
        y0: s2,
        phase: s3 * math.pi * 2,
        layer: layer,
        radius: layer == 0 ? 1.15 : (layer == 1 ? 1.85 : 2.65),
        yCycles: layer == 0 ? 1 : (layer == 1 ? 2 : 3),
        xCycles: i % 2 == 0 ? 1 : -1,
        hueIdx: i % 3,
      );
    }),
  );

  // 复用 Path 实例，严格避免单帧绘制分配 List 或 Path 对象。
  final Path _ribbonPath = Path();
  final Path _ridgePath = Path();

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) {
      return;
    }

    final isDark = brightness == Brightness.dark;
    final t = (staticPhase ?? animation?.value ?? 0.25).clamp(0.0, 1.0);
    final isWorking = mascotState == SessionMascotState.working;

    switch (preset.effectStyle) {
      case DynamicEffectStyle.auroraSilk:
        _paintAuroraSilk(canvas, size, t, isDark: isDark, isWorking: isWorking);
      case DynamicEffectStyle.stardustDrift:
        _paintStardustDrift(
          canvas,
          size,
          t,
          isDark: isDark,
          isWorking: isWorking,
        );
      case DynamicEffectStyle.liquidCaustics:
        _paintLiquidCaustics(
          canvas,
          size,
          t,
          isDark: isDark,
          isWorking: isWorking,
        );
      case DynamicEffectStyle.kineticContours:
        _paintKineticContours(
          canvas,
          size,
          t,
          isDark: isDark,
          isWorking: isWorking,
        );
      case DynamicEffectStyle.liquidOrbs:
        _paintLiquidOrbs(canvas, size, t, isDark: isDark, isWorking: isWorking);
    }
  }

  /// 方案 B：微星尘浮游（34 颗 3 层景深微粒 + 独立呼吸闪烁 + 偶发细长流星）。
  void _paintStardustDrift(
    Canvas canvas,
    Size size,
    double t, {
    required bool isDark,
    required bool isWorking,
  }) {
    final palette = preset.paletteFor(isDark: isDark);
    final w = size.width;
    final h = size.height;
    final gain = intensityMultiplier * (isWorking ? 1.22 : 1.0);
    final phase = t * 2 * math.pi;

    final bgColors = isDark
        ? const [Color(0xFF0F1116), Color(0xFF131416), Color(0xFF10151C)]
        : const [Color(0xFFFAF8F3), Color(0xFFF6F5F0), Color(0xFFF1EFE8)];
    canvas.drawRect(
      Offset.zero & size,
      Paint()
        ..shader = ui.Gradient.linear(
          Offset.zero,
          Offset(w * 0.6, h),
          bgColors,
          const [0.0, 0.55, 1.0],
        ),
    );

    // 对角氛围微光
    _drawRadialOrb(
      canvas: canvas,
      center: Offset(w * palette.orbA.anchorX, h * palette.orbA.anchorY),
      radius: w * palette.orbA.radiusFactor,
      color: palette.orbA.colorStart,
      alpha: (palette.orbA.baseAlpha * gain).clamp(0.0, 1.0),
    );
    _drawRadialOrb(
      canvas: canvas,
      center: Offset(w * palette.orbB.anchorX, h * palette.orbB.anchorY),
      radius: w * palette.orbB.radiusFactor,
      color: palette.orbB.colorStart,
      alpha: (palette.orbB.baseAlpha * gain).clamp(0.0, 1.0),
    );

    final starPalette = isDark
        ? const [Color(0xFFE0F7FA), Color(0xFFF2F2EF), Color(0xFFA5B4FC)]
        : const [Color(0xFFB4762A), Color(0xFF187E7A), Color(0xFF786C5C)];
    final dotPaint = Paint();
    final sparklePaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.85
      ..strokeCap = StrokeCap.round;

    for (var i = 0; i < _stars.length; i++) {
      final s = _stars[i];
      final progY = MathHelper.fract(s.y0 - t * s.yCycles);
      final sway = math.sin(phase + s.phase) * 0.024;
      final progX = MathHelper.fract(s.x0 + t * s.xCycles + sway);
      final x = progX * w;
      final y = progY * h;
      final twinkle = 0.32 + 0.68 * (0.5 + 0.5 * math.sin(phase * 2 + s.phase));
      final baseA = isDark
          ? (s.layer == 2 ? 0.82 : (s.layer == 1 ? 0.58 : 0.36))
          : (s.layer == 2 ? 0.56 : (s.layer == 1 ? 0.42 : 0.28));
      final alpha = (baseA * twinkle * gain).clamp(0.0, 0.95);
      final color = starPalette[s.hueIdx];

      if (s.layer >= 1) {
        final hr = s.radius * (s.layer == 2 ? 4.8 : 3.4);
        final haloPaint = Paint()
          ..shader = ui.Gradient.radial(
            Offset(x, y),
            hr,
            [color.withValues(alpha: alpha * 0.55), color.withValues(alpha: 0)],
            const [0.0, 1.0],
          );
        canvas.drawCircle(Offset(x, y), hr, haloPaint);
      }

      dotPaint.color = color.withValues(alpha: alpha);
      canvas.drawCircle(Offset(x, y), s.radius, dotPaint);

      if (s.layer == 2 && twinkle > 0.78) {
        final len = s.radius * 3.4 * (twinkle - 0.55);
        sparklePaint.color = color.withValues(alpha: alpha * 0.55);
        canvas.drawLine(Offset(x - len, y), Offset(x + len, y), sparklePaint);
        canvas.drawLine(Offset(x, y - len), Offset(x, y + len), sparklePaint);
      }
    }

    // 偶发细长流星（落在 t=0.14..0.38 窗口，使 staticPhase=0.25 缩略图也能见到）
    if (t >= 0.14 && t <= 0.38) {
      final p = (t - 0.14) / 0.24;
      final ease = 1 - math.pow(1 - p, 2);
      final mx = w * (0.88 - ease * 0.62);
      final my = h * (0.14 + ease * 0.24);
      final sinP = math.sin(p * math.pi);
      final tail = 58.0 * sinP;
      if (tail > 1.0) {
        final end = Offset(mx + tail * 1.4, my - tail * 0.55);
        final mColor = palette.topAccent.color;
        final mAlpha = (0.75 * sinP * gain).clamp(0.0, 0.9);
        final meteorPaint = Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.5
          ..strokeCap = StrokeCap.round
          ..shader = ui.Gradient.linear(Offset(mx, my), end, [
            mColor.withValues(alpha: mAlpha),
            mColor.withValues(alpha: 0),
          ]);
        canvas.drawLine(Offset(mx, my), end, meteorPaint);
      }
    }
  }

  @override
  bool shouldRepaint(covariant DynamicGlowPainter oldDelegate) {
    return oldDelegate.preset.id != preset.id ||
        oldDelegate.brightness != brightness ||
        oldDelegate.intensityMultiplier != intensityMultiplier ||
        oldDelegate.mascotState != mascotState ||
        oldDelegate.animation != animation ||
        oldDelegate.staticPhase != staticPhase;
  }
}

abstract final class MathHelper {
  static double fract(double value) => value - value.floorToDouble();
}
