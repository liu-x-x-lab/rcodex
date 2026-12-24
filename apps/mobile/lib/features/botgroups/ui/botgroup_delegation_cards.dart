import 'dart:async';

import 'package:flutter/material.dart';

import '../../../di/app_scope.dart';
import '../../../l10n/app_text.dart';
import '../../../models/botgroup.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../theme/app_wallpaper_probe.dart';
import '../../../widgets/botgroups/botgroup_delegation_matcher.dart';
import '../../../widgets/botgroups/botgroup_live_trace_parser.dart';
import '../../../widgets/botgroups/botgroup_workflow_cards.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';

import 'botgroup_mention_rich_text.dart';

part 'botgroup_delegation_card_widgets.dart';
part 'botgroup_delegation_resolution.dart';
part 'botgroup_delegation_surface.dart';

/// 在派发消息之后的同一轮群消息中检查被委派成员是否已输出回复（复用 `findDelegationReply`）。
BotGroupMessageModel? findBotGroupHandoffReply({
  required int dispatchSeq,
  String? targetBotId,
  String? targetName,
  required List<BotGroupMessageModel> messages,
  List<BotGroupMemberModel> members = const [],
}) {
  return findDelegationReply(
    dispatchSeq: dispatchSeq,
    targetBotId: targetBotId,
    targetName: targetName,
    messages: messages,
    members: members,
  );
}

/// 协作委派折叠卡组（对齐 Console `BotGroupDelegationCards`）：
/// - 使用 `findDelegationReply` / `findDelegationLiveActivity` 精确归属；
/// - 有 `waiting_approval` 时强制展开；进行中默认展开；全部完成后 600ms 自动平滑折叠；
/// - 点击已完成子项定位至对应回复气泡，点击进行中/待审批子项拉起实时流 Sheet。
class BotGroupDelegationCards extends StatefulWidget {
  const BotGroupDelegationCards({
    super.key,
    required this.senderName,
    required this.dispatchSeq,
    required this.handoffs,
    required this.members,
    required this.messages,
    required this.liveActivities,
    this.onOpenLiveDetail,
    this.onJumpToReply,
  });

  final String senderName;
  final int dispatchSeq;
  final List<BotGroupHandoffItem> handoffs;
  final List<BotGroupMemberModel> members;
  final List<BotGroupMessageModel> messages;
  final List<BotGroupLiveActivityModel> liveActivities;
  final ValueChanged<String>? onOpenLiveDetail;
  final ValueChanged<int>? onJumpToReply;

  @override
  State<BotGroupDelegationCards> createState() =>
      _BotGroupDelegationCardsState();
}

class _BotGroupDelegationCardsState extends State<BotGroupDelegationCards> {
  bool _autoCollapsed = false;
  bool? _manualExpanded;
  bool _prevAllCompleted = false;
  Timer? _collapseTimer;
  final Set<int> _expandedTaskIndices = <int>{};

  @override
  void initState() {
    super.initState();
    final resolved = _resolveAll(widget);
    final allCompleted =
        resolved.isNotEmpty && resolved.every((e) => e.replyMsg != null);
    _prevAllCompleted = allCompleted;
    _autoCollapsed = allCompleted;
  }

  @override
  void didUpdateWidget(covariant BotGroupDelegationCards oldWidget) {
    super.didUpdateWidget(oldWidget);
    final resolved = _resolveAll(widget);
    final allCompleted =
        resolved.isNotEmpty && resolved.every((e) => e.replyMsg != null);
    if (!allCompleted) {
      _collapseTimer?.cancel();
      _collapseTimer = null;
      _autoCollapsed = false;
      _prevAllCompleted = false;
      return;
    }
    if (!_prevAllCompleted && allCompleted) {
      _prevAllCompleted = true;
      _collapseTimer?.cancel();
      _collapseTimer = Timer(const Duration(milliseconds: 600), () {
        if (!mounted) return;
        setState(() => _autoCollapsed = true);
      });
    } else {
      _prevAllCompleted = true;
    }
  }

  @override
  void dispose() {
    _collapseTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.handoffs.isEmpty) return const SizedBox.shrink();
    final tokens = context.appThemeTokens;
    final resolved = _resolveAll(widget);
    final hasWaitingApproval = resolved.any(
      (e) => e.state == _HandoffCardState.waitingApproval,
    );
    final hasRunning = resolved.any(
      (e) => e.state == _HandoffCardState.running,
    );
    final allCompleted =
        resolved.isNotEmpty && resolved.every((e) => e.replyMsg != null);
    final isExpanded =
        hasWaitingApproval || (_manualExpanded ?? !_autoCollapsed);
    final firstReplySeq = resolved
        .map((e) => e.replyMsg?.seq)
        .whereType<int>()
        .cast<int?>()
        .firstWhere((seq) => seq != null, orElse: () => null);

    final targetNamesSummary = resolved.length == 1
        ? resolved.first.displayName
        : '${resolved.first.displayName} 等 ${resolved.length} 位';

    final wallpaper = AppScope.of(context).chatBackgroundSettings;
    return Padding(
      key: ValueKey('botgroup-delegation-${widget.dispatchSeq}'),
      padding: const EdgeInsets.only(top: 8),
      child: ListenableBuilder(
        listenable: wallpaper,
        builder: (context, _) {
          final brightness = Theme.of(context).brightness;
          final isDark = brightness == Brightness.dark;
          // 独立挂载时可能尚未注册全局探针，仍须读取当前监听的壁纸设置。
          final hasWallpaper =
              wallpaper.hasActiveWallpaperFor(brightness) ||
              (AppScope.maybeOf(context) == null &&
                  hasActiveAppWallpaper(brightness));
          final isInlineDone = allCompleted && !isExpanded;
          final surface = _resolveHandoffSurfaceTokens(
            tokens,
            isDark: isDark,
            hasWallpaper: hasWallpaper,
            isInlineDone: isInlineDone,
            hasWaitingApproval: hasWaitingApproval,
          );
          final avatarCutoutColor = isInlineDone
              ? tokens.pageBackground
              : (hasWaitingApproval
                    ? Color.alphaBlend(
                        tokens.warning.withValues(alpha: isDark ? 0.16 : 0.10),
                        tokens.surface,
                      )
                    : (isDark ? tokens.pageBackground : tokens.surface));

          return DecoratedBox(
            key: ValueKey('botgroup-delegation-surface-${widget.dispatchSeq}'),
            decoration: BoxDecoration(
              color: surface.background,
              borderRadius: BorderRadius.circular(isInlineDone ? 10 : 14),
              border: surface.borderColor == null
                  ? null
                  : Border.all(color: surface.borderColor!, width: 1.0),
            ),
            child: Material(
              type: MaterialType.transparency,
              borderRadius: BorderRadius.circular(isInlineDone ? 10 : 14),
              clipBehavior: Clip.antiAlias,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    height: isInlineDone ? 30 : 34,
                    child: Row(
                      children: [
                        Expanded(
                          child: InkWell(
                            key: ValueKey(
                              'botgroup-delegation-toggle-${widget.dispatchSeq}',
                            ),
                            borderRadius: BorderRadius.circular(
                              isInlineDone ? 10 : 14,
                            ),
                            onTap: hasWaitingApproval
                                ? null
                                : () => setState(
                                    () => _manualExpanded = !isExpanded,
                                  ),
                            child: Padding(
                              padding: isInlineDone
                                  ? const EdgeInsets.fromLTRB(2, 0, 6, 0)
                                  : const EdgeInsets.symmetric(horizontal: 10),
                              child: Row(
                                children: [
                                  Icon(
                                    Icons.alt_route_rounded,
                                    size: 14,
                                    color: hasWaitingApproval
                                        ? tokens.warning
                                        : tokens.textMuted,
                                  ),
                                  const SizedBox(width: 6),
                                  Flexible(
                                    child: Text(
                                      widget.senderName,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(
                                            color: isInlineDone
                                                ? tokens.textSecondary
                                                : tokens.textPrimary,
                                            fontWeight: FontWeight.w600,
                                          ),
                                    ),
                                  ),
                                  Padding(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 4,
                                    ),
                                    child: Icon(
                                      Icons.arrow_forward_rounded,
                                      size: 12,
                                      color: tokens.textMuted,
                                    ),
                                  ),
                                  _StackedTargetAvatars(
                                    items: resolved,
                                    cutoutColor: avatarCutoutColor,
                                  ),
                                  const SizedBox(width: 6),
                                  Expanded(
                                    child: Text(
                                      targetNamesSummary,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(
                                            color: isInlineDone
                                                ? tokens.textMuted
                                                : tokens.textSecondary,
                                            fontWeight: FontWeight.w500,
                                          ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                        if (allCompleted && firstReplySeq != null)
                          InkWell(
                            key: ValueKey(
                              'botgroup-delegation-jump-${widget.dispatchSeq}',
                            ),
                            borderRadius: BorderRadius.circular(8),
                            onTap: widget.onJumpToReply == null
                                ? null
                                : () => widget.onJumpToReply!(firstReplySeq),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 4,
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    Icons.check_circle_outline_rounded,
                                    size: 13,
                                    color: tokens.success.withValues(
                                      alpha: 0.88,
                                    ),
                                  ),
                                  const SizedBox(width: 3),
                                  Text(
                                    context.tr('已完成'),
                                    style: Theme.of(context)
                                        .textTheme
                                        .labelSmall
                                        ?.copyWith(
                                          color: tokens.success.withValues(
                                            alpha: 0.88,
                                          ),
                                          fontWeight: FontWeight.w600,
                                        ),
                                  ),
                                ],
                              ),
                            ),
                          )
                        else if (hasWaitingApproval)
                          Padding(
                            padding: const EdgeInsets.only(right: 10),
                            child: Text(
                              context.tr('待审批'),
                              style: Theme.of(context).textTheme.labelSmall
                                  ?.copyWith(
                                    color: tokens.warning,
                                    fontWeight: FontWeight.w700,
                                  ),
                            ),
                          )
                        // 展开态且非待审批时隐藏头部冗余「进行中」，仅在子卡保留旋转微环与「工作中」。
                        else if (hasRunning && !isExpanded)
                          Padding(
                            padding: const EdgeInsets.only(right: 4),
                            child: Text(
                              context.tr('进行中'),
                              style: Theme.of(context).textTheme.labelSmall
                                  ?.copyWith(
                                    color: tokens.motion.opticalAccent,
                                    fontWeight: FontWeight.w600,
                                  ),
                            ),
                          ),
                        if (!hasWaitingApproval)
                          IconButton(
                            visualDensity: VisualDensity.compact,
                            padding: EdgeInsets.zero,
                            style: IconButton.styleFrom(
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                            ),
                            constraints: BoxConstraints(
                              minWidth: 28,
                              minHeight: isInlineDone ? 30 : 34,
                            ),
                            onPressed: () =>
                                setState(() => _manualExpanded = !isExpanded),
                            icon: Icon(
                              isExpanded
                                  ? Icons.expand_less_rounded
                                  : Icons.expand_more_rounded,
                              size: 18,
                              color: tokens.textMuted,
                            ),
                          ),
                      ],
                    ),
                  ),
                  AnimatedSize(
                    duration: AppMotion.resolve(
                      context,
                      const Duration(milliseconds: 220),
                    ),
                    curve: Curves.easeOutCubic,
                    alignment: Alignment.topCenter,
                    child: !isExpanded
                        ? const SizedBox.shrink()
                        : Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Container(
                                height: 0.5,
                                margin: const EdgeInsets.symmetric(
                                  horizontal: 10,
                                ),
                                color: surface.dividerColor,
                              ),
                              for (var i = 0; i < resolved.length; i += 1) ...[
                                if (i > 0)
                                  Divider(
                                    height: 1,
                                    thickness: 0.5,
                                    indent: 12,
                                    endIndent: 12,
                                    color: surface.dividerColor,
                                  ),
                                _buildSubtaskCard(
                                  context,
                                  widget,
                                  resolved[i],
                                  i,
                                  taskExpanded: _expandedTaskIndices.contains(
                                    i,
                                  ),
                                  onToggle: () => setState(() {
                                    if (!_expandedTaskIndices.add(i)) {
                                      _expandedTaskIndices.remove(i);
                                    }
                                  }),
                                ),
                              ],
                            ],
                          ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
