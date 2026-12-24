part of 'dynamic_glow_effects_painter.dart';

extension _Orbs on DynamicGlowPainter {
  /// 旧版 3 套流光升级：主光团锚点上移至 y=0.68~0.86、周期提速至 8.5s 并叠加极光高光带。
  void _paintLiquidOrbs(
    Canvas canvas,
    Size size,
    double t, {
    required bool isDark,
    required bool isWorking,
  }) {
    final palette = preset.paletteFor(isDark: isDark);
    final w = size.width;
    final h = size.height;
    final maxDim = math.max(w, h);
    final phase = t * 2 * math.pi;
    final workingGain = isWorking ? 1.16 : 1.0;
    final workingLift = isWorking ? -0.04 * h : 0.0;

    canvas.drawRect(
      Offset.zero & size,
      Paint()..color = palette.backgroundColor,
    );

    final top = palette.topAccent;
    final topAlpha = (top.baseAlpha * intensityMultiplier).clamp(0.0, 1.0);
    if (topAlpha > 0) {
      _drawRadialOrb(
        canvas: canvas,
        center: Offset(w * top.anchorX, h * top.anchorY),
        radius: top.radiusFactor * maxDim,
        color: top.color,
        alpha: topAlpha,
      );
    }

    final orbs = [palette.orbA, palette.orbB, palette.orbC];
    for (var i = 0; i < orbs.length; i++) {
      final orb = orbs[i];
      final double dx;
      final double dy;
      if (i == 0) {
        dx = math.sin(phase) * w * 0.14;
        dy = math.cos(phase) * h * 0.055;
      } else if (i == 1) {
        dx = math.cos(phase + 1.4) * w * 0.15;
        dy = math.sin(phase + 0.7) * h * 0.06;
      } else {
        dx = math.sin(phase * 2 + 2.2) * w * 0.17;
        dy = math.cos(phase * 2) * h * 0.045;
      }

      final breath = 0.90 + 0.14 * (0.5 + 0.5 * math.sin(phase + i * 1.6));
      final colorT = 0.5 + 0.5 * math.sin(phase + i * 1.9);
      final shiftedColor = Color.lerp(orb.colorStart, orb.colorEnd, colorT)!;
      final alpha = (orb.baseAlpha * intensityMultiplier * breath * workingGain)
          .clamp(0.0, 1.0);

      _drawRadialOrb(
        canvas: canvas,
        center: Offset(
          w * orb.anchorX + dx,
          h * orb.anchorY + dy + workingLift,
        ),
        radius: orb.radiusFactor * maxDim * (0.96 + 0.05 * breath),
        color: shiftedColor,
        alpha: alpha,
      );
    }

    // 叠加一层轻盈极光高光脊线，赋予旧版光晕立即可见的流动方向感
    const steps = 28;
    _ridgePath.reset();
    for (var i = 0; i <= steps; i++) {
      final u = i / steps;
      final x = -w * 0.06 + u * w * 1.12;
      final y =
          h * 0.58 +
          math.sin(u * math.pi * 1.6 + phase) * h * 0.06 +
          math.cos(u * math.pi * 2.8 - phase) * h * 0.02 +
          (u - 0.5) * h * -0.10 +
          workingLift;
      if (i == 0) {
        _ridgePath.moveTo(x, y);
      } else {
        _ridgePath.lineTo(x, y);
      }
    }
    final ridgeShift = (math.sin(phase) * 0.25 + 0.5).clamp(0.15, 0.85);
    final ridgeColor = Color.lerp(
      palette.orbC.colorStart,
      palette.orbA.colorStart,
      0.5 + 0.5 * math.sin(phase),
    )!;
    final ridgeAlpha =
        ((isDark ? 0.34 : 0.22) * intensityMultiplier * workingGain).clamp(
          0.0,
          0.72,
        );
    final ridgePaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = isDark ? 2.0 : 1.7
      ..strokeCap = StrokeCap.round
      ..shader = ui.Gradient.linear(
        Offset.zero,
        Offset(w, 0),
        [
          ridgeColor.withValues(alpha: 0),
          ridgeColor.withValues(alpha: ridgeAlpha * 0.35),
          ridgeColor.withValues(alpha: ridgeAlpha),
          ridgeColor.withValues(alpha: ridgeAlpha * 0.35),
          ridgeColor.withValues(alpha: 0),
        ],
        [
          0.0,
          (ridgeShift - 0.22).clamp(0.04, 0.96),
          ridgeShift,
          (ridgeShift + 0.22).clamp(0.04, 0.96),
          1.0,
        ],
      );
    canvas.drawPath(_ridgePath, ridgePaint);
  }

  /// 方案 A：流动极光丝带（3 条多层波浪绸带 + 折光高光脊线，零模糊滤镜）。
  void _paintAuroraSilk(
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

    final yBases = isDark ? const [0.28, 0.56, 0.78] : const [0.26, 0.55, 0.78];
    final amps = isDark
        ? const [0.085, 0.095, 0.075]
        : const [0.080, 0.090, 0.072];
    const freqs = [1.5, 1.3, 1.8];
    const speedCycles = [1, -1, 1];
    final thicks = isDark ? const [0.20, 0.24, 0.19] : const [0.22, 0.24, 0.20];
    final orbs = [palette.orbA, palette.orbB, palette.orbC];
    final ridgeTint = palette.topAccent.color;
    const steps = 28;

    for (var idx = 0; idx < 3; idx++) {
      final orb = orbs[idx];
      final p = phase * speedCycles[idx] + idx * 1.9;
      final yBase = yBases[idx];
      final amp = amps[idx];
      final freq = freqs[idx];
      final thick = thicks[idx];

      // 通过双层渐变丝带（宽柔外层 + 亮芯内层）替代高斯模糊滤镜，保证零 saveLayer 开销
      for (var pass = 0; pass < 2; pass++) {
        final thickFactor = pass == 0 ? 1.28 : 0.68;
        final alphaScale = pass == 0 ? 0.42 : 0.68;
        _ribbonPath.reset();
        _ridgePath.reset();

        for (var i = 0; i <= steps; i++) {
          final u = i / steps;
          final x = -w * 0.08 + u * w * 1.16;
          final wave =
              math.sin(u * math.pi * freq + p) * h * amp +
              math.cos(u * math.pi * (freq * 1.7) - p) * h * (amp * 0.35);
          final tilt = (u - 0.5) * h * (idx == 1 ? -0.18 : 0.15);
          final cy = h * yBase + wave + tilt;
          final halfH =
              h *
              thick *
              thickFactor *
              (0.42 + 0.26 * math.sin(u * math.pi + p));
          if (i == 0) {
            _ribbonPath.moveTo(x, cy - halfH);
            _ridgePath.moveTo(x, cy);
          } else {
            _ribbonPath.lineTo(x, cy - halfH);
            _ridgePath.lineTo(x, cy);
          }
        }
        for (var i = steps; i >= 0; i--) {
          final u = i / steps;
          final x = -w * 0.08 + u * w * 1.16;
          final wave =
              math.sin(u * math.pi * freq + p) * h * amp +
              math.cos(u * math.pi * (freq * 1.7) - p) * h * (amp * 0.35);
          final tilt = (u - 0.5) * h * (idx == 1 ? -0.18 : 0.15);
          final cy = h * yBase + wave + tilt;
          final halfH =
              h *
              thick *
              thickFactor *
              (0.42 + 0.26 * math.sin(u * math.pi + p));
          _ribbonPath.lineTo(x, cy + halfH);
        }
        _ribbonPath.close();

        final alpha = (orb.baseAlpha * alphaScale * gain).clamp(0.0, 0.85);
        final ribbonPaint = Paint()
          ..shader = ui.Gradient.linear(
            Offset(0, h * (yBase - 0.24)),
            Offset(w, h * (yBase + 0.24)),
            [
              orb.colorStart.withValues(alpha: 0),
              orb.colorStart.withValues(alpha: alpha),
              orb.colorEnd.withValues(alpha: alpha * 0.92),
              orb.colorEnd.withValues(alpha: 0),
            ],
            const [0.0, 0.28, 0.66, 1.0],
          );
        canvas.drawPath(_ribbonPath, ribbonPaint);
      }

      // 沿波浪路径游走的高光折光脊线
      final ridgeShift = (math.sin(p) * 0.25 + 0.5).clamp(0.15, 0.85);
      final ridgeAlpha = ((isDark ? 0.42 : 0.24) * gain).clamp(0.0, 0.75);
      final activeRidgeColor = Color.lerp(orb.colorEnd, ridgeTint, 0.55)!;
      final ridgePaint = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = isDark ? 2.2 : 1.8
        ..strokeCap = StrokeCap.round
        ..shader = ui.Gradient.linear(
          Offset.zero,
          Offset(w, 0),
          [
            activeRidgeColor.withValues(alpha: 0),
            activeRidgeColor.withValues(alpha: ridgeAlpha * 0.35),
            activeRidgeColor.withValues(alpha: ridgeAlpha),
            activeRidgeColor.withValues(alpha: ridgeAlpha * 0.35),
            activeRidgeColor.withValues(alpha: 0),
          ],
          [
            0.0,
            (ridgeShift - 0.22).clamp(0.04, 0.96),
            ridgeShift,
            (ridgeShift + 0.22).clamp(0.04, 0.96),
            1.0,
          ],
        );
      canvas.drawPath(_ridgePath, ridgePaint);
    }
  }

  void _drawRadialOrb({
    required Canvas canvas,
    required Offset center,
    required double radius,
    required Color color,
    required double alpha,
  }) {
    if (radius <= 0 || alpha <= 0) {
      return;
    }
    final rect = Rect.fromCircle(center: center, radius: radius);
    final shader = RadialGradient(
      colors: [
        color.withValues(alpha: alpha),
        color.withValues(alpha: alpha * 0.56),
        color.withValues(alpha: alpha * 0.18),
        color.withValues(alpha: 0.0),
      ],
      stops: DynamicGlowPainter._stops,
    ).createShader(rect);
    canvas.drawCircle(center, radius, Paint()..shader = shader);
  }
}
