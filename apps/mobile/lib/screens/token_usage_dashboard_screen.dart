import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import '../models/auth_config.dart';
import '../models/token_usage_dashboard.dart';
import '../di/app_scope.dart';
import '../features/usage/state/token_usage_dashboard_controller.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_toast.dart';
import '../widgets/provider_quota_summary_sheet.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_segmented_control.dart';
import '../widgets/settings_surface.dart';
import '../widgets/settings_ui.dart';
import '../widgets/token_usage_breakdown_chart.dart';
import '../widgets/token_usage_dashboard_sections.dart';
import '../widgets/token_usage_drawer_summary.dart';
import '../widgets/token_usage_heatmap_card.dart';
import '../widgets/token_usage_metrics_grid.dart';
import '../widgets/token_usage_rhythm_card.dart';
import '../widgets/token_usage_session_ranking.dart';
import '../widgets/token_usage_share_sheet.dart';
import '../widgets/token_usage_trend_chart.dart';

part '../features/usage/ui/token_usage_dashboard_cards.dart';
part '../features/usage/ui/token_usage_dashboard_share.dart';

class TokenUsageDashboardScreen extends StatefulWidget {
  const TokenUsageDashboardScreen({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.service,
    this.onOpenSession,
    this.onStartConversation,
    this.shareService,
    this.displayName,
  });

  final String namespaceId;
  final AuthConfig config;
  final UsageService service;
  final ValueChanged<String>? onOpenSession;
  final VoidCallback? onStartConversation;
  final UsageShareService? shareService;
  final String? displayName;

  @override
  State<TokenUsageDashboardScreen> createState() =>
      _TokenUsageDashboardScreenState();
}

class _TokenUsageDashboardScreenState extends State<TokenUsageDashboardScreen>
    with SingleTickerProviderStateMixin {
  Future<void> _calendar() async {
    final selected = _c.selectedDate != null
        ? usageDay(_c.selectedDate!)
        : _c.period == TokenUsagePeriod.yesterday
        ? _c.today.subtract(const Duration(days: 1))
        : _c.today;
    final day = await pickUsageDay(context, _c.today, selected);
    if (mounted && day != null) _c.chooseDay(day);
  }

  bool _allowMotion = true;

  late final AnimationController _refreshSpinController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 800),
  );

  @override
  void initState() {
    super.initState();

    _bind();
  }

  late TokenUsageDashboardController _c;
  void _bind() {
    _c = TokenUsageDashboardController(
      config: widget.config,
      namespaceId: widget.namespaceId,
      service: widget.service,
      onSuccess: () => AppToast.showSuccess(context, context.tr('已更新模型参考单价')),
      onError: (message) => AppToast.showError(context, message),
    )..addListener(_sync);
    unawaited(_c.load(fromInitState: true));
  }

  void _sync() => _syncRefreshSpin(_c.loading);
  @override
  void didUpdateWidget(TokenUsageDashboardScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.namespaceId != widget.namespaceId ||
        oldWidget.service != widget.service ||
        oldWidget.config.baseUrl != widget.config.baseUrl ||
        oldWidget.config.token != widget.config.token ||
        oldWidget.config.username != widget.config.username ||
        oldWidget.config.activeRemoteNodeId !=
            widget.config.activeRemoteNodeId) {
      _c.dispose();
      _bind();
      _sync();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _allowMotion = !AppMotion.isReduced(context);
    _syncRefreshSpin(_c.loading);
  }

  @override
  void dispose() {
    _c.dispose();
    _refreshSpinController.dispose();
    super.dispose();
  }

  void _syncRefreshSpin(bool active) {
    if (active && _allowMotion) {
      if (!_refreshSpinController.isAnimating) {
        _refreshSpinController.repeat();
      }
    } else {
      _refreshSpinController.stop();
      _refreshSpinController.value = 0;
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _body(context),
  );
  Widget _body(BuildContext context) {
    final tokens = context.appThemeTokens;
    final disableAnim = AppMotion.isReduced(context);
    final isInitialLoading = _c.loading && _c.dashboard == null;
    final isOverlayLoading = _c.loading && _c.dashboard != null;
    final showShareDisabled =
        isInitialLoading || (_c.dashboard?.totalTokens ?? 0) <= 0;

    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      backgroundColor: tokens.pageBackground,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('Token 用量')),
        actions: [
          IconButton(
            key: const ValueKey('token-usage-share-button'),
            tooltip: context.tr('分享战绩'),
            onPressed: isInitialLoading ? null : _openShareSheet,
            icon: Icon(
              Icons.ios_share_rounded,
              color: showShareDisabled
                  ? tokens.textMuted.withValues(alpha: 0.45)
                  : tokens.textPrimary,
            ),
          ),
          IconButton(
            key: const ValueKey('token-usage-refresh-button'),
            tooltip: context.tr('刷新'),
            onPressed: _c.loading ? null : () => _c.load(forceRefresh: true),
            icon: RotationTransition(
              turns: _refreshSpinController,
              child: const Icon(Icons.refresh_rounded),
            ),
          ),
        ],
      ),
      body: SettingsPageBody(
        onRefresh: () => _c.load(forceRefresh: true),
        topPadding: 6,
        bottomPadding: 28,
        children: [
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
              onDismiss: () =>
                  _c.change(() => _c.fallbackNoticeDismissed = true),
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
                children: [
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
                  if (_c.dashboard!.totalTokens <= 0) ...[
                    const SizedBox(height: 10),
                    TokenUsageEmptyStateCard(
                      selectedDate: _c.selectedDate,
                      period: _c.period,
                      onSwitchToThirtyDays: () =>
                          _c.changePeriod(TokenUsagePeriod.thirtyDays),
                      onSwitchToAll: () =>
                          _c.changePeriod(TokenUsagePeriod.all),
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
        ],
      ),
    );
  }
}
