import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../models/token_usage_dashboard.dart';
import '../../../theme/app_motion.dart';
import '../../../widgets/token_usage_dates.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/compact_settings_widgets.dart';
import '../../../widgets/motion/rolling_odometer_text.dart';
import '../../../widgets/settings_surface.dart';
import '../../../widgets/token_usage_drawer_summary.dart';

export '../../../widgets/token_usage_dates.dart';

part 'token_usage_overview_bento.dart';
part 'token_usage_state_sections.dart';

String formatUsdAmount(double amount) => '\$${amount.toStringAsFixed(2)}';

/// Hero 战绩主卡（①）
class TokenUsageSummaryCard extends StatelessWidget {
  const TokenUsageSummaryCard({
    super.key,
    required this.data,
    required this.period,
    this.syncingPricing = false,
    this.onSyncPricing,
  });

  final TokenUsageDashboardModel data;
  final TokenUsagePeriod period;
  final bool syncingPricing;
  final VoidCallback? onSyncPricing;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final comparison = data.comparisonPercent;
    final streak = data.dailyActivity?.currentStreak ?? 0;
    final showStreak = data.dailyActivity != null && streak > 0;
    final cost = data.estimatedCost;
    final hasCost = cost != null;
    final cacheRate = data.metrics.cacheHitRate.toStringAsFixed(0);

    return SettingsSurface(
      key: const ValueKey('token-usage-summary-card'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.fromLTRB(16, 15, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  _periodHeadline(context, period),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: textTheme.labelMedium?.copyWith(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: tokens.textSecondary,
                  ),
                ),
              ),
              if (showStreak) ...[
                const SizedBox(width: 8),
                Container(
                  key: const ValueKey('token-usage-streak-badge'),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 9,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: tokens.warning.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.local_fire_department_rounded,
                        size: 13.5,
                        color: tokens.warning,
                      ),
                      const SizedBox(width: 4),
                      Text(
                        UsageText.tokenUsageStreakDays(streak),
                        style: textTheme.labelSmall?.copyWith(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: tokens.warning,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: 6),
          Semantics(
            label: UsageText.tokenCountSemantics(data.totalTokens),
            child: Align(
              alignment: Alignment.centerLeft,
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: RollingOdometerText(
                  text: formatTokenCount(data.totalTokens),
                  numericValue: data.totalTokens.toDouble(),
                  isTokenMetric: true,
                  style: textTheme.displaySmall?.copyWith(
                    fontSize: 38,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.9,
                    height: 1.08,
                    fontFeatures: const [FontFeature.tabularFigures()],
                    color: tokens.textPrimary,
                  ),
                ),
              ),
            ),
          ),
          if (hasCost ||
              (comparison != null && period != TokenUsagePeriod.all)) ...[
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                if (hasCost)
                  Text(
                    '${context.tr('估算费用')} ${formatUsdAmount(cost.amount)}',
                    style: textTheme.bodyMedium?.copyWith(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w700,
                      color: tokens.textPrimary,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                if (comparison != null && period != TokenUsagePeriod.all)
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 9,
                      vertical: 3,
                    ),
                    decoration: BoxDecoration(
                      color: comparison >= 0
                          ? tokens.success.withValues(alpha: 0.13)
                          : tokens.surfaceSoft,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      UsageText.tokenUsagePeriodComparison(comparison),
                      style: textTheme.labelSmall?.copyWith(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()],
                        color: comparison >= 0
                            ? tokens.success
                            : tokens.textSecondary,
                      ),
                    ),
                  ),
              ],
            ),
          ],
          const SizedBox(height: 11),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 8),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(
              children: [
                Container(
                  width: 7,
                  height: 7,
                  decoration: BoxDecoration(
                    color: hasCost && cost.cacheSavedAmount > 0
                        ? tokens.success
                        : tokens.primary,
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    !data.hasCacheRate
                        ? "${context.tr('缓存命中')} --"
                        : hasCost && cost.cacheSavedAmount > 0
                        ? UsageText.tokenUsageCacheSavedBanner(
                            formatUsdAmount(cost.cacheSavedAmount),
                            cacheRate,
                          )
                        : UsageText.tokenUsageCacheOnlyBanner(
                            cacheRate,
                            data.metrics.activeSessions,
                          ),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.labelMedium?.copyWith(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: tokens.textSecondary,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  String _periodHeadline(BuildContext context, TokenUsagePeriod period) {
    return switch (period) {
      TokenUsagePeriod.today => context.tr('今日消耗'),
      TokenUsagePeriod.yesterday => context.tr('昨日消耗'),
      TokenUsagePeriod.thisWeek => context.tr('本周消耗'),
      TokenUsagePeriod.thisMonth => context.tr('本月消耗'),
      TokenUsagePeriod.date => data.selectedDate ?? '--',
      TokenUsagePeriod.sevenDays => context.tr('近 7 天消耗'),
      TokenUsagePeriod.thirtyDays => context.tr('近 30 天消耗'),
      TokenUsagePeriod.all => context.tr('累计消耗'),
    };
  }
}
