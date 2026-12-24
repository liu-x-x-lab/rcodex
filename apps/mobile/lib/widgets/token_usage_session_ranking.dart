import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/usage_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_theme_tokens.dart';
import 'token_usage_drawer_summary.dart';

class TokenUsageSessionRanking extends StatelessWidget {
  const TokenUsageSessionRanking({
    super.key,
    required this.sessions,
    required this.onOpenSession,
  });

  final List<TokenUsageSessionRankModel> sessions;
  final ValueChanged<String>? onOpenSession;

  @override
  Widget build(BuildContext context) {
    final visible = sessions.take(5).toList(growable: false);
    if (visible.isEmpty) {
      return Text(
        context.tr('这个周期还没有可展示的会话消耗。'),
        style: TextStyle(color: context.appThemeTokens.textMuted),
      );
    }
    final tokens = context.appThemeTokens;
    final maxTokens = visible.first.tokens.clamp(1, 1 << 62);
    return Column(
      children: [
        for (var index = 0; index < visible.length; index += 1) ...[
          if (index > 0)
            Divider(
              height: 0.5,
              thickness: 0.5,
              indent: 32,
              endIndent: 4,
              color: tokens.border.withValues(alpha: 0.55),
            ),
          _RankingRow(
            index: index,
            session: visible[index],
            ratio: visible[index].tokens / maxTokens,
            onTap: onOpenSession == null
                ? null
                : () => onOpenSession!(visible[index].sessionId),
          ),
        ],
      ],
    );
  }
}

class TokenUsageRankingList extends StatelessWidget {
  const TokenUsageRankingList({
    super.key,
    required this.rankings,
    this.onOpenSession,
  });

  final List<TokenUsageRankingModel> rankings;
  final ValueChanged<String>? onOpenSession;

  @override
  Widget build(BuildContext context) {
    final visible = rankings.take(5).toList(growable: false);
    if (visible.isEmpty) {
      return Text(
        context.tr('这个周期还没有可展示的排行。'),
        style: TextStyle(color: context.appThemeTokens.textMuted),
      );
    }
    final tokens = context.appThemeTokens;
    final maxTokens = visible.first.tokens.clamp(1, 1 << 62);
    return Column(
      children: [
        for (var index = 0; index < visible.length; index += 1) ...[
          if (index > 0)
            Divider(
              height: 0.5,
              thickness: 0.5,
              indent: 32,
              endIndent: 4,
              color: tokens.border.withValues(alpha: 0.55),
            ),
          _GenericRankingRow(
            index: index,
            row: visible[index],
            ratio: visible[index].tokens / maxTokens,
            onTap: visible[index].sessionId == null || onOpenSession == null
                ? null
                : () => onOpenSession!(visible[index].sessionId!),
          ),
        ],
      ],
    );
  }
}

class _GenericRankingRow extends StatelessWidget {
  const _GenericRankingRow({
    required this.index,
    required this.row,
    required this.ratio,
    required this.onTap,
  });
  final int index;
  final TokenUsageRankingModel row;
  final double ratio;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    final isInteractive = onTap != null;
    final content = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 48),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 10),
        child: Row(
          children: [
            SizedBox(
              width: 24,
              child: Text(
                '${index + 1}',
                textAlign: TextAlign.center,
                style: textTheme.labelMedium?.copyWith(
                  fontWeight: index < 3 ? FontWeight.w700 : FontWeight.w500,
                  color: index == 0 ? tokens.primary : tokens.textMuted,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          row.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: textTheme.bodyMedium?.copyWith(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w600,
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          row.estimatedCostUsd != null
                              ? '${formatTokenCount(row.tokens)} · \$${row.estimatedCostUsd!.toStringAsFixed(2)}'
                              : formatTokenCount(row.tokens),
                          textAlign: TextAlign.end,
                          style: textTheme.bodySmall?.copyWith(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: tokens.textPrimary,
                            fontFeatures: const [
                              FontFeature.tabularFigures(),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 5),
                  LinearProgressIndicator(
                    value: ratio.clamp(0, 1),
                    minHeight: 5,
                    borderRadius: BorderRadius.circular(3),
                    backgroundColor: tokens.surfaceSoft,
                  ),
                  const SizedBox(height: 4),
                  Text(
                    _rankingSubtitle(row),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.labelSmall?.copyWith(
                      fontSize: 11.5,
                      color: tokens.textMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
            ),
            if (isInteractive) ...[
              const SizedBox(width: 6),
              Icon(
                Icons.chevron_right_rounded,
                size: 18,
                color: tokens.textMuted,
              ),
            ],
          ],
        ),
      ),
    );
    if (!isInteractive) return content;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: content,
    );
  }
}

class _RankingRow extends StatelessWidget {
  const _RankingRow({
    required this.index,
    required this.session,
    required this.ratio,
    required this.onTap,
  });

  final int index;
  final TokenUsageSessionRankModel session;
  final double ratio;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final textTheme = Theme.of(context).textTheme;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 10),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                width: 24,
                child: Text(
                  '${index + 1}',
                  textAlign: TextAlign.center,
                  style: textTheme.labelMedium?.copyWith(
                    fontWeight: index < 3 ? FontWeight.w700 : FontWeight.w500,
                    color: index == 0 ? tokens.primary : tokens.textMuted,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            session.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: textTheme.bodyMedium?.copyWith(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w600,
                              color: tokens.textPrimary,
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Flexible(
                          child: Text(
                            formatTokenCount(session.tokens),
                            textAlign: TextAlign.end,
                            style: textTheme.bodySmall?.copyWith(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w700,
                              color: tokens.textPrimary,
                              fontFeatures: const [
                                FontFeature.tabularFigures(),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 5),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(3),
                      child: SizedBox(
                        height: 5,
                        child: LinearProgressIndicator(
                          value: ratio.clamp(0, 1),
                          backgroundColor: tokens.surfaceSoft,
                          valueColor: AlwaysStoppedAnimation<Color>(
                            index == 0 ? tokens.primary : tokens.accent,
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      session.workspacePath,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: textTheme.labelSmall?.copyWith(
                        fontSize: 11.5,
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              if (onTap != null) ...[
                const SizedBox(width: 6),
                Icon(
                  Icons.chevron_right_rounded,
                  size: 18,
                  color: tokens.textMuted,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

String _rankingSubtitle(TokenUsageRankingModel row) {
  final parts = <String>[];
  if (row.sublabel.isNotEmpty) parts.add(row.sublabel);
  if (row.count > 1) parts.add(UsageText.tokenUsageSessionCount(row.count));
  final pricing = row.unitPricing;
  if (pricing != null) {
    final cachePart = pricing.cacheRead != null
        ? ' / 缓 \$${pricing.cacheRead!.toStringAsFixed(pricing.cacheRead! >= 1 ? 2 : 3)}'
        : '';
    parts.add(
      '入 \$${pricing.input.toStringAsFixed(pricing.input >= 1 ? 2 : 3)}$cachePart / 出 \$${pricing.output.toStringAsFixed(pricing.output >= 1 ? 2 : 3)} /1M',
    );
  }
  return parts.join(' · ');
}
