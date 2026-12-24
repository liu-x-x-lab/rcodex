import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'desktop_tokens.dart';

@immutable
final class DesktopChartPoint {
  const DesktopChartPoint({
    required this.label,
    required this.value,
    this.secondaryValue,
  });

  final String label;
  final double value;
  final double? secondaryValue;
}

/// 轻量折线/面积趋势图，不依赖第三方图表库。
///
/// 调用方应传入有界数据（建议不超过 240 个点）；组件会丢弃 NaN 和无穷值，
/// 避免异常 Gateway 数据污染 Canvas 或造成无界绘制开销。
final class DesktopTrendChart extends StatelessWidget {
  const DesktopTrendChart({
    super.key,
    required this.points,
    this.height = 180,
    this.showGrid = true,
    this.showLabels = true,
    this.fill = true,
    this.onPointTap,
    this.emptyLabel = '暂无趋势数据',
    this.color,
    this.secondaryColor,
  });

  final List<DesktopChartPoint> points;
  final double height;
  final bool showGrid;
  final bool showLabels;
  final bool fill;
  final ValueChanged<int>? onPointTap;
  final String emptyLabel;
  final Color? color;
  final Color? secondaryColor;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final safePoints = points
        .where(
          (point) =>
              point.value.isFinite &&
              (point.secondaryValue == null || point.secondaryValue!.isFinite),
        )
        .take(240)
        .toList(growable: false);
    if (safePoints.length < 2) {
      return SizedBox(
        height: height,
        child: Center(
          child: Text(
            emptyLabel,
            style: TextStyle(color: tokens.textMuted, fontSize: 12),
          ),
        ),
      );
    }
    return SizedBox(
      height: height,
      child: CustomPaint(
        painter: _DesktopTrendPainter(
          points: safePoints,
          gridColor: tokens.border,
          labelColor: tokens.textMuted,
          color: color ?? tokens.primary,
          secondaryColor: secondaryColor ?? tokens.brandDot,
          showGrid: showGrid,
          showLabels: showLabels,
          fill: fill,
        ),
        child: _DesktopChartHitTarget(
          pointCount: safePoints.length,
          onPointTap: onPointTap,
        ),
      ),
    );
  }
}

final class _DesktopChartHitTarget extends StatelessWidget {
  const _DesktopChartHitTarget({required this.pointCount, this.onPointTap});

  final int pointCount;
  final ValueChanged<int>? onPointTap;

  @override
  Widget build(BuildContext context) {
    if (onPointTap == null) return const SizedBox.expand();
    return LayoutBuilder(
      builder: (context, constraints) => GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTapUp: (details) {
          final width = constraints.maxWidth;
          if (width <= 0 || pointCount < 2) return;
          final normalized = (details.localPosition.dx / width).clamp(0.0, 1.0);
          onPointTap!((normalized * (pointCount - 1)).round());
        },
      ),
    );
  }
}

final class _DesktopTrendPainter extends CustomPainter {
  _DesktopTrendPainter({
    required this.points,
    required this.gridColor,
    required this.labelColor,
    required this.color,
    required this.secondaryColor,
    required this.showGrid,
    required this.showLabels,
    required this.fill,
  });

  final List<DesktopChartPoint> points;
  final Color gridColor;
  final Color labelColor;
  final Color color;
  final Color secondaryColor;
  final bool showGrid;
  final bool showLabels;
  final bool fill;

  @override
  void paint(Canvas canvas, Size size) {
    const labelHeight = 20.0;
    final chartRect = Rect.fromLTWH(
      8,
      8,
      math.max(0, size.width - 16),
      math.max(0, size.height - labelHeight - 12),
    );
    if (chartRect.width <= 0 || chartRect.height <= 0) return;

    final values = <double>[
      for (final point in points) point.value,
      for (final point in points)
        if (point.secondaryValue != null) point.secondaryValue!,
    ];
    final minimum = values.reduce(math.min);
    final maximum = values.reduce(math.max);
    final range = math.max(1, maximum - minimum);

    final gridPaint = Paint()
      ..color = gridColor
      ..strokeWidth = 1;
    if (showGrid) {
      for (var rowIndex = 0; rowIndex < 4; rowIndex++) {
        final y = chartRect.top + chartRect.height * rowIndex / 3;
        canvas.drawLine(
          Offset(chartRect.left, y),
          Offset(chartRect.right, y),
          gridPaint,
        );
      }
    }

    Path pathFor(double Function(DesktopChartPoint) readValue) {
      final path = Path();
      for (var pointIndex = 0; pointIndex < points.length; pointIndex++) {
        final value = readValue(points[pointIndex]);
        final x = points.length == 1
            ? chartRect.left
            : chartRect.left +
                  chartRect.width * pointIndex / (points.length - 1);
        final y =
            chartRect.bottom -
            ((value - minimum) / range).clamp(0.0, 1.0) * chartRect.height;
        if (pointIndex == 0) {
          path.moveTo(x, y);
        } else {
          path.lineTo(x, y);
        }
      }
      return path;
    }

    void drawSeries(Path path, Color seriesColor, {bool drawFill = false}) {
      if (drawFill) {
        final fillPath = Path.from(path)
          ..lineTo(chartRect.right, chartRect.bottom)
          ..lineTo(chartRect.left, chartRect.bottom)
          ..close();
        canvas.drawPath(
          fillPath,
          Paint()
            ..shader = LinearGradient(
              colors: [
                seriesColor.withValues(alpha: 0.22),
                seriesColor.withValues(alpha: 0.01),
              ],
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
            ).createShader(chartRect),
        );
      }
      canvas.drawPath(
        path,
        Paint()
          ..color = seriesColor
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
    }

    drawSeries(pathFor((point) => point.value), color, drawFill: fill);
    if (points.any((point) => point.secondaryValue != null)) {
      drawSeries(
        pathFor((point) => point.secondaryValue ?? point.value),
        secondaryColor,
      );
    }

    if (!showLabels) return;
    final textPainter = TextPainter(textDirection: TextDirection.ltr);
    final labelIndexes = <int>{0, points.length - 1};
    if (points.length > 4) labelIndexes.add(points.length ~/ 2);
    for (final pointIndex in labelIndexes) {
      final label = points[pointIndex].label;
      textPainter.text = TextSpan(
        text: label,
        style: TextStyle(color: labelColor, fontSize: 10),
      );
      textPainter.layout(maxWidth: 100);
      final rawX = points.length == 1
          ? chartRect.left
          : chartRect.left + chartRect.width * pointIndex / (points.length - 1);
      final x = (rawX - textPainter.width / 2)
          .clamp(0.0, size.width - textPainter.width)
          .toDouble();
      textPainter.paint(canvas, Offset(x, chartRect.bottom + 6));
    }
  }

  @override
  bool shouldRepaint(covariant _DesktopTrendPainter oldDelegate) =>
      oldDelegate.points != points ||
      oldDelegate.gridColor != gridColor ||
      oldDelegate.labelColor != labelColor ||
      oldDelegate.color != color ||
      oldDelegate.secondaryColor != secondaryColor ||
      oldDelegate.showGrid != showGrid ||
      oldDelegate.showLabels != showLabels ||
      oldDelegate.fill != fill;
}
