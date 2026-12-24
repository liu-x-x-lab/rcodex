part of 'token_usage_summary_card.dart';

/// 2 列核心速览 Bento 卡（②-A 主力引擎/模型 + ②-B 高能时段/峰值）
class TokenUsageOverviewBentoPair extends StatelessWidget {
  const TokenUsageOverviewBentoPair({super.key, required this.data});

  final TokenUsageDashboardModel data;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final screenWidth = MediaQuery.sizeOf(context).width;
        final textScale = MediaQuery.textScalerOf(context).scale(1);
        final singleColumn =
            screenWidth < 320 || textScale > 1.35 || constraints.maxWidth < 276;
        final left = _PrimaryEngineCard(data: data);
        final right = _PeakHourCard(data: data);
        if (singleColumn) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [left, const SizedBox(height: 10), right],
          );
        }
        return IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(child: left),
              const SizedBox(width: 10),
              Expanded(child: right),
            ],
          ),
        );
      },
    );
  }
}

class _PrimaryEngineCard extends StatelessWidget {
  const _PrimaryEngineCard({required this.data});

  final TokenUsageDashboardModel data;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final topProvider = data.providerBreakdown.isNotEmpty
        ? data.providerBreakdown.first
        : null;
    final topModel = data.modelRankings.isNotEmpty
        ? data.modelRankings.first
        : null;
    final isEngine = topProvider != null;
    final title = isEngine ? context.tr('主力引擎') : context.tr('主力模型');
    final primaryName = topProvider?.label ?? topModel?.label ?? '--';
    final shareRatio = topProvider != null
        ? (topProvider.sharePercent / 100).clamp(0.0, 1.0)
        : (data.totalTokens > 0 && topModel != null
              ? (topModel.tokens / data.totalTokens).clamp(0.0, 1.0)
              : 0.0);
    final shareLabel = topProvider != null
        ? '${topProvider.sharePercent.toStringAsFixed(0)}%'
        : (data.totalTokens > 0 && topModel != null
              ? '${(shareRatio * 100).toStringAsFixed(0)}%'
              : '--');
    final volumeLabel = topProvider != null
        ? formatTokenCount(topProvider.tokens)
        : (topModel != null ? formatTokenCount(topModel.tokens) : '0');

    return SettingsSurface(
      key: const ValueKey('token-usage-bento-engine'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: textTheme.labelSmall?.copyWith(
              fontSize: 11.5,
              fontWeight: FontWeight.w600,
              color: tokens.textMuted,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            primaryName,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: textTheme.titleSmall?.copyWith(
              fontSize: 15.5,
              fontWeight: FontWeight.w700,
              color: tokens.textPrimary,
            ),
          ),
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(999),
            child: LinearProgressIndicator(
              value: shareRatio,
              minHeight: 4.5,
              backgroundColor: tokens.surfaceSoft,
              valueColor: AlwaysStoppedAnimation<Color>(tokens.primary),
            ),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: Text(
                  volumeLabel,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: textTheme.labelMedium?.copyWith(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: tokens.textSecondary,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              Text(
                shareLabel,
                style: textTheme.labelMedium?.copyWith(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: tokens.primary,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _PeakHourCard extends StatelessWidget {
  const _PeakHourCard({required this.data});

  final TokenUsageDashboardModel data;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final rhythm = data.hourlyRhythm;
    final hasHourly = rhythm != null && rhythm.buckets.isNotEmpty;
    final peakBucket = rhythm?.peakHour;
    final peakHourValue = peakBucket?.hour ?? 0;
    final title = hasHourly ? context.tr('高能时段') : context.tr('峰值时段');
    final headline = hasHourly
        ? '${peakHourValue.toString().padLeft(2, '0')}:00'
        : (data.metrics.peakLabel.isEmpty ? '--' : data.metrics.peakLabel);
    final trailingValue = hasHourly
        ? '${(peakBucket?.sharePercent ?? 0).toStringAsFixed(0)}%'
        : formatTokenCount(data.metrics.peakTokens);
    final sessionsLabel = UsageText.tokenUsageSessionCount(
      data.metrics.activeSessions,
    );

    return SettingsSurface(
      key: const ValueKey('token-usage-bento-peak'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: textTheme.labelSmall?.copyWith(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    color: tokens.textMuted,
                  ),
                ),
              ),
              Text(
                trailingValue,
                style: textTheme.labelSmall?.copyWith(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  color: tokens.primary,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            headline,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: textTheme.titleSmall?.copyWith(
              fontSize: 16.5,
              fontWeight: FontWeight.w700,
              color: tokens.textPrimary,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
          const SizedBox(height: 7),
          if (hasHourly)
            _MiniHourlyBars(buckets: rhythm.buckets, peakHour: peakHourValue)
          else
            const SizedBox(height: 6),
          const SizedBox(height: 5),
          Text(
            sessionsLabel,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: textTheme.labelMedium?.copyWith(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: tokens.textSecondary,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _MiniHourlyBars extends StatelessWidget {
  const _MiniHourlyBars({required this.buckets, required this.peakHour});

  final List<TokenUsageHourlyBucketModel> buckets;
  final int peakHour;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final byHour = <int, int>{for (final b in buckets) b.hour: b.tokens};
    // 聚合为 6 个 4 小时块，小卡内保持一眼可读的节律廓形。
    final blocks = List<int>.generate(6, (idx) {
      var sum = 0;
      for (var h = idx * 4; h < idx * 4 + 4; h += 1) {
        sum += byHour[h] ?? 0;
      }
      return sum;
    });
    final peakBlock = (peakHour ~/ 4).clamp(0, 5);
    final maxVal = math.max(1, blocks.reduce(math.max));
    return SizedBox(
      height: 16,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          for (var i = 0; i < blocks.length; i += 1) ...[
            if (i > 0) const SizedBox(width: 3),
            Expanded(
              child: Container(
                height: math.max(3.5, 16.0 * (blocks[i] / maxVal)),
                decoration: BoxDecoration(
                  color: i == peakBlock
                      ? tokens.primary
                      : tokens.primary.withValues(alpha: 0.25),
                  borderRadius: BorderRadius.circular(2.5),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
