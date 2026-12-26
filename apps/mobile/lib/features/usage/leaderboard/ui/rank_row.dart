import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';

import '../../../../l10n/app_text.dart';
import '../../../../l10n/domains/leaderboard_translations.dart';
import '../../../../theme/app_motion.dart';
import '../../../../theme/app_theme_tokens.dart';
import '../data/leaderboard_avatar_service.dart';
import 'badge_sculpture.dart';
import 'leaderboard_avatar.dart';

/// 公开榜单三层舒展行（Row 1 身份+算力 / Row 2 荣誉+效率 / Row 3 通栏细轨）。
/// 320dp 窄屏隐藏段位文字留雕塑，确保昵称、徽章、命中率与连胜零截断。
class LeaderboardRankRow extends StatelessWidget {
  const LeaderboardRankRow({
    super.key,
    required this.row,
    required this.maxTokensInBoard,
    required this.config,
    required this.avatarService,
    required this.onTap,
    this.highlighted = false,
    this.catalog,
  });

  final LeaderboardRowModel row;
  final int maxTokensInBoard;
  final AuthConfig config;
  final LeaderboardAvatarService avatarService;
  final VoidCallback onTap;
  final bool highlighted;
  final LeaderboardBadgeCatalog? catalog;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final brandDot = isDark ? const Color(0xFFF06440) : const Color(0xFFD94E2A);
    final isTop3 = row.rank >= 1 && row.rank <= 3;
    final ratio = maxTokensInBoard > 0
        ? (row.totalTokens / maxTokensInBoard).clamp(0.0, 1.0)
        : 0.0;

    final baseBg = row.isMe
        ? Color.alphaBlend(brandDot.withValues(alpha: 0.06), tokens.surface)
        : tokens.surface;
    final targetBg = highlighted
        ? Color.alphaBlend(brandDot.withValues(alpha: 0.16), tokens.surface)
        : baseBg;

    final cachePercent = row.cacheHitPercent;
    final efficiencyColor = cachePercent == null
        ? tokens.textMuted
        : cachePercent >= 70
        ? tokens.success
        : cachePercent < 40
        ? tokens.warning
        : tokens.textSecondary;

    return RepaintBoundary(
      child: AnimatedContainer(
        duration: AppMotion.isReduced(context)
            ? Duration.zero
            : const Duration(milliseconds: 600),
        curve: Curves.easeOutCubic,
        color: targetBg,
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            key: ValueKey('leaderboard-row-${row.rank}'),
            onTap: onTap,
            child: Stack(
              children: <Widget>[
                if (row.isMe)
                  PositionedDirectional(
                    start: 0,
                    top: 6,
                    bottom: 6,
                    width: 3,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: brandDot,
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                  ),
                Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 14, 12),
                  child: LayoutBuilder(
                    builder: (context, constraints) {
                      final isNarrow = constraints.maxWidth < 310;
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: <Widget>[
                          // Row 1: 序数 + 圆形头像 + 独占昵称 + Token 大字
                          Row(
                            children: <Widget>[
                              SizedBox(
                                width: 24,
                                child: Text(
                                  '${row.rank}',
                                  textAlign: TextAlign.center,
                                  style: TextStyle(
                                    fontSize: isTop3 ? 15 : 13,
                                    fontWeight: isTop3
                                        ? FontWeight.w800
                                        : FontWeight.w600,
                                    color: _rankOrdinalColor(
                                      row.rank,
                                      tokens,
                                      isDark,
                                    ),
                                    fontFeatures: const [
                                      FontFeature.tabularFigures(),
                                    ],
                                  ),
                                ),
                              ),
                              const SizedBox(width: 9),
                              LeaderboardDeveloperAvatar(
                                identity: row.identity,
                                config: config,
                                avatarService: avatarService,
                                size: isTop3 ? 38 : 34,
                                rank: row.rank,
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Row(
                                  children: <Widget>[
                                    Flexible(
                                      child: Text(
                                        row.identity.displayName,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontSize: 14.5,
                                          fontWeight: FontWeight.w600,
                                          color: tokens.textPrimary,
                                        ),
                                      ),
                                    ),
                                    if (row.isMe) ...[
                                      const SizedBox(width: 5),
                                      Container(
                                        key: const ValueKey(
                                          'leaderboard-me-badge',
                                        ),
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 6,
                                          vertical: 1.5,
                                        ),
                                        decoration: BoxDecoration(
                                          // 实底 + 高对比度前景字，满足亮/暗双主题 WCAG AA >= 4.5:1
                                          color: isDark
                                              ? brandDot
                                              : const Color(0xFFC24120),
                                          borderRadius: BorderRadius.circular(
                                            5,
                                          ),
                                        ),
                                        child: Text(
                                          context.tr('我'),
                                          style: TextStyle(
                                            fontSize: 10.5,
                                            fontWeight: FontWeight.w700,
                                            color: isDark
                                                ? tokens.onDarkAction
                                                : Colors.white,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                              const SizedBox(width: 8),
                              Text(
                                LeaderboardText.formatTokens(row.totalTokens),
                                style: TextStyle(
                                  fontSize: isTop3 ? 16.5 : 15,
                                  fontWeight: isTop3
                                      ? FontWeight.w800
                                      : FontWeight.w700,
                                  color: tokens.textPrimary,
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),

                          // Row 2: 荣誉组 + 效率组（左缩进 33dp 齐平头像左缘）
                          Padding(
                            padding: const EdgeInsetsDirectional.only(
                              start: 33,
                            ),
                            child: Wrap(
                              alignment: WrapAlignment.spaceBetween,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              spacing: 8,
                              runSpacing: 4,
                              children: <Widget>[
                                _buildHonorGroup(context, isNarrow),
                                Text.rich(
                                  TextSpan(
                                    children: <InlineSpan>[
                                      TextSpan(
                                        text: LeaderboardText.cacheHitLabel(
                                          cachePercent,
                                        ),
                                        style: TextStyle(
                                          color: efficiencyColor,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                      TextSpan(
                                        text:
                                            ' · ${LeaderboardText.streakShortLabel(row.streakDays)}',
                                        style: TextStyle(
                                          color: tokens.textMuted,
                                          fontWeight: FontWeight.w500,
                                        ),
                                      ),
                                    ],
                                  ),
                                  style: const TextStyle(
                                    fontSize: 11.5,
                                    fontFeatures: <FontFeature>[
                                      FontFeature.tabularFigures(),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 7),

                          // Row 3: 通栏极细算力底轨（2.5dp 高）
                          Padding(
                            padding: const EdgeInsetsDirectional.only(
                              start: 33,
                            ),
                            child: ClipRRect(
                              borderRadius: BorderRadius.circular(2),
                              child: LinearProgressIndicator(
                                value: ratio,
                                minHeight: 2.5,
                                backgroundColor: tokens.surfaceSoft,
                                valueColor: AlwaysStoppedAnimation<Color>(
                                  row.isMe
                                      ? brandDot
                                      : tokens.textMuted.withValues(
                                          alpha: 0.35,
                                        ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildHonorGroup(BuildContext context, bool isNarrow) {
    final tokens = context.appThemeTokens;
    final tierTitle = LeaderboardText.tierName(
      row.rankTierId,
      fallback: row.rankTierName,
    );
    final crowns = row.heldCrownIds.take(2).toList(growable: false);
    final badges = row.equippedBadges.take(3).toList(growable: false);
    final hasExtra = crowns.isNotEmpty || badges.isNotEmpty;

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        LeaderboardBadgeSculpture(
          id: row.rankTierId,
          name: tierTitle,
          size: 18,
          warning: row.rankWarning,
          catalog: catalog,
        ),
        if (!isNarrow) ...[
          const SizedBox(width: 4),
          Text(
            tierTitle,
            style: TextStyle(
              fontSize: 11.5,
              fontWeight: FontWeight.w600,
              color: tokens.textSecondary,
            ),
          ),
        ],
        if (hasExtra) ...[
          Container(
            width: 1,
            height: 10,
            margin: const EdgeInsets.symmetric(horizontal: 6),
            color: tokens.border,
          ),
          for (final crownId in crowns) ...[
            LeaderboardBadgeSculpture(
              id: crownId,
              size: 16,
              catalog: catalog,
            ),
            const SizedBox(width: 3),
          ],
          for (final badge in badges) ...[
            LeaderboardBadgeSculpture(
              id: badge.id,
              name: LeaderboardText.badgeName(badge.id, fallback: badge.name),
              stage: badge.stage ?? 1,
              size: 18,
              catalog: catalog,
            ),
            const SizedBox(width: 3),
          ],
        ],
      ],
    );
  }
}

Color _rankOrdinalColor(int rank, AppThemeTokens tokens, bool isDark) {
  return switch (rank) {
    1 => isDark ? const Color(0xFFE6BF63) : const Color(0xFF9A6F12),
    2 => isDark ? const Color(0xFFCBD5E1) : const Color(0xFF5A6270),
    3 => isDark ? const Color(0xFFDCA07A) : const Color(0xFF934B27),
    _ => tokens.textMuted,
  };
}
