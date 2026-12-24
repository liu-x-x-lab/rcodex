part of 'dynamic_glow_effects_painter.dart';

extension _Patterns on DynamicGlowPainter {
  /// 方案 C：流体光斑折射（4 组旋转拉伸液态椭圆光斑 + 2 条水波焦散折射丝线）。
  void _paintLiquidCaustics(
    Canvas canvas,
    Size size,
    double t, {
    required bool isDark,
    required bool isWorking,
  }) {
    final palette = preset.paletteFor(isDark: isDark);
    final w = size.width;
    final h = size.height;
    final gain = intensityMultiplier * (isWorking ? 1.18 : 1.0);
    final phase = t * 2 * math.pi;

    canvas.drawRect(
      Offset.zero & size,
      Paint()..color = palette.backgroundColor,
    );

    final blobs = [
      (
        cx: palette.orbA.anchorX,
        cy: palette.orbA.anchorY,
        rx: palette.orbA.radiusFactor,
        ry: palette.orbA.radiusFactor * 0.64,
        ox: 0.24,
        oy: 0.14,
        sp: 1,
        color: palette.orbA.colorStart,
        alpha: palette.orbA.baseAlpha,
      ),
      (
        cx: palette.orbB.anchorX,
        cy: palette.orbB.anchorY,
        rx: palette.orbB.radiusFactor,
        ry: palette.orbB.radiusFactor * 0.72,
        ox: 0.22,
        oy: 0.16,
        sp: -1,
        color: palette.orbB.colorStart,
        alpha: palette.orbB.baseAlpha,
      ),
      (
        cx: palette.orbC.anchorX,
        cy: palette.orbC.anchorY,
        rx: palette.orbC.radiusFactor,
        ry: palette.orbC.radiusFactor * 0.58,
        ox: 0.26,
        oy: 0.12,
        sp: 2,
        color: palette.orbC.colorStart,
        alpha: palette.orbC.baseAlpha,
      ),
      (
        cx: palette.topAccent.anchorX,
        cy: palette.topAccent.anchorY,
        rx: palette.topAccent.radiusFactor,
        ry: palette.topAccent.radiusFactor * 0.70,
        ox: 0.18,
        oy: 0.14,
        sp: 1,
        color: palette.topAccent.color,
        alpha: palette.topAccent.baseAlpha,
      ),
    ];

    for (var i = 0; i < blobs.length; i++) {
      final b = blobs[i];
      final p = phase * b.sp + i * 1.7;
      final x = w * (b.cx + math.sin(p) * b.ox);
      final y = h * (b.cy + math.cos(p) * b.oy);
      final rot = p * 0.5;
      final sx = w * b.rx * (0.92 + 0.14 * math.sin(p));
      final sy = w * b.ry * (0.92 + 0.14 * math.cos(p));
      final a = (b.alpha * gain).clamp(0.0, 0.85);
      if (sx <= 0 || sy <= 0 || a <= 0) continue;

      canvas.save();
      canvas.translate(x, y);
      canvas.rotate(rot);
      canvas.scale(1.0, sy / sx);
      final blobPaint = Paint()
        ..shader = ui.Gradient.radial(Offset.zero, sx, [
          b.color.withValues(alpha: a),
          b.color.withValues(alpha: a * 0.42),
          b.color.withValues(alpha: 0),
        ], DynamicGlowPainter._causticStops);
      canvas.drawCircle(Offset.zero, sx, blobPaint);
      canvas.restore();
    }

    // 2 条水波焦散折射丝线
    final filamentColor = isDark
        ? const Color(0xFFBAE6FD)
        : const Color(0xFFFFFFFF);
    final fa = ((isDark ? 0.28 : 0.58) * gain).clamp(0.0, 0.70);
    const steps = 32;
    for (var k = 0; k < 2; k++) {
      _ridgePath.reset();
      final yOff = h * (k == 0 ? 0.38 : 0.66);
      final dir = k == 0 ? 1 : -1;
      for (var i = 0; i <= steps; i++) {
        final u = i / steps;
        final x = u * w;
        final y =
            yOff +
            math.sin(u * math.pi * 2.2 + phase * dir + k * 2) * h * 0.085 +
            math.cos(u * math.pi * 3.6 - phase) * h * 0.025;
        if (i == 0) {
          _ridgePath.moveTo(x, y);
        } else {
          _ridgePath.lineTo(x, y);
        }
      }
      final fPaint = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = isDark ? 1.5 : 2.0
        ..strokeCap = StrokeCap.round
        ..shader = ui.Gradient.linear(
          Offset.zero,
          Offset(w, 0),
          [
            filamentColor.withValues(alpha: 0),
            filamentColor.withValues(alpha: fa),
            filamentColor.withValues(alpha: fa * 0.8),
            filamentColor.withValues(alpha: 0),
          ],
          const [0.0, 0.35, 0.65, 1.0],
        );
      canvas.drawPath(_ridgePath, fPaint);
    }
  }

  /// 方案 D：脉冲等高光波（2 组对角渐扩等高环 + 沿环扫掠流光弧段，零色块干扰）。
  void _paintKineticContours(
    Canvas canvas,
    Size size,
    double t, {
    required bool isDark,
    required bool isWorking,
  }) {
    final palette = preset.paletteFor(isDark: isDark);
    final w = size.width;
    final h = size.height;
    final gain = intensityMultiplier * (isWorking ? 1.24 : 1.0);
    final phase = t * 2 * math.pi;

    canvas.drawRect(
      Offset.zero & size,
      Paint()..color = palette.backgroundColor,
    );

    _drawRadialOrb(
      canvas: canvas,
      center: Offset(w * 0.96, h * 0.12),
      radius: w * 0.85,
      color: palette.orbA.colorStart,
      alpha: (palette.orbA.baseAlpha * gain).clamp(0.0, 1.0),
    );
    _drawRadialOrb(
      canvas: canvas,
      center: Offset(w * 0.04, h * 0.84),
      radius: w * 0.82,
      color: palette.orbB.colorStart,
      alpha: (palette.orbB.baseAlpha * gain).clamp(0.0, 1.0),
    );

    final origins = [
      (
        cx: w * palette.orbA.anchorX,
        cy: h * palette.orbA.anchorY,
        color: palette.orbC.colorStart,
        dir: 1,
      ),
      (
        cx: w * palette.orbB.anchorX,
        cy: h * palette.orbB.anchorY,
        color: palette.orbC.colorEnd,
        dir: -1,
      ),
    ];

    const ringCount = 6;
    final maxR = math.max(w, h) * 0.62;
    final ringPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.0;
    final arcPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.0
      ..strokeCap = StrokeCap.round;

    for (var oi = 0; oi < origins.length; oi++) {
      final o = origins[oi];
      final center = Offset(o.cx, o.cy);
      for (var i = 0; i < ringCount; i++) {
        final cycle = MathHelper.fract((i / ringCount) + t);
        final r = 42.0 + cycle * maxR;
        final fade = math.sin(cycle * math.pi);
        final baseAlpha = ((isDark ? 0.18 : 0.16) * fade * gain).clamp(
          0.0,
          0.9,
        );
        ringPaint.color = o.color.withValues(alpha: baseAlpha);
        canvas.drawCircle(center, r, ringPaint);

        final startAng = phase * o.dir + oi * 2.1 + i * 1.1;
        const arcSpan = 0.55;
        final arcAlpha = ((isDark ? 0.72 : 0.56) * fade * gain).clamp(
          0.0,
          0.92,
        );
        arcPaint.color = o.color.withValues(alpha: arcAlpha);
        canvas.drawArc(
          Rect.fromCircle(center: center, radius: r),
          startAng,
          arcSpan,
          false,
          arcPaint,
        );
      }
    }
  }
}
