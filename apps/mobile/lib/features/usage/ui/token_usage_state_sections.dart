part of 'token_usage_summary_card.dart';

/// 首次加载 Bento 骨架屏（Hero + 双列小卡 + 热力图框 + 排行条）
class TokenUsageBentoSkeleton extends StatefulWidget {
  const TokenUsageBentoSkeleton({super.key});

  @override
  State<TokenUsageBentoSkeleton> createState() =>
      _TokenUsageBentoSkeletonState();
}

class _TokenUsageBentoSkeletonState extends State<TokenUsageBentoSkeleton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!AppMotion.shouldRunAmbientLoop(context)) {
      _controller.stop();
      _controller.value = 0.5;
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
    final tokens = context.appThemeTokens;
    return AnimatedBuilder(
      key: const ValueKey('token-usage-bento-skeleton'),
      animation: _controller,
      builder: (context, _) {
        final alpha = 0.45 + 0.3 * _controller.value;
        Widget block(double height) => SettingsSurface(
          borderRadius: BorderRadius.circular(20),
          padding: EdgeInsets.zero,
          child: Container(
            height: height,
            decoration: BoxDecoration(
              color: tokens.surfaceSoft.withValues(alpha: alpha),
              borderRadius: BorderRadius.circular(20),
            ),
          ),
        );
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            block(148),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(child: block(104)),
                const SizedBox(width: 10),
                Expanded(child: block(104)),
              ],
            ),
            const SizedBox(height: 10),
            block(146),
            const SizedBox(height: 10),
            block(156),
          ],
        );
      },
    );
  }
}

/// 本周期全零空态卡片
class TokenUsageEmptyStateCard extends StatelessWidget {
  const TokenUsageEmptyStateCard({
    super.key,
    required this.period,
    this.selectedDate,
    this.onSwitchToThirtyDays,
    this.onSwitchToAll,
    this.onStartConversation,
  });

  final TokenUsagePeriod period;
  final String? selectedDate;
  final VoidCallback? onSwitchToThirtyDays;
  final VoidCallback? onSwitchToAll;
  final VoidCallback? onStartConversation;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    String? actionLabel;
    VoidCallback? actionCallback;
    if (period != TokenUsagePeriod.all &&
        period != TokenUsagePeriod.thirtyDays) {
      actionLabel = context.tr('查看近 30 天');
      actionCallback = onSwitchToThirtyDays;
    } else if (period == TokenUsagePeriod.thirtyDays) {
      actionLabel = context.tr('查看全部');
      actionCallback = onSwitchToAll;
    } else if (onStartConversation != null) {
      actionLabel = context.tr('去发起对话');
      actionCallback = onStartConversation;
    }

    return SettingsSurface(
      key: const ValueKey('token-usage-empty-card'),
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 24),
      child: Column(
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(
              Icons.insights_outlined,
              size: 22,
              color: tokens.textMuted,
            ),
          ),
          const SizedBox(height: 10),
          Text(
            period == TokenUsagePeriod.all
                ? context.tr('本周期暂无消耗')
                : '${usageLabel(context, period, selectedDate)} ${context.tr('暂无用量记录')}',
            textAlign: TextAlign.center,
            style: textTheme.titleSmall?.copyWith(
              fontWeight: FontWeight.w600,
              color: tokens.textPrimary,
            ),
          ),
          if (actionLabel != null && actionCallback != null) ...[
            const SizedBox(height: 14),
            FilledButton.tonal(
              onPressed: actionCallback,
              style: FilledButton.styleFrom(
                minimumSize: const Size(120, 44),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
              child: Text(actionLabel),
            ),
          ],
        ],
      ),
    );
  }
}

class TokenUsageSourceBreakdownSection extends StatelessWidget {
  const TokenUsageSourceBreakdownSection({super.key, required this.sources});

  final List<TokenUsageSourceBreakdownModel> sources;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    return TokenUsageSection(
      title: context.tr('来源分布'),
      children: [
        for (var i = 0; i < sources.length; i += 1) ...[
          if (i > 0)
            Divider(
              height: 0.5,
              thickness: 0.5,
              color: tokens.border.withValues(alpha: 0.55),
            ),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 9),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        '${sources[i].id == 'taskbot' ? context.tr('智能体') : sources[i].label}'
                        ' · ${sources[i].sessionCount}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: textTheme.bodySmall?.copyWith(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          fontFeatures: const [FontFeature.tabularFigures()],
                          color: tokens.textPrimary,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      '${formatTokenCount(sources[i].tokens)} · ${sources[i].sharePercent.toStringAsFixed(1)}%',
                      style: textTheme.labelSmall?.copyWith(
                        fontSize: 12,
                        color: tokens.textSecondary,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                LinearProgressIndicator(
                  value: (sources[i].sharePercent / 100).clamp(0.0, 1.0),
                  minHeight: 5,
                  borderRadius: BorderRadius.circular(3),
                  backgroundColor: tokens.surfaceSoft,
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class TokenUsageSection extends StatelessWidget {
  const TokenUsageSection({
    super.key,
    required this.title,
    required this.children,
    this.detail,
    this.trailing,
  });

  final String title;
  final String? detail;
  final Widget? trailing;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final hasDetail = detail != null && detail!.isNotEmpty;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!hasDetail && trailing == null)
          CompactSettingsSectionLabel(title)
        else
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 6),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.labelMedium?.copyWith(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      letterSpacing: 0.15,
                      color: tokens.textMuted,
                    ),
                  ),
                ),
                if (trailing != null) ...[
                  const SizedBox(width: 8),
                  trailing!,
                ] else if (hasDetail) ...[
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      detail!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: textTheme.labelSmall?.copyWith(
                        fontSize: 11.5,
                        color: tokens.textMuted,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        SettingsSurface(
          borderRadius: BorderRadius.circular(20),
          padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: children,
          ),
        ),
      ],
    );
  }
}
