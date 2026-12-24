import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'token_usage_chart_scrub.dart';

/// 渐变面积 / 堆叠趋势图（⑥）：
/// - 保持 190dp 固定高度与平滑三次贝塞尔曲线；
/// - 轻点或长按 180ms 横向拖滑锁定竖向十字准星，不抢占纵向滚动且不再 1.5s 自动消失。
class TokenUsageTrendChart extends StatefulWidget {
  const TokenUsageTrendChart({
    super.key,
    required this.points,
    this.detailed = false,
    this.onSelectedPointChanged,
  });

  final List<TokenUsageTrendPointModel> points;
  final bool detailed;
  final ValueChanged<TokenUsageTrendPointModel?>? onSelectedPointChanged;

  @override
  State<TokenUsageTrendChart> createState() => _TokenUsageTrendChartState();
}

class _TokenUsageTrendChartState extends State<TokenUsageTrendChart> {
  int? _selectedIndex;

  @override
  void didUpdateWidget(covariant TokenUsageTrendChart oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!listEquals(oldWidget.points, widget.points) ||
        oldWidget.detailed != widget.detailed) {
      _setSelected(null, notify: true);
    }
  }

  void _setSelected(int? index, {bool notify = true}) {
    if (_selectedIndex == index) return;
    setState(() => _selectedIndex = index);
    if (notify) {
      final point =
          index != null && index >= 0 && index < widget.points.length
          ? widget.points[index]
          : null;
      widget.onSelectedPointChanged?.call(point);
    }
  }

  int _indexAt(double dx, double width) {
    if (widget.points.length <= 1 || width <= 0) return 0;
    return ((dx / width) * (widget.points.length - 1)).round().clamp(
      0,
      widget.points.length - 1,
    );
  }

  void _handleTap(double dx, double width) {
    if (widget.points.isEmpty) return;
    final idx = _indexAt(dx, width);
    HapticFeedback.selectionClick();
    _setSelected(_selectedIndex == idx ? null : idx);
  }

  void _handleScrub(double dx, double width, {required bool triggerHaptic}) {
    if (widget.points.isEmpty) return;
    final idx = _indexAt(dx, width);
    if (_selectedIndex != idx) {
      if (triggerHaptic) HapticFeedback.selectionClick();
      _setSelected(idx);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final disableAnim = AppMotion.isReduced(context);

    return RepaintBoundary(
      child: TweenAnimationBuilder<double>(
        key: ValueKey(widget.points.map((point) => point.tokens).join(',')),
        duration: disableAnim
            ? Duration.zero
            : const Duration(milliseconds: 240),
        tween: Tween(begin: 0, end: 1),
        builder: (context, progress, _) {
          return LayoutBuilder(
            builder: (context, constraints) {
              return ChartLongPressScrubber(
                onTapPosition: (pos) =>
                    _handleTap(pos.dx, constraints.maxWidth),
                onScrubStart: (pos) => _handleScrub(
                  pos.dx,
                  constraints.maxWidth,
                  triggerHaptic: true,
                ),
                onScrubUpdate: (pos) => _handleScrub(
                  pos.dx,
                  constraints.maxWidth,
                  triggerHaptic: false,
                ),
                child: Semantics(
                  label: context.tr('Token 消耗趋势'),
                  child: SizedBox(
                    height: 190,
                    width: double.infinity,
                    child: CustomPaint(
                      painter: _TokenTrendPainter(
                        points: widget.points,
                        detailed: widget.detailed,
                        selectedIndex: _selectedIndex,
                        progress: progress,
                        lineColor: tokens.primary,
                        cachedColor: tokens.success,
                        outputColor: tokens.warning,
                        gridColor: tokens.border,
                        textColor: tokens.textMuted,
                        surfaceColor: tokens.surface,
                        emptyLabel: context.tr('暂无趋势数据'),
                        textDirection: Directionality.of(context),
                        fontFamily: Theme.of(
                          context,
                        ).textTheme.bodyMedium?.fontFamily,
                      ),
                    ),
                  ),
                ),
              );
            },
          );
        },
      ),
    );
  }
}

/// 分享海报老 Gateway 无热力图时使用的微型 7 日趋势面积图。
class TokenUsageMiniTrendSpark extends StatelessWidget {
  const TokenUsageMiniTrendSpark({
    super.key,
    required this.points,
    required this.lineColor,
    this.height = 56,
  });

  final List<TokenUsageTrendPointModel> points;
  final Color lineColor;
  final double height;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: height,
      width: double.infinity,
      child: CustomPaint(
        painter: _MiniTrendSparkPainter(points: points, lineColor: lineColor),
      ),
    );
  }
}

Path _buildSmoothCurvePath(List<Offset> offsets) {
  final path = Path()..moveTo(offsets.first.dx, offsets.first.dy);
  if (offsets.length == 1) return path;
  if (offsets.length == 2) {
    path.lineTo(offsets.last.dx, offsets.last.dy);
    return path;
  }
  for (var i = 0; i < offsets.length - 1; i += 1) {
    final p0 = i > 0 ? offsets[i - 1] : offsets[i];
    final p1 = offsets[i];
    final p2 = offsets[i + 1];
    final p3 = i + 2 < offsets.length ? offsets[i + 2] : offsets[i + 1];
    final c1x = p1.dx + (p2.dx - p0.dx) / 6;
    final c1y = p1.dy + (p2.dy - p0.dy) / 6;
    final c2x = p2.dx - (p3.dx - p1.dx) / 6;
    final c2y = p2.dy - (p3.dy - p1.dy) / 6;
    path.cubicTo(c1x, c1y, c2x, c2y, p2.dx, p2.dy);
  }
  return path;
}

class _MiniTrendSparkPainter extends CustomPainter {
  const _MiniTrendSparkPainter({required this.points, required this.lineColor});

  final List<TokenUsageTrendPointModel> points;
  final Color lineColor;

  @override
  void paint(Canvas canvas, Size size) {
    if (points.isEmpty) return;
    final values = points.map((p) => p.tokens).toList(growable: false);
    final maxValue = math.max(1, values.reduce(math.max));
    final offsets = <Offset>[];
    for (var i = 0; i < values.length; i += 1) {
      final x = values.length == 1
          ? size.width / 2
          : size.width * i / (values.length - 1);
      final y = size.height - 6 - (values[i] / maxValue) * (size.height - 12);
      offsets.add(Offset(x, y));
    }
    final line = _buildSmoothCurvePath(offsets);
    final fill = Path.from(line)
      ..lineTo(offsets.last.dx, size.height)
      ..lineTo(offsets.first.dx, size.height)
      ..close();
    canvas.drawPath(
      fill,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            lineColor.withValues(alpha: 0.30),
            lineColor.withValues(alpha: 0.0),
          ],
        ).createShader(Offset.zero & size),
    );
    canvas.drawPath(
      line,
      Paint()
        ..color = lineColor
        ..strokeWidth = 2.0
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round,
    );
  }

  @override
  bool shouldRepaint(covariant _MiniTrendSparkPainter oldDelegate) =>
      !listEquals(oldDelegate.points, points) ||
      oldDelegate.lineColor != lineColor;
}

class _TokenTrendPainter extends CustomPainter {
  const _TokenTrendPainter({
    required this.points,
    required this.detailed,
    required this.selectedIndex,
    required this.progress,
    required this.lineColor,
    required this.cachedColor,
    required this.outputColor,
    required this.gridColor,
    required this.textColor,
    required this.surfaceColor,
    required this.emptyLabel,
    required this.textDirection,
    required this.fontFamily,
  });

  final List<TokenUsageTrendPointModel> points;
  final bool detailed;
  final int? selectedIndex;
  final double progress;
  final Color lineColor;
  final Color cachedColor;
  final Color outputColor;
  final Color gridColor;
  final Color textColor;
  final Color surfaceColor;
  final String emptyLabel;
  final TextDirection textDirection;
  final String? fontFamily;

  static const _chartTop = 18.0;
  static const _chartBottom = 26.0;
  static const _horizontalPadding = 8.0;

  @override
  void paint(Canvas canvas, Size size) {
    final chartHeight = size.height - _chartTop - _chartBottom;
    final chartWidth = size.width - _horizontalPadding * 2;
    final gridPaint = Paint()..color = gridColor.withValues(alpha: 0.36);
    for (var index = 0; index < 4; index += 1) {
      final y = _chartTop + chartHeight * index / 3;
      canvas.drawLine(
        Offset(_horizontalPadding, y),
        Offset(size.width - _horizontalPadding, y),
        gridPaint,
      );
    }
    if (points.isEmpty) {
      _drawCenteredText(canvas, size, emptyLabel);
      return;
    }

    final values = points.map((point) => point.tokens).toList(growable: false);
    final maxValue = math.max(1, values.reduce(math.max));
    final offsets = <Offset>[];
    for (var index = 0; index < values.length; index += 1) {
      final x = values.length == 1
          ? size.width / 2
          : _horizontalPadding + chartWidth * index / (values.length - 1);
      final normalized = (values[index] / maxValue) * progress;
      final y = _chartTop + chartHeight - normalized * (chartHeight - 6);
      offsets.add(Offset(x, y));
    }

    if (detailed) {
      _drawStackedBars(canvas, chartHeight, chartWidth, maxValue);
      if (selectedIndex != null &&
          selectedIndex! >= 0 &&
          selectedIndex! < offsets.length) {
        _drawCrosshairLine(canvas, chartHeight, offsets[selectedIndex!].dx);
      }
      _drawAxisLabels(canvas, size, points);
      return;
    }

    final line = _buildSmoothCurvePath(offsets);
    final fill = Path.from(line)
      ..lineTo(offsets.last.dx, _chartTop + chartHeight)
      ..lineTo(offsets.first.dx, _chartTop + chartHeight)
      ..close();
    final chartRect = Rect.fromLTWH(
      _horizontalPadding,
      _chartTop,
      chartWidth,
      chartHeight,
    );
    canvas.drawPath(
      fill,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            lineColor.withValues(alpha: 0.28),
            lineColor.withValues(alpha: 0.02),
          ],
        ).createShader(chartRect),
    );
    canvas.drawPath(
      line,
      Paint()
        ..color = lineColor
        ..strokeWidth = 2.4
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );

    _drawAxisLabels(canvas, size, points);

    final peakIndex = values.indexOf(maxValue);
    final highlightedIndex = selectedIndex ?? peakIndex;
    final focusOffset = offsets[highlightedIndex];
    if (selectedIndex != null) {
      _drawCrosshairLine(canvas, chartHeight, focusOffset.dx);
    }
    canvas.drawCircle(focusOffset, 5.5, Paint()..color = surfaceColor);
    canvas.drawCircle(focusOffset, 4.0, Paint()..color = lineColor);
  }

  void _drawCrosshairLine(Canvas canvas, double chartHeight, double x) {
    canvas.drawLine(
      Offset(x, _chartTop),
      Offset(x, _chartTop + chartHeight),
      Paint()
        ..color = lineColor.withValues(alpha: 0.45)
        ..strokeWidth = 1.2,
    );
  }

  void _drawStackedBars(
    Canvas canvas,
    double chartHeight,
    double chartWidth,
    int maxValue,
  ) {
    final barWidth = math.min(
      18.0,
      chartWidth / math.max(1, points.length) * 0.62,
    );
    for (var index = 0; index < points.length; index += 1) {
      final point = points[index];
      final x = points.length == 1
          ? chartWidth / 2 + _horizontalPadding
          : _horizontalPadding + chartWidth * index / (points.length - 1);
      final dimmed = selectedIndex != null && selectedIndex != index;
      final alpha = dimmed ? 0.42 : 1.0;
      var bottom = _chartTop + chartHeight;
      final segments = [
        (math.max(0, point.inputTokens - point.cachedInputTokens), lineColor),
        (point.cachedInputTokens, cachedColor),
        (point.outputTokens, outputColor),
      ];
      for (final segment in segments) {
        final height = segment.$1 / maxValue * (chartHeight - 6) * progress;
        if (height <= 0) continue;
        canvas.drawRect(
          Rect.fromLTWH(x - barWidth / 2, bottom - height, barWidth, height),
          Paint()..color = segment.$2.withValues(alpha: alpha),
        );
        bottom -= height;
      }
    }
  }

  void _drawAxisLabels(
    Canvas canvas,
    Size size,
    List<TokenUsageTrendPointModel> values,
  ) {
    final indices = values.length <= 3
        ? List.generate(values.length, (index) => index)
        : [0, (values.length - 1) ~/ 2, values.length - 1];
    for (final index in indices) {
      final painter = _textPainter(values[index].label, 11, textColor);
      final x = values.length == 1
          ? (size.width - painter.width) / 2
          : _horizontalPadding +
                (size.width - _horizontalPadding * 2) *
                    index /
                    (values.length - 1) -
                painter.width / 2;
      painter.paint(
        canvas,
        Offset(x.clamp(0, size.width - painter.width), size.height - 20),
      );
    }
  }

  void _drawCenteredText(Canvas canvas, Size size, String value) {
    final painter = _textPainter(value, 13, textColor);
    painter.paint(
      canvas,
      Offset(
        (size.width - painter.width) / 2,
        (size.height - painter.height) / 2,
      ),
    );
  }

  TextPainter _textPainter(
    String text,
    double fontSize,
    Color color, [
    FontWeight fontWeight = FontWeight.w400,
  ]) {
    return TextPainter(
      text: TextSpan(
        text: text,
        style: TextStyle(
          fontFamily: fontFamily,
          fontSize: fontSize,
          color: color,
          fontWeight: fontWeight,
          fontFeatures: const [FontFeature.tabularFigures()],
        ),
      ),
      textDirection: textDirection,
      maxLines: 1,
    )..layout();
  }

  @override
  bool shouldRepaint(covariant _TokenTrendPainter oldDelegate) {
    return !listEquals(oldDelegate.points, points) ||
        oldDelegate.selectedIndex != selectedIndex ||
        oldDelegate.detailed != detailed ||
        oldDelegate.progress != progress ||
        oldDelegate.lineColor != lineColor ||
        oldDelegate.cachedColor != cachedColor ||
        oldDelegate.outputColor != outputColor ||
        oldDelegate.gridColor != gridColor ||
        oldDelegate.surfaceColor != surfaceColor ||
        oldDelegate.emptyLabel != emptyLabel ||
        oldDelegate.textDirection != textDirection ||
        oldDelegate.fontFamily != fontFamily;
  }
}
