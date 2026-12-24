import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_theme_tokens.dart';
import 'settings_surface.dart';
import 'token_usage_chart_scrub.dart';
import 'token_usage_drawer_summary.dart';

/// 24H 昼夜节律波形卡（④，0-23 时柱状图 + 轻点/180ms 长按拖滑 + 顶栏固定读数槽）
class TokenUsageRhythmCard extends StatefulWidget {
  const TokenUsageRhythmCard({super.key, required this.rhythm});

  final TokenUsageHourlyRhythmModel rhythm;

  @override
  State<TokenUsageRhythmCard> createState() => _TokenUsageRhythmCardState();
}

class _TokenUsageRhythmCardState extends State<TokenUsageRhythmCard> {
  int? _selectedHour;

  @override
  void didUpdateWidget(covariant TokenUsageRhythmCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.rhythm != widget.rhythm) {
      _selectedHour = null;
    }
  }

  List<TokenUsageHourlyBucketModel> _normalizedBuckets() {
    final map = <int, TokenUsageHourlyBucketModel>{
      for (final b in widget.rhythm.buckets) b.hour: b,
    };
    return List<TokenUsageHourlyBucketModel>.generate(
      24,
      (h) =>
          map[h] ??
          TokenUsageHourlyBucketModel(hour: h, tokens: 0, sharePercent: 0),
      growable: false,
    );
  }

  int _hourFromX(double dx, double width) {
    if (width <= 0) return 0;
    return ((dx / width) * 24).floor().clamp(0, 23);
  }

  void _toggleTap(double dx, double width) {
    final hour = _hourFromX(dx, width);
    HapticFeedback.selectionClick();
    setState(() {
      _selectedHour = _selectedHour == hour ? null : hour;
    });
  }

  void _scrubTo(double dx, double width, {required bool triggerHaptic}) {
    final hour = _hourFromX(dx, width);
    if (_selectedHour != hour) {
      if (triggerHaptic) HapticFeedback.selectionClick();
      setState(() => _selectedHour = hour);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final buckets = _normalizedBuckets();
    final totalTokens = buckets.fold<int>(0, (sum, b) => sum + b.tokens);
    final selectedBucket = _selectedHour != null
        ? buckets[_selectedHour!]
        : null;
    final readout = _buildReadout(context, selectedBucket, totalTokens);

    return SettingsSurface(
      key: const ValueKey('token-usage-rhythm-card'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 12),
      child: GestureDetector(
        behavior: HitTestBehavior.translucent,
        onTap: _selectedHour == null
            ? null
            : () => setState(() => _selectedHour = null),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Text(
                  context.tr('24H 昼夜节律'),
                  style: textTheme.titleSmall?.copyWith(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: tokens.textPrimary,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    readout,
                    key: const ValueKey('token-usage-rhythm-readout'),
                    textAlign: TextAlign.end,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.labelSmall?.copyWith(
                      fontSize: 11.5,
                      fontWeight: selectedBucket != null
                          ? FontWeight.w700
                          : FontWeight.w500,
                      color: selectedBucket != null
                          ? tokens.primary
                          : tokens.textMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            LayoutBuilder(
              builder: (context, constraints) {
                return ChartLongPressScrubber(
                  key: const ValueKey('token-usage-rhythm-bars'),
                  onTapPosition: (pos) =>
                      _toggleTap(pos.dx, constraints.maxWidth),
                  onScrubStart: (pos) => _scrubTo(
                    pos.dx,
                    constraints.maxWidth,
                    triggerHaptic: true,
                  ),
                  onScrubUpdate: (pos) => _scrubTo(
                    pos.dx,
                    constraints.maxWidth,
                    triggerHaptic: false,
                  ),
                  child: Semantics(
                    label: context.tr('24H 昼夜节律'),
                    child: RepaintBoundary(
                      child: SizedBox(
                        width: constraints.maxWidth,
                        height: 92,
                        child: CustomPaint(
                          painter: _HourlyRhythmPainter(
                            buckets: buckets,
                            peakHour: widget.rhythm.peakHour?.hour,
                            selectedHour: _selectedHour,
                            primaryColor: tokens.primary,
                            barBaseColor: tokens.primary.withValues(
                              alpha: 0.28,
                            ),
                            emptyBarColor: tokens.surfaceSoft,
                          ),
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
            const SizedBox(height: 6),
            LayoutBuilder(
              builder: (context, constraints) {
                final scale = MediaQuery.textScalerOf(context).scale(1);
                final compactLabels =
                    constraints.maxWidth < 300 || scale > 1.35;
                final labels = compactLabels
                    ? const ['00:00', '12:00', '23:00']
                    : const ['00:00', '06:00', '12:00', '18:00', '23:00'];
                return Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    for (final label in labels)
                      Text(
                        label,
                        style: textTheme.labelSmall?.copyWith(
                          fontSize: 10.5,
                          color: tokens.textMuted,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                  ],
                );
              },
            ),
          ],
        ),
      ),
    );
  }

  String _buildReadout(
    BuildContext context,
    TokenUsageHourlyBucketModel? selected,
    int totalTokens,
  ) {
    if (selected != null) {
      final start = selected.hour.toString().padLeft(2, '0');
      final end = ((selected.hour + 1) % 24).toString().padLeft(2, '0');
      final pct = totalTokens > 0 ? selected.tokens * 100 / totalTokens : 0.0;
      return '$start:00–$end:00 · ${formatTokenCount(selected.tokens)} · ${pct.toStringAsFixed(1)}%';
    }
    if (totalTokens <= 0) {
      return context.tr('暂无活跃时段');
    }
    final peakBucket = widget.rhythm.peakHour;
    if (peakBucket == null) {
      return context.tr('暂无活跃时段');
    }
    final peak = peakBucket.hour.toString().padLeft(2, '0');
    return '${context.tr('峰值')} $peak:00 · ${peakBucket.sharePercent.toStringAsFixed(1)}%';
  }
}

class _HourlyRhythmPainter extends CustomPainter {
  const _HourlyRhythmPainter({
    required this.buckets,
    required this.peakHour,
    required this.selectedHour,
    required this.primaryColor,
    required this.barBaseColor,
    required this.emptyBarColor,
  });

  final List<TokenUsageHourlyBucketModel> buckets;
  final int? peakHour;
  final int? selectedHour;
  final Color primaryColor;
  final Color barBaseColor;
  final Color emptyBarColor;

  @override
  void paint(Canvas canvas, Size size) {
    final maxTokens = math.max(
      1,
      buckets.map((b) => b.tokens).fold<int>(0, math.max),
    );
    const count = 24;
    final slotWidth = size.width / count;
    final barWidth = math.max(3.0, slotWidth * 0.64);
    final hasSelection = selectedHour != null;

    for (var i = 0; i < count; i += 1) {
      final tokens = buckets[i].tokens;
      final isSelected = selectedHour == i;
      final isPeak = i == peakHour && tokens > 0;
      final rawHeight = tokens <= 0
          ? 4.0
          : math.max(6.0, (tokens / maxTokens) * (size.height - 6));
      final left = i * slotWidth + (slotWidth - barWidth) / 2;
      final top = size.height - rawHeight;
      final rect = RRect.fromRectAndRadius(
        Rect.fromLTWH(left, top, barWidth, rawHeight),
        Radius.circular(barWidth / 2),
      );
      Color barColor;
      if (tokens <= 0) {
        barColor = hasSelection && !isSelected
            ? emptyBarColor.withValues(alpha: 0.42)
            : emptyBarColor;
      } else if (hasSelection) {
        barColor = isSelected
            ? primaryColor
            : (isPeak ? primaryColor : barBaseColor).withValues(alpha: 0.42);
      } else {
        barColor = isPeak ? primaryColor : barBaseColor;
      }
      canvas.drawRRect(rect, Paint()..color = barColor);
    }
  }

  @override
  bool shouldRepaint(covariant _HourlyRhythmPainter oldDelegate) {
    return oldDelegate.buckets != buckets ||
        oldDelegate.peakHour != peakHour ||
        oldDelegate.selectedHour != selectedHour ||
        oldDelegate.primaryColor != primaryColor ||
        oldDelegate.barBaseColor != barBaseColor;
  }
}
