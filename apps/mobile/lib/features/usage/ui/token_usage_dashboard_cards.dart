part of '../../../screens/token_usage_dashboard_screen.dart';

class _PeriodFallbackNotice extends StatelessWidget {
  const _PeriodFallbackNotice({required this.today, required this.onDismiss});
  final bool today;

  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    return Container(
      key: const ValueKey('token-usage-period-fallback-banner'),
      padding: const EdgeInsets.fromLTRB(12, 4, 4, 4),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        children: [
          Icon(Icons.info_outline_rounded, size: 15, color: tokens.textMuted),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              today
                  ? context.tr('当前网关暂不支持该周期，已为你切换回今日')
                  : context.tr('当前服务端暂不支持 30 天，已展示近 7 天'),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: textTheme.labelSmall?.copyWith(
                fontSize: 11.5,
                color: tokens.textSecondary,
              ),
            ),
          ),
          IconButton(
            tooltip: context.tr('关闭'),
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            onPressed: onDismiss,
            icon: Icon(Icons.close_rounded, size: 15, color: tokens.textMuted),
          ),
        ],
      ),
    );
  }
}

class _TrendBentoCard extends StatelessWidget {
  const _TrendBentoCard({
    required this.data,
    required this.detailed,
    required this.selectedPoint,
    required this.onToggleDetailed,
    required this.onSelectedPointChanged,
  });

  final TokenUsageDashboardModel data;
  final bool detailed;
  final TokenUsageTrendPointModel? selectedPoint;
  final ValueChanged<bool> onToggleDetailed;
  final ValueChanged<TokenUsageTrendPointModel?> onSelectedPointChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final readout = selectedPoint == null
        ? _trendRangeLabel(data)
        : UsageText.tokenUsageTrendDetailReadout(
            label: selectedPoint!.label,
            total: formatTokenCount(selectedPoint!.tokens),
            input: detailed
                ? formatTokenCount(selectedPoint!.inputTokens)
                : null,
            cached: detailed
                ? formatTokenCount(selectedPoint!.cachedInputTokens)
                : null,
            output: detailed
                ? formatTokenCount(selectedPoint!.outputTokens)
                : null,
          );

    return SettingsSurface(
      key: const ValueKey('token-usage-trend-card'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Text(
                context.tr('消耗趋势'),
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
                  key: const ValueKey('token-usage-trend-readout'),
                  textAlign: TextAlign.end,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: textTheme.labelSmall?.copyWith(
                    fontSize: 11.5,
                    fontWeight: selectedPoint != null
                        ? FontWeight.w700
                        : FontWeight.w500,
                    color: selectedPoint != null
                        ? tokens.primary
                        : tokens.textMuted,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          SettingsSegmentedControl<bool>(
            compact: true,
            segments: [
              ButtonSegment(value: false, label: Text(context.tr('总 Token'))),
              ButtonSegment(value: true, label: Text(context.tr('输入 / 输出'))),
            ],
            selected: {detailed},
            onSelectionChanged: (value) => onToggleDetailed(value.first),
          ),
          const SizedBox(height: 10),
          TokenUsageTrendChart(
            points: data.trend,
            detailed: detailed,
            onSelectedPointChanged: onSelectedPointChanged,
          ),
        ],
      ),
    );
  }
}

class _RankingBentoCard extends StatelessWidget {
  const _RankingBentoCard({
    required this.data,
    required this.rankingTab,
    required this.onTabChanged,
    required this.onOpenSession,
  });

  final TokenUsageDashboardModel data;
  final int rankingTab;
  final ValueChanged<int> onTabChanged;
  final ValueChanged<String>? onOpenSession;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    return SettingsSurface(
      key: const ValueKey('token-usage-ranking-card'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            context.tr('消耗排行'),
            style: textTheme.titleSmall?.copyWith(
              fontSize: 14,
              fontWeight: FontWeight.w700,
              color: tokens.textPrimary,
            ),
          ),
          const SizedBox(height: 10),
          SettingsSegmentedControl<int>(
            compact: true,
            segments: [
              ButtonSegment(value: 0, label: Text(context.tr('会话'))),
              ButtonSegment(value: 1, label: Text(context.tr('工作区'))),
              ButtonSegment(value: 2, label: Text(context.tr('模型'))),
            ],
            selected: {rankingTab},
            onSelectionChanged: (value) => onTabChanged(value.first),
          ),
          const SizedBox(height: 10),
          TokenUsageRankingList(
            rankings: rankingTab == 0
                ? data.sessionRankings
                : rankingTab == 1
                ? data.workspaceRankings
                : data.modelRankings,
            onOpenSession: rankingTab == 0 ? onOpenSession : null,
          ),
        ],
      ),
    );
  }
}

class _EfficiencyAndPricingAccordion extends StatelessWidget {
  const _EfficiencyAndPricingAccordion({
    required this.data,
    required this.expanded,
    required this.refreshingPricing,
    required this.onToggleExpanded,
    required this.onSyncPricing,
    required this.onOpenQuota,
  });

  final TokenUsageDashboardModel data;
  final bool expanded;
  final bool refreshingPricing;
  final VoidCallback onToggleExpanded;
  final VoidCallback onSyncPricing;
  final ValueChanged<BuildContext> onOpenQuota;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    return SettingsSurface(
      key: const ValueKey('token-usage-efficiency-card'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.fromLTRB(14, 6, 14, 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            key: const ValueKey('token-usage-efficiency-toggle'),
            borderRadius: BorderRadius.circular(14),
            onTap: onToggleExpanded,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 46),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      context.tr('效率明细与参考单价'),
                      style: textTheme.titleSmall?.copyWith(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w600,
                        color: tokens.textSecondary,
                      ),
                    ),
                  ),
                  Icon(
                    expanded
                        ? Icons.keyboard_arrow_up_rounded
                        : Icons.keyboard_arrow_down_rounded,
                    size: 20,
                    color: tokens.textMuted,
                  ),
                ],
              ),
            ),
          ),
          if (expanded) ...[
            Divider(
              height: 0.5,
              thickness: 0.5,
              color: tokens.border.withValues(alpha: 0.55),
            ),
            const SizedBox(height: 6),
            TokenUsageEfficiencySummary(
              metrics: data.metrics,
              cachedTokens: data.breakdown.cachedInputTokens,
            ),
            Divider(
              height: 0.5,
              thickness: 0.5,
              color: tokens.border.withValues(alpha: 0.55),
            ),
            InkWell(
              key: const ValueKey('token-usage-sync-pricing-button'),
              borderRadius: BorderRadius.circular(12),
              onTap: refreshingPricing ? null : onSyncPricing,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          context.tr('更新参考单价'),
                          style: textTheme.bodyMedium?.copyWith(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w600,
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      if (refreshingPricing)
                        SizedBox.square(
                          dimension: 16,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: tokens.primary,
                          ),
                        )
                      else
                        Icon(
                          Icons.sync_rounded,
                          size: 18,
                          color: tokens.primary,
                        ),
                    ],
                  ),
                ),
              ),
            ),
            Divider(
              height: 0.5,
              thickness: 0.5,
              color: tokens.border.withValues(alpha: 0.55),
            ),
            Builder(
              builder: (anchorContext) => InkWell(
                key: const ValueKey('token-usage-quota-button'),
                borderRadius: BorderRadius.circular(12),
                onTap: () => onOpenQuota(anchorContext),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 48),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 10),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            context.tr('账号额度'),
                            style: textTheme.bodyMedium?.copyWith(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w600,
                              color: tokens.textPrimary,
                            ),
                          ),
                        ),
                        Icon(
                          Icons.chevron_right_rounded,
                          size: 18,
                          color: tokens.textMuted,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _InlineError extends StatelessWidget {
  const _InlineError({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return SettingsSurface(
      borderRadius: BorderRadius.circular(14),
      padding: const EdgeInsets.fromLTRB(12, 4, 4, 4),
      child: Row(
        children: [
          Expanded(
            child: Text(
              message,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(
                context,
              ).textTheme.labelMedium?.copyWith(color: tokens.danger),
            ),
          ),
          IconButton(
            tooltip: context.tr('重试'),
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            onPressed: onRetry,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
    );
  }
}

class _ErrorState extends StatelessWidget {
  const _ErrorState({required this.message, required this.onRetry});
  final String? message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 72),
      child: Column(
        children: [
          const Icon(Icons.data_usage_rounded, size: 40),
          const SizedBox(height: 12),
          Text(
            message ?? context.tr('暂时无法加载 Token 用量'),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 12),
          FilledButton.icon(
            onPressed: onRetry,
            icon: const Icon(Icons.refresh_rounded),
            label: Text(context.tr('重试')),
          ),
        ],
      ),
    );
  }
}

String _trendRangeLabel(TokenUsageDashboardModel data) {
  if (data.trend.isEmpty) return '';
  return '${data.trend.first.label} - ${data.trend.last.label}';
}

String _formatUpdatedAt(DateTime value) {
  final local = value.toLocal();
  return '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
}
