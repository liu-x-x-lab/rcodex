part of '../../../screens/token_usage_dashboard_screen.dart';

extension _TokenUsagePersonalView on _TokenUsageDashboardScreenState {
  List<Widget> _buildPersonalTabChildren(BuildContext context) {
    final tokens = context.appThemeTokens;
    final disableAnim = AppMotion.isReduced(context);
    final isInitialLoading = _c.loading && _c.dashboard == null;
    final isOverlayLoading = _c.loading && _c.dashboard != null;

    return <Widget>[
      TokenUsagePeriodRail(
        key: const ValueKey('token-usage-period-rail'),
        period: _c.period,
        onChanged: _c.changePeriod,
        onCalendar: _calendar,
      ),
      AnimatedSize(
        duration: disableAnim ? Duration.zero : AppMotion.fast,
        child: _c.selectedDate == null
            ? const SizedBox.shrink()
            : Padding(
                padding: const EdgeInsets.only(top: 6),
                child: UsageDayStepper(
                  day: usageDay(_c.selectedDate!),
                  today: _c.today,
                  onDay: _c.chooseDay,
                  open: _calendar,
                ),
              ),
      ),
      if (_c.periodFallbackNotice && !_c.fallbackNoticeDismissed) ...[
        const SizedBox(height: 8),
        _PeriodFallbackNotice(
          today: _c.period == TokenUsagePeriod.today,
          onDismiss: () => _c.change(() => _c.fallbackNoticeDismissed = true),
        ),
      ],
      const SizedBox(height: 10),
      if (isInitialLoading)
        AnimatedOpacity(
          opacity: .55,
          duration: disableAnim ? Duration.zero : AppMotion.fast,
          child: const TokenUsageBentoSkeleton(),
        )
      else if (_c.dashboard == null)
        _ErrorState(
          message: _c.errorMessage,
          onRetry: () => _c.load(forceRefresh: true),
        )
      else
        AnimatedOpacity(
          opacity: isOverlayLoading ? 0.55 : 1.0,
          duration: disableAnim
              ? Duration.zero
              : const Duration(milliseconds: 160),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              if (_c.errorMessage != null) ...[
                _InlineError(
                  message: _c.errorMessage!,
                  onRetry: () => _c.load(forceRefresh: true),
                ),
                const SizedBox(height: 10),
              ],
              // ① Hero 战绩主卡
              TokenUsageSummaryCard(
                data: _c.dashboard!,
                period: _c.period,
                syncingPricing: _c.refreshingPricing,
                onSyncPricing: _c.loading ? null : _c.refreshPricing,
              ),
              if (_profileCtrl.shouldShowPersonalOptInBanner) ...[
                const SizedBox(height: 10),
                _LeaderboardOptInBanner(
                  onJoin: _openOptInSheet,
                  onDismiss: () =>
                      unawaited(_profileCtrl.dismissBannerForever()),
                ),
              ],
              if (_c.dashboard!.totalTokens <= 0) ...[
                const SizedBox(height: 10),
                TokenUsageEmptyStateCard(
                  selectedDate: _c.selectedDate,
                  period: _c.period,
                  onSwitchToThirtyDays: () =>
                      _c.changePeriod(TokenUsagePeriod.thirtyDays),
                  onSwitchToAll: () => _c.changePeriod(TokenUsagePeriod.all),
                  onStartConversation: widget.onStartConversation,
                ),
              ] else ...[
                const SizedBox(height: 10),
                // ② 2 列核心速览 Bento 卡
                TokenUsageOverviewBentoPair(data: _c.dashboard!),
                // ③ 12 周活跃热力图（缺失自动隐藏）
                if (_c.dashboard!.dailyActivity != null) ...[
                  const SizedBox(height: 10),
                  TokenUsageHeatmapCard(
                    activity: _c.dashboard!.dailyActivity!,
                  ),
                ],
                // ④ 24H 昼夜节律波形（缺失自动隐藏）
                if (_c.dashboard!.hourlyRhythm != null) ...[
                  const SizedBox(height: 10),
                  TokenUsageRhythmCard(rhythm: _c.dashboard!.hourlyRhythm!),
                ],
                // ⑤ 多维环形占比图
                const SizedBox(height: 10),
                TokenUsageBreakdownBentoCard(data: _c.dashboard!),
                // ⑥ 渐变面积 / 堆叠趋势图
                const SizedBox(height: 10),
                _TrendBentoCard(
                  data: _c.dashboard!,
                  detailed: _c.detailedTrend,
                  selectedPoint: _c.selectedTrendPoint,
                  onToggleDetailed: (v) => _c.change(() {
                    _c.detailedTrend = v;
                    _c.selectedTrendPoint = null;
                  }),
                  onSelectedPointChanged: (pt) =>
                      _c.change(() => _c.selectedTrendPoint = pt),
                ),
                // ⑦ 精简消耗排行
                const SizedBox(height: 10),
                _RankingBentoCard(
                  data: _c.dashboard!,
                  rankingTab: _c.rankingTab,
                  onTabChanged: (v) => _c.change(() => _c.rankingTab = v),
                  onOpenSession: widget.onOpenSession,
                ),
                // 默认折叠：效率明细与参考单价
                const SizedBox(height: 10),
                _EfficiencyAndPricingAccordion(
                  data: _c.dashboard!,
                  expanded: _c.efficiencyExpanded,
                  refreshingPricing: _c.refreshingPricing,
                  onToggleExpanded: () => _c.change(
                    () => _c.efficiencyExpanded = !_c.efficiencyExpanded,
                  ),
                  onSyncPricing: _c.refreshPricing,
                  onOpenQuota: (anchorContext) => unawaited(
                    showProviderQuotaSummarySheet(
                      context,
                      config: widget.config,
                      anchorContext: anchorContext,
                    ),
                  ),
                ),
              ],
              if (_c.dashboard!.generatedAt != null) ...[
                const SizedBox(height: 12),
                Text(
                  UsageText.tokenUsageUpdatedAt(
                    _formatUpdatedAt(_c.dashboard!.generatedAt!),
                  ),
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: tokens.textMuted,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ],
          ),
        ),
    ];
  }
}

/// 个人页非阻塞轻引导横幅：首帧后异步探测且用户尚未公开时展示，支持永久关闭。
class _LeaderboardOptInBanner extends StatelessWidget {
  const _LeaderboardOptInBanner({
    required this.onJoin,
    required this.onDismiss,
  });

  final VoidCallback onJoin;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ClipRRect(
      key: const ValueKey('leaderboard-personal-optin-banner'),
      borderRadius: BorderRadius.circular(16),
      child: DecoratedBox(
        decoration: BoxDecoration(color: tokens.surface),
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Container(width: 3, color: tokens.primary),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 10, 4, 10),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          Expanded(
                            child: Text(
                              context.tr('加入公开榜查看你的全网排名与成就'),
                              style: Theme.of(context).textTheme.bodyMedium
                                  ?.copyWith(
                                    color: tokens.textPrimary,
                                    fontWeight: FontWeight.w600,
                                  ),
                            ),
                          ),
                          IconButton(
                            key: const ValueKey(
                              'leaderboard-personal-optin-dismiss',
                            ),
                            tooltip: context.tr('关闭'),
                            onPressed: onDismiss,
                            icon: Icon(
                              Icons.close_rounded,
                              size: 18,
                              color: tokens.textMuted,
                            ),
                            constraints: const BoxConstraints(
                              minWidth: 44,
                              minHeight: 44,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      FilledButton.tonal(
                        key: const ValueKey('leaderboard-personal-optin-btn'),
                        onPressed: onJoin,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(112, 44),
                        ),
                        child: Text(context.tr('加入公开榜')),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
