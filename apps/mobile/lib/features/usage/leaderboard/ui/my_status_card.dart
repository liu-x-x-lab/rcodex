import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';

import '../../../../l10n/app_text.dart';
import '../../../../l10n/domains/leaderboard_translations.dart';
import '../../../../theme/app_theme_tokens.dart';
import '../../../../widgets/settings_surface.dart';
import 'badge_sculpture.dart';

/// 排行榜「我的状态主卡」：严格按 4 种可见性状态自适应呈现（无框暖纸/暖炭分层）。
class LeaderboardMyStatusCard extends StatelessWidget {
  const LeaderboardMyStatusCard({
    super.key,
    required this.board,
    required this.canLocateMe,
    required this.locatingMe,
    required this.freezing,
    required this.isDemo,
    required this.rankRowAnchorKey,
    required this.onTapTier,
    required this.onTapFreeze,
    required this.onTapLocateMe,
    required this.onTapJoin,
    this.catalog,
  });

  final LeaderboardBoardModel board;
  final bool canLocateMe;
  final bool locatingMe;
  final bool freezing;
  final bool isDemo;
  final GlobalKey rankRowAnchorKey;
  final VoidCallback onTapTier;
  final VoidCallback onTapFreeze;
  final VoidCallback onTapLocateMe;
  final VoidCallback onTapJoin;
  final LeaderboardBadgeCatalog? catalog;

  @override
  Widget build(BuildContext context) {
    return switch (board.visibility) {
      LeaderboardVisibility.locked => _buildLockedCard(context),
      LeaderboardVisibility.disabled => _buildDisabledCard(context),
      LeaderboardVisibility.privateOptIn => _buildPrivateCard(context),
      LeaderboardVisibility.publicOptIn => _buildPublicCard(context),
    };
  }

  Widget _buildLockedCard(BuildContext context) {
    final tokens = context.appThemeTokens;
    return SettingsSurface(
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      child: Row(
        children: <Widget>[
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(
              color: tokens.textMuted,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              context.tr('匿名统计已由环境变量锁定'),
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: tokens.textSecondary,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildDisabledCard(BuildContext context) {
    final tokens = context.appThemeTokens;
    return SettingsSurface(
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Row(
            children: <Widget>[
              Icon(
                Icons.bar_chart_rounded,
                size: 20,
                color: tokens.textSecondary,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  context.tr('匿名统计已关闭'),
                  style: Theme.of(context).textTheme.titleSmall?.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          FilledButton(
            key: const ValueKey('leaderboard-disabled-join-btn'),
            onPressed: onTapJoin,
            style: FilledButton.styleFrom(
              minimumSize: const Size.fromHeight(44),
            ),
            child: Text(context.tr('开启并加入公开榜')),
          ),
        ],
      ),
    );
  }

  Widget _buildPrivateCard(BuildContext context) {
    final tokens = context.appThemeTokens;
    final me = board.me;
    final rankStatus = me?.rankStatus;
    final simRank = me?.simulatedRank;

    return SettingsSurface(
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          if (rankStatus != null)
            Row(
              children: <Widget>[
                LeaderboardBadgeSculpture(
                  id: rankStatus.tierId,
                  name: LeaderboardText.tierName(
                    rankStatus.tierId,
                    fallback: rankStatus.tierName,
                  ),
                  size: 48,
                  warning: rankStatus.warning?.active == true,
                  catalog: catalog,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(
                        '${context.tr('模拟段位')} · ${LeaderboardText.tierName(rankStatus.tierId, fallback: rankStatus.tierName)}',
                        style: Theme.of(context).textTheme.titleSmall?.copyWith(
                          color: tokens.textPrimary,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        simRank != null
                            ? '${context.tr('模拟排名')} #$simRank${me?.beatPercent != null ? ' · ${LeaderboardText.beatPercentLabel(me!.beatPercent!)}' : ''}'
                            : '${context.tr('近 7 天')} ${LeaderboardText.formatTokens(rankStatus.rolling7dTokens)}',
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.textSecondary,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            )
          else
            Text(
              context.tr('加入公开榜查看你的全网排名与成就'),
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: tokens.textSecondary,
              ),
            ),
          const SizedBox(height: 12),
          FilledButton(
            key: const ValueKey('leaderboard-private-join-btn'),
            onPressed: onTapJoin,
            style: FilledButton.styleFrom(
              minimumSize: const Size.fromHeight(44),
            ),
            child: Text(context.tr('加入公开榜')),
          ),
        ],
      ),
    );
  }

  Widget _buildPublicCard(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final me = board.me!;
    final rs = me.rankStatus;
    final freeze = rs.freeze;
    final warning = rs.warning;
    final tierTitle = LeaderboardText.tierName(rs.tierId, fallback: rs.tierName);
    final nextGap = rs.nextTierGapTokens;
    final progressRatio =
        (nextGap != null && (rs.rolling7dTokens + nextGap) > 0)
        ? (rs.rolling7dTokens / (rs.rolling7dTokens + nextGap)).clamp(0.0, 1.0)
        : 1.0;

    return SettingsSurface(
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          // 上段：段位雕塑 + 7天进度 + 右对齐休假冻结胶囊（320dp/大字号自动换行防溢出）
          LayoutBuilder(
            builder: (context, constraints) {
              final stackTop =
                  constraints.maxWidth < 290 ||
                  MediaQuery.textScalerOf(context).scale(1) >= 1.35;
              final tierBlock = InkWell(
                borderRadius: BorderRadius.circular(12),
                onTap: onTapTier,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 2),
                  child: Row(
                    children: <Widget>[
                      LeaderboardBadgeSculpture(
                        id: rs.tierId,
                        name: tierTitle,
                        size: 50,
                        warning: warning?.active == true,
                        catalog: catalog,
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Text(
                              tierTitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 15.5,
                                fontWeight: FontWeight.w700,
                                color: tokens.textPrimary,
                              ),
                            ),
                            const SizedBox(height: 5),
                            ClipRRect(
                              borderRadius: BorderRadius.circular(4),
                              child: LinearProgressIndicator(
                                value: progressRatio,
                                minHeight: 4,
                                backgroundColor: tokens.surfaceSoft,
                                valueColor: AlwaysStoppedAnimation<Color>(
                                  isDark
                                      ? const Color(0xFFF06440)
                                      : const Color(0xFFD94E2A),
                                ),
                              ),
                            ),
                            const SizedBox(height: 5),
                            Text(
                              LeaderboardText.tierRollingSummary(
                                rs.rolling7dTokens,
                                rs.percentileTop,
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 11.5,
                                color: tokens.textSecondary,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                            if (rs.nextTierGapTokens != null &&
                                rs.nextTierGapTokens! > 0) ...[
                              const SizedBox(height: 1),
                              Text(
                                LeaderboardText.nextTierGapLabel(
                                  rs.nextTierGapTokens!,
                                ),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 11,
                                  color: tokens.textMuted,
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              );
              final freezePill = _buildFreezePill(context, freeze, isDark);
              if (stackTop) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: <Widget>[
                    tierBlock,
                    const SizedBox(height: 8),
                    Align(
                      alignment: AlignmentDirectional.centerEnd,
                      child: freezePill,
                    ),
                  ],
                );
              }
              return Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: <Widget>[
                  Expanded(child: tierBlock),
                  const SizedBox(width: 10),
                  freezePill,
                ],
              );
            },
          ),

          if (warning != null && warning.active) ...[
            const SizedBox(height: 10),
            Container(
              key: const ValueKey('leaderboard-rank-warning-bar'),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: Color.alphaBlend(
                  freeze.active ? tokens.infoSoft : tokens.warningSoft,
                  tokens.surface,
                ),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Row(
                children: <Widget>[
                  Icon(
                    freeze.active
                        ? Icons.pause_circle_outline_rounded
                        : Icons.warning_amber_rounded,
                    size: 16,
                    color: freeze.active ? tokens.info : tokens.warning,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      freeze.active
                          ? '${context.tr('保级预警')} · ${context.tr('倒计时已暂停')}${warning.gapTokens > 0 ? ' · ${LeaderboardText.warningGapTokensLabel(warning.gapTokens)}' : ''}'
                          : '${context.tr('保级预警')} · ${LeaderboardText.remainingHoursMinutes(warning.remainingMs)}${warning.gapTokens > 0 ? ' · ${LeaderboardText.warningGapTokensLabel(warning.gapTokens)}' : ''}',
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(
                        color: freeze.active ? tokens.info : tokens.warning,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],

          const SizedBox(height: 12),
          Divider(
            height: 0.5,
            thickness: 0.5,
            color: tokens.border.withValues(alpha: 0.55),
          ),
          const SizedBox(height: 12),

          // 中段（排名主行，与上方休假冻结共享右对齐轴，垂直居中对齐）
          KeyedSubtree(
            key: rankRowAnchorKey,
            child: LayoutBuilder(
              builder: (context, constraints) {
                final narrow =
                    constraints.maxWidth < 290 ||
                    MediaQuery.textScalerOf(context).scale(1) >= 1.35;
                final rankCluster = Row(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: <Widget>[
                    Text(
                      me.rank != null ? '#${me.rank}' : '--',
                      style: TextStyle(
                        fontSize: 28,
                        fontWeight: FontWeight.w800,
                        color: tokens.textPrimary,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    const SizedBox(width: 10),
                    Flexible(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(
                            context.tr('我的排名'),
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(color: tokens.textMuted),
                          ),
                          if (me.beatPercent != null)
                            Text(
                              LeaderboardText.beatPercentLabel(me.beatPercent!),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.labelSmall
                                  ?.copyWith(
                                    color: tokens.textSecondary,
                                    fontWeight: FontWeight.w600,
                                    fontFeatures: const [
                                      FontFeature.tabularFigures(),
                                    ],
                                  ),
                            ),
                        ],
                      ),
                    ),
                  ],
                );

                final locateButton = canLocateMe
                    ? _CapsuleActionButton(
                        key: const ValueKey('leaderboard-locate-me-btn'),
                        label: context.tr('定位我'),
                        icon: Icons.my_location_rounded,
                        loading: locatingMe,
                        onPressed: locatingMe ? null : onTapLocateMe,
                      )
                    : null;

                if (narrow && locateButton != null) {
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: <Widget>[
                      rankCluster,
                      const SizedBox(height: 8),
                      Align(
                        alignment: AlignmentDirectional.centerEnd,
                        child: locateButton,
                      ),
                    ],
                  );
                }
                return Row(
                  children: <Widget>[
                    Expanded(child: rankCluster),
                    if (locateButton != null) ...[
                      const SizedBox(width: 8),
                      locateButton,
                    ],
                  ],
                );
              },
            ),
          ),

          const SizedBox(height: 12),

          // 下段：同心圆角 12dp 纯数据 3 列软底栏
          Container(
            padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: IntrinsicHeight(
              child: Row(
                children: <Widget>[
                  Expanded(
                    child: _MetricCell(
                      label: LeaderboardText.periodLabel(board.period),
                      value: LeaderboardText.formatTokens(me.totalTokens),
                    ),
                  ),
                  VerticalDivider(
                    width: 1,
                    thickness: 1,
                    color: tokens.border.withValues(alpha: 0.6),
                  ),
                  Expanded(
                    child: _MetricCell(
                      label: context.tr('距前一名'),
                      value: me.gapToAbove == null
                          ? '--'
                          : LeaderboardText.formatTokens(me.gapToAbove!),
                    ),
                  ),
                  VerticalDivider(
                    width: 1,
                    thickness: 1,
                    color: tokens.border.withValues(alpha: 0.6),
                  ),
                  Expanded(
                    child: _MetricCell(
                      label: context.tr('缓存命中'),
                      value: me.cacheHitPercent == null
                          ? '--'
                          : '${me.cacheHitPercent}%',
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFreezePill(
    BuildContext context,
    LeaderboardRankFreezeModel freeze,
    bool isDark,
  ) {
    final tokens = context.appThemeTokens;
    final active = freeze.active;
    final quota = freeze.quotaRemaining;
    if (active) {
      return Container(
        constraints: const BoxConstraints(minHeight: 34),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: Color.alphaBlend(tokens.infoSoft, tokens.surface),
          borderRadius: BorderRadius.circular(17),
        ),
        alignment: Alignment.center,
        child: Text(
          LeaderboardText.frozenRemainingLabel(freeze.remainingMs),
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: tokens.info,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      );
    }

    final enabled = !freezing && quota > 0;
    return _CapsuleActionButton(
      key: const ValueKey('leaderboard-freeze-btn'),
      label: LeaderboardText.freezeButtonLabel(quota),
      icon: Icons.ac_unit_rounded,
      loading: freezing,
      onPressed: enabled ? onTapFreeze : null,
    );
  }
}

class _CapsuleActionButton extends StatelessWidget {
  const _CapsuleActionButton({
    super.key,
    required this.label,
    required this.icon,
    this.loading = false,
    required this.onPressed,
  });

  final String label;
  final IconData icon;
  final bool loading;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Material(
      color: tokens.surfaceSoft,
      borderRadius: BorderRadius.circular(17),
      child: InkWell(
        borderRadius: BorderRadius.circular(17),
        onTap: onPressed,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44, minWidth: 44),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                if (loading)
                  SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: tokens.textSecondary,
                    ),
                  )
                else
                  Icon(
                    icon,
                    size: 14,
                    color: onPressed == null
                        ? tokens.textMuted.withValues(alpha: 0.5)
                        : tokens.textSecondary,
                  ),
                const SizedBox(width: 5),
                Text(
                  label,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: onPressed == null
                        ? tokens.textMuted.withValues(alpha: 0.5)
                        : tokens.textPrimary,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _MetricCell extends StatelessWidget {
  const _MetricCell({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(
              context,
            ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
          ),
          const SizedBox(height: 3),
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w700,
              color: tokens.textPrimary,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}
