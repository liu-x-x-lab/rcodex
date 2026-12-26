import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';

import '../../../../l10n/app_text.dart';
import '../../../../l10n/domains/leaderboard_translations.dart';
import '../../../../theme/app_motion.dart';
import '../../../../theme/app_theme_tokens.dart';
import '../../../../widgets/settings_segmented_control.dart';
import '../../../../widgets/settings_surface.dart';
import '../data/leaderboard_avatar_service.dart';
import '../state/board_controller.dart';
import 'badge_sculpture.dart';
import 'crown_strip.dart';
import 'my_status_card.dart';
import 'rank_row.dart';

/// 排行榜主视图：全状态闭环（加载骨架 / 空态 / 离线过期横幅 / 旧版降级 / 榜单三层行 / 分页）。
class LeaderboardBoardView extends StatelessWidget {
  const LeaderboardBoardView({
    super.key,
    required this.controller,
    required this.config,
    required this.avatarService,
    required this.rankRowAnchorKey,
    required this.meRowKey,
    required this.highlightedMyRow,
    required this.onTapTier,
    required this.onTapFreeze,
    required this.onTapLocateMe,
    required this.onTapJoin,
    required this.onTapCrown,
    required this.onTapDeveloper,
    required this.onBackToPersonal,
    this.catalog,
  });

  final LeaderboardBoardController controller;
  final AuthConfig config;
  final LeaderboardAvatarService avatarService;
  final GlobalKey rankRowAnchorKey;
  final GlobalKey meRowKey;
  final bool highlightedMyRow;
  final VoidCallback onTapTier;
  final VoidCallback onTapFreeze;
  final VoidCallback onTapLocateMe;
  final VoidCallback onTapJoin;
  final ValueChanged<LeaderboardCrownItemModel> onTapCrown;
  final ValueChanged<LeaderboardRowModel> onTapDeveloper;
  final VoidCallback onBackToPersonal;
  final LeaderboardBadgeCatalog? catalog;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final status = controller.status;
    final board = controller.board;

    if (status == LeaderboardLoadStatus.unsupported) {
      return SettingsSurface(
        borderRadius: BorderRadius.circular(20),
        padding: const EdgeInsets.all(24),
        child: Column(
          children: <Widget>[
            Icon(Icons.leaderboard_outlined, size: 36, color: tokens.textMuted),
            const SizedBox(height: 10),
            Text(
              context.tr('当前服务端暂未启用排行榜功能'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleSmall?.copyWith(
                color: tokens.textPrimary,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 14),
            FilledButton.tonal(
              key: const ValueKey('leaderboard-unsupported-back-btn'),
              onPressed: onBackToPersonal,
              style: FilledButton.styleFrom(
                minimumSize: const Size(140, 44),
              ),
              child: Text(context.tr('返回个人统计')),
            ),
          ],
        ),
      );
    }

    if ((status == LeaderboardLoadStatus.loading ||
            status == LeaderboardLoadStatus.idle) &&
        board == null) {
      return const _LeaderboardSkeleton();
    }

    if (status == LeaderboardLoadStatus.error && board == null) {
      return SettingsSurface(
        borderRadius: BorderRadius.circular(20),
        padding: const EdgeInsets.all(24),
        child: Column(
          children: <Widget>[
            Icon(Icons.cloud_off_rounded, size: 34, color: tokens.danger),
            const SizedBox(height: 10),
            Text(
              controller.errorMessage ?? context.tr('暂时无法连接榜单服务'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: tokens.textSecondary,
              ),
            ),
            const SizedBox(height: 14),
            FilledButton(
              key: const ValueKey('leaderboard-retry-btn'),
              onPressed: () => controller.load(forceRefresh: true),
              style: FilledButton.styleFrom(
                minimumSize: const Size(120, 44),
              ),
              child: Text(context.tr('重试')),
            ),
          ],
        ),
      );
    }

    final data = board!;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        if (status == LeaderboardLoadStatus.stale) ...[
          _StaleBanner(
            message: controller.errorMessage ?? context.tr('当前展示数据可能不是最新'),
            onRetry: () => controller.load(forceRefresh: true),
          ),
          const SizedBox(height: 10),
        ],

        // 1. 我的状态主卡
        LeaderboardMyStatusCard(
          board: data,
          canLocateMe: controller.canLocateMe,
          locatingMe: controller.locatingMe,
          freezing: controller.freezing,
          isDemo: config.isDemo,
          rankRowAnchorKey: rankRowAnchorKey,
          onTapTier: onTapTier,
          onTapFreeze: onTapFreeze,
          onTapLocateMe: onTapLocateMe,
          onTapJoin: onTapJoin,
          catalog: catalog,
        ),

        // 2. 全服流动王冠带
        if (data.crowns.isNotEmpty) ...[
          const SizedBox(height: 10),
          LeaderboardCrownStrip(
            crowns: data.crowns,
            onTapCrown: onTapCrown,
            catalog: catalog,
          ),
        ],

        const SizedBox(height: 14),

        // 3. 周期切换与人数
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            SettingsSegmentedControl<LeaderboardPeriod>(
              key: const ValueKey('leaderboard-period-segmented'),
              compact: true,
              segments: <ButtonSegment<LeaderboardPeriod>>[
                ButtonSegment<LeaderboardPeriod>(
                  value: LeaderboardPeriod.today,
                  label: Text(context.tr('今日榜')),
                ),
                ButtonSegment<LeaderboardPeriod>(
                  value: LeaderboardPeriod.week,
                  label: Text(context.tr('本周榜')),
                ),
                ButtonSegment<LeaderboardPeriod>(
                  value: LeaderboardPeriod.all,
                  label: Text(context.tr('总榜')),
                ),
              ],
              selected: <LeaderboardPeriod>{controller.period},
              onSelectionChanged: (set) {
                if (set.isNotEmpty) controller.selectPeriod(set.first);
              },
            ),
            const SizedBox(height: 8),
            Row(
              children: <Widget>[
                Expanded(
                  child: Text(
                    LeaderboardText.participantsCount(data.publicCount),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: tokens.textMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
                if (data.windowLabel.isNotEmpty) ...[
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      data.windowLabel,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: TextAlign.end,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ],
        ),

        const SizedBox(height: 8),

        // 4. 公开榜单无框大面板
        data.items.isEmpty
            ? _buildEmptyBoardCard(context, data)
            : ClipRRect(
                borderRadius: BorderRadius.circular(20),
                child: DecoratedBox(
                  decoration: BoxDecoration(color: tokens.surface),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: <Widget>[
                      for (var i = 0; i < data.items.length; i += 1) ...[
                        if (i > 0)
                          Divider(
                            height: 0.5,
                            thickness: 0.5,
                            indent: 46,
                            color: tokens.border.withValues(alpha: 0.6),
                          ),
                        KeyedSubtree(
                          key: data.items[i].isMe ? meRowKey : null,
                          child: LeaderboardRankRow(
                            row: data.items[i],
                            maxTokensInBoard: data.maxTokensInBoard,
                            config: config,
                            avatarService: avatarService,
                            highlighted:
                                data.items[i].isMe && highlightedMyRow,
                            onTap: () => onTapDeveloper(data.items[i]),
                            catalog: catalog,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),

        // 5. 底部分页栏
        if (data.totalPages > 1) ...[
          const SizedBox(height: 12),
          Wrap(
            alignment: WrapAlignment.center,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 8,
            runSpacing: 4,
            children: <Widget>[
              TextButton(
                key: const ValueKey('leaderboard-prev-page-btn'),
                onPressed: controller.page > 1
                    ? () => controller.goToPage(controller.page - 1)
                    : null,
                style: TextButton.styleFrom(
                  minimumSize: const Size(76, 44),
                ),
                child: Text(context.tr('上一页')),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: Text(
                  LeaderboardText.pageIndicator(
                    controller.page,
                    data.totalPages,
                  ),
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: tokens.textSecondary,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              TextButton(
                key: const ValueKey('leaderboard-next-page-btn'),
                onPressed: controller.page < data.totalPages
                    ? () => controller.goToPage(controller.page + 1)
                    : null,
                style: TextButton.styleFrom(
                  minimumSize: const Size(76, 44),
                ),
                child: Text(context.tr('下一页')),
              ),
            ],
          ),
        ],
      ],
    );
  }

  Widget _buildEmptyBoardCard(
    BuildContext context,
    LeaderboardBoardModel data,
  ) {
    final tokens = context.appThemeTokens;
    final canJoin = data.canSuggestJoin;
    return SettingsSurface(
      borderRadius: BorderRadius.circular(20),
      padding: const EdgeInsets.all(24),
      child: Column(
        children: <Widget>[
          Icon(Icons.emoji_events_outlined, size: 32, color: tokens.textMuted),
          const SizedBox(height: 10),
          Text(
            context.tr('暂无公开排名'),
            style: Theme.of(context).textTheme.titleSmall?.copyWith(
              color: tokens.textPrimary,
              fontWeight: FontWeight.w600,
            ),
          ),
          if (!canJoin) ...[
            const SizedBox(height: 6),
            Text(
              context.tr('当前周期暂无数据，可切换其他周期查看'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.textSecondary,
              ),
            ),
          ],
          if (canJoin) ...[
            const SizedBox(height: 14),
            FilledButton(
              onPressed: onTapJoin,
              style: FilledButton.styleFrom(
                minimumSize: const Size(140, 44),
              ),
              child: Text(context.tr('加入公开榜')),
            ),
          ],
        ],
      ),
    );
  }
}

class _StaleBanner extends StatelessWidget {
  const _StaleBanner({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: Color.alphaBlend(tokens.dangerSoft, tokens.surface),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        children: <Widget>[
          Icon(Icons.error_outline_rounded, size: 18, color: tokens.danger),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.danger,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          TextButton(
            onPressed: onRetry,
            style: TextButton.styleFrom(
              foregroundColor: tokens.danger,
              minimumSize: const Size(52, 44),
            ),
            child: Text(context.tr('重试')),
          ),
        ],
      ),
    );
  }
}

class _LeaderboardSkeleton extends StatefulWidget {
  const _LeaderboardSkeleton();

  @override
  State<_LeaderboardSkeleton> createState() => _LeaderboardSkeletonState();
}

class _LeaderboardSkeletonState extends State<_LeaderboardSkeleton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
    value: 0.6,
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (AppMotion.shouldRunAmbientLoop(context)) {
      if (!_pulse.isAnimating) _pulse.repeat(reverse: true);
    } else {
      _pulse.stop();
      _pulse.value = 0.6;
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return AnimatedBuilder(
      animation: _pulse,
      builder: (context, child) {
        final alpha = 0.45 + _pulse.value * 0.3;
        return Opacity(opacity: alpha, child: child);
      },
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Container(
            height: 148,
            decoration: BoxDecoration(
              color: tokens.surface,
              borderRadius: BorderRadius.circular(20),
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: <Widget>[
              for (var i = 0; i < 2; i += 1) ...[
                if (i > 0) const SizedBox(width: 10),
                Expanded(
                  child: Container(
                    height: 106,
                    decoration: BoxDecoration(
                      color: tokens.surface,
                      borderRadius: BorderRadius.circular(18),
                    ),
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: 12),
          Container(
            height: 320,
            decoration: BoxDecoration(
              color: tokens.surface,
              borderRadius: BorderRadius.circular(20),
            ),
          ),
        ],
      ),
    );
  }
}
