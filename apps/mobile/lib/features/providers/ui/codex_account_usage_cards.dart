part of '../../../screens/codex_account_usage_screen.dart';

class _ProviderUsagePanel extends StatelessWidget {
  const _ProviderUsagePanel({required this.usage});

  final ProviderUsageModel usage;

  @override
  Widget build(BuildContext context) {
    final limit = usage.limit;
    final used = usage.used;
    final ratio = limit != null && limit > 0 && used != null
        ? (used / limit).clamp(0.0, 1.0)
        : null;
    final rows = <Widget>[
      SettingsInfoRow(
        icon: Icons.hub_outlined,
        title: context.tr('Provider'),
        value: usage.providerName ?? context.tr('当前 Provider'),
      ),
      SettingsInfoRow(
        icon: usage.unlimited
            ? Icons.all_inclusive_rounded
            : Icons.account_balance_wallet_outlined,
        title: context.tr('可用额度'),
        value: usage.unlimited
            ? context.tr('不限额')
            : _formatProviderAmount(usage, usage.limit),
      ),
      if (usage.used != null)
        SettingsInfoRow(
          icon: Icons.data_usage_rounded,
          title: context.tr('已用'),
          value: _formatProviderAmount(usage, usage.used),
        ),
      if (!usage.unlimited && usage.remaining != null)
        SettingsInfoRow(
          icon: Icons.savings_outlined,
          title: context.tr('剩余'),
          value: _formatProviderAmount(usage, usage.remaining),
        ),
      if (usage.expiresAt != null)
        SettingsInfoRow(
          icon: Icons.event_available_outlined,
          title: context.tr('到期时间'),
          value: _formatDateTime(usage.expiresAt!),
        ),
      SettingsInfoRow(
        icon: Icons.schedule_rounded,
        title: context.tr('更新时间'),
        value: _formatDateTime(usage.fetchedAt),
      ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SettingsPanel(
          children: [
            for (var index = 0; index < rows.length; index += 1) ...[
              if (index > 0) const SettingsItemGap(),
              rows[index],
            ],
          ],
        ),
        if (ratio != null) ...[
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: ratio,
              minHeight: 7,
              backgroundColor: Theme.of(
                context,
              ).colorScheme.surfaceContainerHighest,
            ),
          ),
        ],
      ],
    );
  }
}

class _RateLimitPanel extends StatelessWidget {
  const _RateLimitPanel({required this.limit, required this.now});

  final CodexRateLimitModel limit;
  final DateTime now;

  @override
  Widget build(BuildContext context) {
    final windows = <({String label, CodexRateLimitWindowModel value})>[
      if (limit.primary != null)
        (label: _windowLabel(context, limit.primary!), value: limit.primary!),
      if (limit.secondary != null)
        (
          label: _windowLabel(context, limit.secondary!),
          value: limit.secondary!,
        ),
    ];
    return SettingsSurface(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(2, 0, 2, 8),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    limit.name ?? limit.id,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                if (limit.planType != null)
                  Text(
                    _planLabel(limit.planType!),
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
              ],
            ),
          ),
          if (windows.isEmpty)
            SettingsNotice(message: context.tr('这个额度没有返回时间窗口。'))
          else
            for (var index = 0; index < windows.length; index += 1) ...[
              if (index > 0) const SizedBox(height: 12),
              _RateLimitWindowRow(
                label: windows[index].label,
                window: windows[index].value,
                now: now,
              ),
            ],
          if (limit.spendControlReached == true ||
              limit.reachedType != null) ...[
            const SizedBox(height: 10),
            SettingsNotice(
              message: limit.spendControlReached == true
                  ? context.tr('当前账号已触发消费限制。')
                  : context.tr('当前额度已到达限制。'),
              tone: SettingsNoticeTone.warning,
            ),
          ],
        ],
      ),
    );
  }
}

class _RateLimitWindowRow extends StatelessWidget {
  const _RateLimitWindowRow({
    required this.label,
    required this.window,
    required this.now,
  });

  final String label;
  final CodexRateLimitWindowModel window;
  final DateTime now;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final resetTime = window.resetTime;
    return Semantics(
      label: '$label ${window.usedPercent}%',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  label,
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(fontWeight: FontWeight.w700),
                ),
              ),
              Text(
                '${window.usedPercent}%',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: colors.onSurfaceVariant,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
          ),
          const SizedBox(height: 7),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: window.usedPercent / 100,
              minHeight: 7,
              backgroundColor: colors.surfaceContainerHighest,
            ),
          ),
          if (resetTime != null) ...[
            const SizedBox(height: 6),
            Text(
              '${context.tr('重置于')} ${_formatDateTime(resetTime)} · '
              '${_relativeTime(context, resetTime, now)}',
              style: Theme.of(
                context,
              ).textTheme.labelSmall?.copyWith(color: colors.onSurfaceVariant),
            ),
          ],
        ],
      ),
    );
  }
}

class _UsageSummaryPanel extends StatelessWidget {
  const _UsageSummaryPanel({required this.summary});

  final CodexAccountUsageSummaryModel summary;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[
      if (summary.lifetimeTokens != null)
        SettingsInfoRow(
          icon: Icons.all_inclusive_rounded,
          title: context.tr('累计 Token'),
          value: formatTokenCount(summary.lifetimeTokens!),
        ),
      if (summary.peakDailyTokens != null)
        SettingsInfoRow(
          icon: Icons.trending_up_rounded,
          title: context.tr('单日峰值'),
          value: formatTokenCount(summary.peakDailyTokens!),
        ),
      if (summary.longestRunningTurnSec != null)
        SettingsInfoRow(
          icon: Icons.timer_outlined,
          title: context.tr('最长任务'),
          value: SessionText.thinkingDuration(
            Duration(seconds: summary.longestRunningTurnSec!),
          ),
        ),
      if (summary.currentStreakDays != null)
        SettingsInfoRow(
          icon: Icons.local_fire_department_outlined,
          title: context.tr('当前连续使用'),
          value: BotMemoryText.accountUsageDays(summary.currentStreakDays!),
        ),
      if (summary.longestStreakDays != null)
        SettingsInfoRow(
          icon: Icons.emoji_events_outlined,
          title: context.tr('最长连续使用'),
          value: BotMemoryText.accountUsageDays(summary.longestStreakDays!),
        ),
    ];
    return SettingsPanel(
      children: [
        for (var index = 0; index < rows.length; index += 1) ...[
          if (index > 0) const SettingsItemGap(),
          rows[index],
        ],
      ],
    );
  }
}
