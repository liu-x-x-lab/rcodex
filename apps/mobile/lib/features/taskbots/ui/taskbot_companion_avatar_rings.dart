import 'dart:math' as math;

import 'package:flutter/material.dart';

/// 主动巡检态青色单波雷达外扩环。
class TaskBotRadarPulseRing extends StatelessWidget {
  const TaskBotRadarPulseRing({
    super.key,
    required this.size,
    required this.progress,
    required this.color,
  });

  final double size;
  final double progress;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final scale = 1.0 + 0.36 * progress;
    final opacity = (1.0 - progress) * 0.55;
    return IgnorePointer(
      child: Transform.scale(
        scale: scale,
        child: Container(
          width: size,
          height: size,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(
              color: color.withValues(alpha: opacity),
              width: 1.8,
            ),
          ),
        ),
      ),
    );
  }
}

/// 工作流光 / 预热起弧旋转能量环。
class TaskBotSpinningArcRing extends StatelessWidget {
  const TaskBotSpinningArcRing({
    super.key,
    required this.size,
    required this.progress,
    required this.startColor,
    required this.endColor,
    required this.strokeWidth,
  });

  final double size;
  final double progress;
  final Color startColor;
  final Color endColor;
  final double strokeWidth;

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Transform.rotate(
        angle: progress * math.pi * 2,
        child: CustomPaint(
          size: Size.square(size),
          painter: _ArcRingPainter(
            startColor: startColor,
            endColor: endColor,
            strokeWidth: strokeWidth,
          ),
        ),
      ),
    );
  }
}

class _ArcRingPainter extends CustomPainter {
  const _ArcRingPainter({
    required this.startColor,
    required this.endColor,
    required this.strokeWidth,
  });

  final Color startColor;
  final Color endColor;
  final double strokeWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round
      ..shader = SweepGradient(
        colors: [
          Colors.transparent,
          startColor.withValues(alpha: 0.72),
          endColor,
          Colors.transparent,
        ],
        stops: const [0.0, 0.35, 0.62, 0.88],
      ).createShader(rect);
    canvas.drawOval(rect.deflate(strokeWidth), paint);
  }

  @override
  bool shouldRepaint(covariant _ArcRingPainter oldDelegate) =>
      oldDelegate.startColor != startColor ||
      oldDelegate.endColor != endColor ||
      oldDelegate.strokeWidth != strokeWidth;
}

/// 长按 400ms 换头像蓄力细圆弧。
class TaskBotLongPressChargeRing extends StatelessWidget {
  const TaskBotLongPressChargeRing({
    super.key,
    required this.size,
    required this.progress,
    required this.startColor,
    required this.endColor,
  });

  final double size;
  final double progress;
  final Color startColor;
  final Color endColor;

  @override
  Widget build(BuildContext context) => IgnorePointer(
    child: CustomPaint(
      size: Size.square(size),
      painter: _ChargeArcPainter(
        progress: progress,
        color: Color.lerp(startColor, endColor, progress) ?? endColor,
      ),
    ),
  );
}

class _ChargeArcPainter extends CustomPainter {
  const _ChargeArcPainter({required this.progress, required this.color});

  final double progress;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = (Offset.zero & size).deflate(2.0);
    canvas.drawArc(
      rect,
      -math.pi / 2,
      math.pi * 2 * progress,
      false,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.6
        ..strokeCap = StrokeCap.round
        ..color = color,
    );
  }

  @override
  bool shouldRepaint(covariant _ChargeArcPainter oldDelegate) =>
      oldDelegate.progress != progress || oldDelegate.color != color;
}

/// 完工庆祝 45° 翡翠斜扫光。
class TaskBotSweepLightOverlay extends StatelessWidget {
  const TaskBotSweepLightOverlay({
    super.key,
    required this.progress,
    required this.color,
  });

  final double progress;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: LayoutBuilder(
        builder: (context, constraints) {
          final w = constraints.maxWidth;
          final dx = -w * 1.1 + progress * w * 2.4;
          return Transform.translate(
            offset: Offset(dx, 0),
            child: Transform.rotate(
              angle: 0.42,
              child: Container(
                width: w * 0.46,
                height: constraints.maxHeight * 1.8,
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    colors: [
                      Colors.transparent,
                      color.withValues(alpha: (1 - progress).clamp(0.0, 0.85)),
                      Colors.transparent,
                    ],
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
