part of 'provider_quota_card.dart';

extension on _ProviderQuotaCardState {
  Widget _buildContent(BuildContext context) {
    final item = widget.item;
    final compact = widget.compact;
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final noteStyle = (compact ? textTheme.labelSmall : textTheme.bodySmall)
        ?.copyWith(color: tokens.textMuted);

    if (item.refreshing &&
        item.windows.isEmpty &&
        item.balance == null &&
        item.antigravity?.groups.isNotEmpty != true) {
      return const SizedBox.shrink();
    }
    if (item.error != null &&
        item.windows.isEmpty &&
        item.antigravity?.groups.isNotEmpty != true) {
      return Text(
        context.tr(item.error!),
        style: (compact ? textTheme.labelSmall : textTheme.bodySmall)?.copyWith(
          color: tokens.danger,
        ),
      );
    }

    if (item.kind == 'rate-limits') {
      if (item.windows.isEmpty) {
        return Text(context.tr('已登录，暂无窗口限额数据'), style: noteStyle);
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (item.error != null)
            Text(
              context.tr('刷新失败，当前显示上次读取的数据。'),
              style: noteStyle?.copyWith(color: tokens.danger),
            ),
          for (var i = 0; i < item.windows.length; i++)
            Padding(
              padding: EdgeInsets.only(top: i == 0 ? 0 : (compact ? 6 : 8)),
              child: ProviderQuotaMeterRow(
                label: formatProviderRateWindowLabel(context, item.windows[i]),
                usedPercent: item.windows[i].usedPercent,
                resetAt: item.windows[i].resetsAt,
                compact: compact,
              ),
            ),
        ],
      );
    }

    if (item.kind == 'balance' && item.balance != null) {
      final snap = item.balance!;
      final text = snap.unlimited
          ? context.tr('不限额')
          : '${context.tr('剩余')} ${_formatBalanceAmount(snap, snap.remaining)} / ${_formatBalanceAmount(snap, snap.limit)}';
      return Text(
        text,
        style: (compact ? textTheme.bodySmall : textTheme.bodyMedium)?.copyWith(
          fontWeight: FontWeight.w700,
          color: tokens.textPrimary,
        ),
      );
    }

    if (item.kind == 'antigravity' && item.antigravity != null) {
      final agy = item.antigravity!;
      if (agy.groups.isEmpty) {
        return Text(
          context.tr(agy.note ?? '请先完成官方授权登录或配置额度查询'),
          style: noteStyle,
        );
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var g = 0; g < agy.groups.length; g++) ...[
            if (g > 0) SizedBox(height: compact ? 8 : 10),
            if (agy.groups[g].name.isNotEmpty) ...[
              Text(
                agy.groups[g].name,
                style: (compact ? textTheme.labelSmall : textTheme.labelMedium)
                    ?.copyWith(
                      color: tokens.textSecondary,
                      fontWeight: FontWeight.w700,
                    ),
              ),
              SizedBox(height: compact ? 4 : 6),
            ],
            for (var b = 0; b < agy.groups[g].buckets.length; b++)
              Padding(
                padding: EdgeInsets.only(top: b == 0 ? 0 : (compact ? 6 : 8)),
                child: ProviderQuotaMeterRow(
                  label: _antigravityBucketLabel(
                    context,
                    agy.groups[g].buckets[b],
                  ),
                  usedPercent: agy.groups[g].buckets[b].usedPercent,
                  remainingPercentOverride:
                      agy.groups[g].buckets[b].remainingPercent,
                  resetAt: agy.groups[g].buckets[b].resetTime,
                  fullWhenHundredRemaining: true,
                  compact: compact,
                ),
              ),
          ],
        ],
      );
    }

    return Text(context.tr('请先完成官方授权登录或配置额度查询'), style: noteStyle);
  }
}

class ProviderQuotaMeterRow extends StatelessWidget {
  const ProviderQuotaMeterRow({
    super.key,
    required this.label,
    required this.usedPercent,
    required this.compact,
    this.remainingPercentOverride,
    this.resetAt,
    this.fullWhenHundredRemaining = false,
    this.showUsedPercent = false,
    this.accountDetail = false,
  });

  final String label;
  final double usedPercent;
  final bool compact;
  final double? remainingPercentOverride;
  final DateTime? resetAt;
  final bool fullWhenHundredRemaining;
  final bool showUsedPercent;
  final bool accountDetail;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final used = usedPercent.round().clamp(0, 100);
    final remaining =
        remainingPercentOverride?.round().clamp(0, 100) ?? (100 - used);
    final resetText = _formatQuotaResetCountdown(resetAt);
    final rightLabel = resetText.isNotEmpty
        ? '${context.tr('重置')} $resetText'
        : (fullWhenHundredRemaining && remaining >= 100
              ? context.tr('满额')
              : '');
    final leftLabel = showUsedPercent
        ? '$label · ${context.tr('剩余')} $remaining% · ${context.tr('已用')} $used%'
        : '$label · ${context.tr('剩余')} $remaining%';
    // 统一「剩余/电量模型」配色：>30% 绿色，10%~30% 琥珀色，<=10% 红色。
    final fillColor = accountDetail
        ? (remaining == 0
              ? tokens.danger
              : remaining <= 15
              ? tokens.warning
              : tokens.primary)
        : remaining <= 10
        ? tokens.danger
        : remaining <= 30
        ? tokens.warning
        : tokens.success;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          spacing: 6,
          children: [
            Text(
              leftLabel,
              style: (compact ? textTheme.labelSmall : textTheme.bodySmall)
                  ?.copyWith(
                    fontFeatures: const [FontFeature.tabularFigures()],
                    fontSize: accountDetail ? 12 : null,
                    color: tokens.textSecondary,
                    fontWeight: FontWeight.w600,
                  ),
            ),
            if (rightLabel.isNotEmpty)
              Text(
                rightLabel,
                style: textTheme.labelSmall?.copyWith(
                  fontSize: accountDetail
                      ? 12
                      : compact
                      ? 10.5
                      : 11,
                  color: tokens.textMuted,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
          ],
        ),
        SizedBox(height: compact ? 4 : 5),
        ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: SizedBox(
            height: accountDetail
                ? 4
                : compact
                ? 4.5
                : 6,
            child: LinearProgressIndicator(
              value: (remaining / 100).clamp(0.0, 1.0),
              backgroundColor: accountDetail
                  ? tokens.surfaceRaised
                  : tokens.border.withValues(alpha: 0.7),
              valueColor: AlwaysStoppedAnimation<Color>(fillColor),
            ),
          ),
        ),
      ],
    );
  }
}

String formatProviderRateWindowLabel(
  BuildContext context,
  ProviderQuotaRateLimitWindow window, {
  bool preferWeeklyLabel = false,
}) {
  final mins = window.windowDurationMins;
  if (mins != null && mins > 0) {
    if (mins == 300) return '5h';
    if (preferWeeklyLabel && mins == 10080) return context.tr('周额度');
    if (mins >= 1440) {
      return '${(mins / 1440).round()}d';
    }
    return '${(mins / 60).round()}h';
  }
  return window.period == 'primary' ? context.tr('主窗口') : context.tr('次窗口');
}

String _antigravityBucketLabel(
  BuildContext context,
  ProviderQuotaAntigravityBucket bucket,
) {
  if (bucket.window == 'weekly') {
    return context.tr('周额度');
  }
  if (bucket.window == '5h') {
    return '5h';
  }
  if (bucket.window.isNotEmpty) {
    return bucket.window;
  }
  return bucket.name;
}

String _formatQuotaResetCountdown(DateTime? resetsAt) {
  if (resetsAt == null) return '';
  final diffMin = resetsAt
      .difference(DateTime.now())
      .inMinutes
      .clamp(0, 1000000);
  if (diffMin < 60) return '${diffMin}m';
  final hours = diffMin ~/ 60;
  final mins = diffMin % 60;
  if (hours < 24) return mins > 0 ? '${hours}h ${mins}m' : '${hours}h';
  final days = hours ~/ 24;
  return '${days}d ${hours % 24}h';
}

String _formatCheckedAgo(String? iso) {
  if (iso == null || iso.trim().isEmpty) return '';
  final dt = DateTime.tryParse(iso.trim());
  if (dt == null) return '';
  final diffMin = DateTime.now().difference(dt).inMinutes;
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return '$diffMin分钟前';
  final hours = diffMin ~/ 60;
  if (hours < 24) return '$hours小时前';
  return '${hours ~/ 24}天前';
}

String _formatBalanceAmount(ProviderQuotaBalanceSnapshot snap, double? value) {
  if (value == null || !value.isFinite) return '--';
  if (snap.unit == ProviderUsageUnit.tokens) {
    return '${value.round()} tokens';
  }
  final symbol =
      snap.unitSymbol ?? (snap.unit == ProviderUsageUnit.cny ? '¥' : r'$');
  return '$symbol${value.toStringAsFixed(2)}';
}
