part of 'token_usage_share_poster_view.dart';

extension _HeroSections on TokenUsageSharePoster {
  Widget _metrics(
    BuildContext context,
    _PosterPalette palette,
    String cacheRate,
    String personaLabel,
  ) {
    final cost = data.estimatedCost;
    final showCost = !hideCost && cost != null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          children: [
            Container(
              width: 2.8,
              height: 11,
              decoration: BoxDecoration(
                color: palette.accent,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            const SizedBox(width: 6),
            Text(
              context.tr('算力总消耗'),
              style: TextStyle(
                fontSize: 10.5,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.6,
                color: palette.muted,
              ),
            ),
            const Spacer(),
            Flexible(
              child: Container(
                key: const ValueKey('token-usage-poster-persona-badge'),
                padding: const EdgeInsets.symmetric(
                  horizontal: 9,
                  vertical: 3.5,
                ),
                decoration: BoxDecoration(
                  color: palette.accentSoft,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  personaLabel,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w700,
                    color: palette.accent,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 4),
        Row(
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            Flexible(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Text(
                  formatTokenCount(data.totalTokens),
                  style: TextStyle(
                    fontSize: 50,
                    fontWeight: FontWeight.w800,
                    height: 1.0,
                    letterSpacing: -1.8,
                    color: palette.ink,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ),
            const SizedBox(width: 7),
            Text(
              'TOKENS',
              style: TextStyle(
                fontSize: 10.5,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.8,
                color: palette.muted,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 6,
          children: [
            if (showCost) ...[
              _PosterPill(
                text: '${context.tr('等价算力')} ${formatUsdAmount(cost.amount)}',
                background: palette.surface,
                foreground: palette.ink,
              ),
              if (cost.cacheSavedAmount > 0)
                _PosterPill(
                  text:
                      '${context.tr('缓存直省')} ${formatUsdAmount(cost.cacheSavedAmount)}',
                  background: palette.successSoft,
                  foreground: palette.success,
                ),
            ] else ...[
              _PosterPill(
                text: '${context.tr('缓存命中')} $cacheRate',
                background: palette.successSoft,
                foreground: palette.success,
              ),
              _PosterPill(
                text: UsageText.tokenUsageDrivenSessions(
                  data.metrics.activeSessions,
                ),
                background: palette.surface,
                foreground: palette.ink,
              ),
            ],
          ],
        ),
      ],
    );
  }

  Widget _activity(BuildContext context, _PosterPalette palette, int streak) {
    final hasHeatmap =
        data.dailyActivity != null && data.dailyActivity!.days.isNotEmpty;
    return Expanded(
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Container(
          decoration: BoxDecoration(
            color: palette.surface,
            borderRadius: BorderRadius.circular(16),
          ),
          padding: const EdgeInsets.fromLTRB(14, 11, 14, 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      hasHeatmap ? context.tr('12 周活跃热力') : context.tr('消耗趋势'),
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: palette.ink,
                      ),
                    ),
                  ),
                  if (hasHeatmap &&
                      data.dailyActivity!.peakDay != null &&
                      data.dailyActivity!.peakDay!.tokens > 0)
                    Text(
                      '${context.tr('最高单日')} ${formatTokenCount(data.dailyActivity!.peakDay!.tokens)}',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: palette.accent,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    )
                  else if (hasHeatmap && streak > 0)
                    Text(
                      UsageText.tokenUsageStreakDays(streak),
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: palette.accent,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 6),
              Expanded(
                child: LayoutBuilder(
                  builder: (context, box) {
                    final heatmapBodyHeight = box.maxHeight;
                    return hasHeatmap
                        ? TokenUsageHeatmapThumbnail(
                            days: data.dailyActivity!.days,
                            brightness: palette.brightness,
                            height: heatmapBodyHeight,
                          )
                        : TokenUsageMiniTrendSpark(
                            points: data.trend,
                            lineColor: palette.accent,
                            height: heatmapBodyHeight,
                          );
                  },
                ),
              ),
              if (hasHeatmap) ...[
                const SizedBox(height: 7),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        UsageText.tokenUsageHeatmapActiveSpan(
                          math.min(84, data.dailyActivity!.days.length),
                          data.dailyActivity!.activeDays,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 10,
                          color: palette.muted,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                    Text(
                      context.tr('少'),
                      style: TextStyle(fontSize: 9.5, color: palette.muted),
                    ),
                    const SizedBox(width: 4),
                    for (var l = 0; l <= 4; l += 1) ...[
                      Container(
                        width: 7.5,
                        height: 7.5,
                        margin: const EdgeInsets.symmetric(horizontal: 1.25),
                        decoration: BoxDecoration(
                          color: tokenUsageHeatmapLevelColor(
                            l,
                            palette.brightness,
                          ),
                          borderRadius: BorderRadius.circular(1.8),
                        ),
                      ),
                    ],
                    const SizedBox(width: 4),
                    Text(
                      context.tr('多'),
                      style: TextStyle(fontSize: 9.5, color: palette.muted),
                    ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
