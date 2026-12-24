import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'motion/rolling_odometer_text.dart';
import 'token_usage_dashboard_sections.dart';

class TokenUsageDrawerSummary extends StatelessWidget {
  const TokenUsageDrawerSummary({
    super.key,
    required this.data,
    required this.loading,
    required this.onTap,
  });

  final TokenUsageDashboardModel? data;
  final bool loading;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final dark =
        ThemeData.estimateBrightnessForColor(tokens.pageBackground) ==
        Brightness.dark;
    final radius = BorderRadius.circular(15);
    final pending = data == null && loading;
    final large = MediaQuery.textScalerOf(context).scale(14) >= 14 * 1.3;
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: radius,
        boxShadow: [
          BoxShadow(
            color: tokens.shadow.withValues(alpha: dark ? .24 : .055),
            blurRadius: 12,
            offset: const Offset(0, 3),
          ),
        ],
      ),
      child: Material(
        color: !dark
            ? tokens.surface
            : tokens.surfaceRaised != tokens.surface
            ? tokens.surfaceRaised
            : Color.lerp(tokens.surface, tokens.textPrimary, .04),
        borderRadius: radius,
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: pending ? null : onTap,
          child: Container(
            constraints: const BoxConstraints(minHeight: 76),
            padding: const EdgeInsets.fromLTRB(12, 10, 10, 11),
            child: LayoutBuilder(
              builder: (context, box) {
                final compact = large || box.maxWidth < 232;
                final content = _content(context, compact, dark, pending);
                return pending
                    ? _SummaryLoadingSkeleton(child: content)
                    : content;
              },
            ),
          ),
        ),
      ),
    );
  }

  Widget _content(BuildContext context, bool compact, bool dark, bool pending) {
    final tokens = context.appThemeTokens;
    final usage = data;
    final comparison = usage?.comparisonPercent;
    final total = usage?.totalTokens;
    final amount = usage?.estimatedCost?.amount;
    final points = usage?.trend ?? const <TokenUsageTrendPointModel>[];
    final showTrend = !compact && (pending || points.length >= 2);
    final skeleton = tokens.motion.skeletonBase;
    Widget block(double width, double height) => Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: skeleton,
        borderRadius: BorderRadius.circular(4),
      ),
    );
    const digits = TextStyle(
      fontWeight: FontWeight.w700,
      height: 1.2,
      fontFeatures: [FontFeature.tabularFigures()],
    );
    final metrics = [
      if (pending) ...[
        block(68, 20),
        block(46, 15),
      ] else if (usage != null) ...[
        RollingOdometerText(
          text: total! < 0 ? '--' : formatTokenCount(total),
          numericValue: total < 0 ? null : total.toDouble(),
          flashPadding: EdgeInsets.zero,
          isTokenMetric: true,
          style: digits.copyWith(fontSize: 19, color: tokens.textPrimary),
        ),
        if (amount != null && amount.isFinite)
          RollingOdometerText(
            textKey: const ValueKey('drawer-token-cost'),
            text: formatUsdAmount(amount),
            numericValue: amount,
            flashPadding: EdgeInsets.zero,
            style: digits.copyWith(
              fontSize: 15.5,
              color: total == 0 && amount == 0
                  ? tokens.textMuted
                  : tokens.primary,
            ),
          )
        else if (total > 0)
          Text(
            context.tr('未定价'),
            style: TextStyle(fontSize: 11.5, color: tokens.textMuted),
          ),
      ],
    ];
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Container(
              width: 22,
              height: 22,
              decoration: BoxDecoration(
                color: tokens.primarySoft,
                borderRadius: BorderRadius.circular(6),
              ),
              child: Icon(
                Icons.data_usage_rounded,
                size: 13.5,
                color: tokens.primary,
              ),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Wrap(
                spacing: 6,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  pending
                      ? block(84, 14)
                      : Text(
                          context.tr('今日用量'),
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: tokens.textSecondary,
                            height: 1.2,
                          ),
                        ),
                  if (!pending &&
                      total != null &&
                      total > 0 &&
                      comparison != null &&
                      comparison.isFinite) ...[
                    _ComparisonPill(comparison: comparison),
                  ],
                ],
              ),
            ),
            Icon(
              Icons.chevron_right_rounded,
              size: 16,
              color: tokens.textMuted,
            ),
          ],
        ),
        const SizedBox(height: 8),
        if (usage == null && !pending)
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                '--',
                style: digits.copyWith(fontSize: 18, color: tokens.textMuted),
              ),
              Flexible(
                child: Text(
                  context.tr('点击重试'),
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: tokens.primary,
                  ),
                ),
              ),
            ],
          )
        else if (compact && !pending)
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              for (final metric in metrics)
                FittedBox(fit: BoxFit.scaleDown, child: metric),
            ],
          )
        else
          Row(
            children: [
              Expanded(
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      spacing: 8,
                      crossAxisAlignment: pending
                          ? CrossAxisAlignment.center
                          : CrossAxisAlignment.baseline,
                      textBaseline: TextBaseline.alphabetic,
                      children: metrics,
                    ),
                  ),
                ),
              ),
              if (showTrend) ...[
                const SizedBox(width: 8),
                CustomPaint(
                  key: const ValueKey('drawer-token-trend'),
                  size: const Size(68, 22),
                  painter: _UsageBars(
                    // 仅复制可见的末十个点，避免随趋势历史长度增长遍历开销。
                    values: pending
                        ? const [2, 4, 3, 6, 5, 8, 6, 9]
                        : [
                            for (
                              var i = math.max(0, points.length - 10);
                              i < points.length;
                              i++
                            )
                              total == 0 ? 0 : points[i].tokens,
                          ],
                    primary: pending ? skeleton : tokens.primary,
                    normal: pending
                        ? skeleton
                        : tokens.primary.withValues(alpha: dark ? 0.36 : 0.28),
                    empty: tokens.textMuted.withValues(alpha: .20),
                  ),
                ),
              ],
            ],
          ),
      ],
    );
  }
}

class _UsageBars extends CustomPainter {
  const _UsageBars({
    required this.values,
    required this.primary,
    required this.normal,
    required this.empty,
  });
  final List<int> values;
  final Color primary, normal, empty;

  @override
  void paint(Canvas canvas, Size size) {
    final peak = values.reduce(math.max);
    final paint = Paint();
    const gap = 2.5;
    final width = (size.width - gap * (values.length - 1)) / values.length;
    for (var i = 0; i < values.length; i++) {
      final value = values[i];
      final height = value <= 0 ? 2.5 : 4 + 18 * value / peak;
      paint.color = value <= 0
          ? empty
          : (value == peak || i == values.length - 1)
          ? primary
          : normal;
      final rect = Rect.fromLTWH(
        i * (width + gap),
        size.height - height,
        width,
        height,
      );
      canvas.drawRRect(
        RRect.fromRectAndCorners(
          rect,
          topLeft: const Radius.circular(2),
          topRight: const Radius.circular(2),
        ),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(_UsageBars oldDelegate) =>
      primary != oldDelegate.primary ||
      normal != oldDelegate.normal ||
      empty != oldDelegate.empty ||
      !listEquals(values, oldDelegate.values);
}

class _ComparisonPill extends StatelessWidget {
  const _ComparisonPill({required this.comparison});

  final double comparison;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final (Color bg, Color fg) = switch (comparison) {
      < 0 => (tokens.successSoft, tokens.success),
      0 => (tokens.neutralSoft, tokens.textMuted),
      < 50 => (tokens.neutralSoft, tokens.textSecondary),
      _ => (tokens.warningSoft, tokens.warning),
    };
    final sign = comparison > 0 ? '+' : '';
    final label = '$sign${comparison.toStringAsFixed(1)}%';
    return Semantics(
      label: UsageText.tokenUsageYesterdayComparison(comparison),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(999),
        ),
        child: Text(
          label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            fontSize: 11,
            fontWeight: FontWeight.w600,
            height: 1.2,
            fontFeatures: const [FontFeature.tabularFigures()],
            color: fg,
          ),
        ),
      ),
    );
  }
}

String formatTokenCount(int value) {
  final count = value.abs();
  if (count < 1000) return value.toString();
  final sign = value < 0 ? '-' : '';

  // 按显示精度取整后再判断进位，各档均从原值计算，避免二次舍入。
  String compact(int scaled, int scale, String unit) {
    final number = scaled % scale == 0 ? scaled ~/ scale : scaled / scale;
    return '$sign$number$unit';
  }

  final tenthsK = (count + 50) ~/ 100;
  if (tenthsK < 10000) return compact(tenthsK, 10, 'K');
  final hundredthsM = (count + 5000) ~/ 10000;
  if (hundredthsM < 100000) return compact(hundredthsM, 100, 'M');
  return compact((count + 5000000) ~/ 10000000, 100, 'B');
}

class _SummaryLoadingSkeleton extends StatefulWidget {
  const _SummaryLoadingSkeleton({required this.child});
  final Widget child;

  @override
  State<_SummaryLoadingSkeleton> createState() =>
      _SummaryLoadingSkeletonState();
}

class _SummaryLoadingSkeletonState extends State<_SummaryLoadingSkeleton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: AppMotion.ambientDuration,
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!AppMotion.shouldRunAmbientLoop(context)) {
      _controller.stop();
    } else if (!_controller.isAnimating) {
      _controller.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: context.tr('加载中'),
      child: FadeTransition(
        opacity: Tween<double>(begin: .55, end: .85).animate(_controller),
        child: widget.child,
      ),
    );
  }
}
