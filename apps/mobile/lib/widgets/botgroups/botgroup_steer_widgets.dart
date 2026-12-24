import 'package:flutter/material.dart';

import '../../di/app_scope.dart';
import '../../l10n/app_text.dart';
import '../../models/botgroup.dart';
import '../../utils/app_haptics.dart';
import '../../theme/app_floating_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../message_delivery_badges.dart';

String _memberDisplayName(String botId, List<BotGroupMemberModel> members) {
  for (final member in members) {
    if (member.botId == botId) {
      return member.displayName;
    }
  }
  return botId;
}

String _formatMemberNames(List<BotGroupMemberModel> list, {int max = 2}) {
  final shown = list.take(max).map((m) => '@${m.displayName}').toList();
  if (list.length > max) {
    return '${shown.join('、')} 等 ${list.length} 位';
  }
  return shown.join('、');
}

/// 输入栏上方单行 Steer 中途追加 / 排队实时预告条（高度 36dp）：
/// 仅在草稿显式 @ 到当前正在运行中的成员时浮现。
class BotGroupSteerPreviewBar extends StatelessWidget {
  const BotGroupSteerPreviewBar({
    super.key,
    required this.busyMentionedMembers,
    required this.preferQueue,
    required this.onTogglePreferQueue,
    this.bottomMargin = 8,
  });

  final List<BotGroupMemberModel> busyMentionedMembers;
  final bool preferQueue;
  final VoidCallback onTogglePreferQueue;
  final double bottomMargin;

  @override
  Widget build(BuildContext context) {
    if (busyMentionedMembers.isEmpty) return const SizedBox.shrink();

    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final steerable =
        busyMentionedMembers.where((m) => m.canSteer).toList(growable: false);
    final queueOnly =
        busyMentionedMembers.where((m) => !m.canSteer).toList(growable: false);
    final hasSteerable = steerable.isNotEmpty;

    final IconData icon;
    final Color iconColor;
    final String summaryText;
    final Color? tintAccent;
    final double? tintAlpha;
    final Color textColor;

    if (hasSteerable && preferQueue) {
      icon = Icons.hourglass_top_rounded;
      iconColor = tokens.textMuted;
      summaryText =
          '已改为排队，${_formatMemberNames(busyMentionedMembers)} 本轮完成后处理';
      tintAccent = null;
      tintAlpha = null;
      textColor = tokens.textSecondary;
    } else if (hasSteerable && queueOnly.isEmpty) {
      icon = Icons.bolt_rounded;
      iconColor = tokens.primary;
      summaryText =
          '向 ${_formatMemberNames(steerable)} 中途追加（不中断当前工作）';
      tintAccent = tokens.primary;
      tintAlpha = isDark ? 0.14 : 0.12;
      textColor = tokens.textPrimary;
    } else if (!hasSteerable && queueOnly.isNotEmpty) {
      icon = Icons.hourglass_top_rounded;
      iconColor = tokens.warning;
      summaryText =
          '${_formatMemberNames(queueOnly)} 暂不支持中途追加，将排队处理';
      tintAccent = tokens.warning;
      tintAlpha = isDark ? 0.14 : 0.11;
      textColor = tokens.textPrimary;
    } else {
      icon = Icons.bolt_rounded;
      iconColor = tokens.primary;
      summaryText =
          '追加 ${_formatMemberNames(steerable, max: 1)} · 排队 ${_formatMemberNames(queueOnly, max: 1)}';
      tintAccent = tokens.primary;
      tintAlpha = isDark ? 0.14 : 0.12;
      textColor = tokens.textPrimary;
    }

    return ListenableBuilder(
      listenable: AppScope.of(context).chatBackgroundSettings,
      builder: (context, child) => Container(
        key: const ValueKey('botgroup-steer-preview-bar'),
        height: 36,
        margin: EdgeInsets.only(bottom: bottomMargin),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: AppFloatingStyle.floatingStrip(
          tokens,
          radius: BorderRadius.circular(14),
          tintAccent: tintAccent,
          tintAlpha: tintAlpha,
        ),
        child: child,
      ),
      child: Row(
        children: [
          Icon(icon, size: 15, color: iconColor),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              summaryText,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: textColor,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          if (hasSteerable) ...[
            const SizedBox(width: 6),
            TextButton(
              key: const ValueKey('botgroup-steer-toggle-btn'),
              onPressed: () {
                AppHaptics.tick();
                onTogglePreferQueue();
              },
              style: TextButton.styleFrom(
                minimumSize: const Size(0, 28),
                padding: const EdgeInsets.symmetric(horizontal: 8),
                visualDensity: VisualDensity.compact,
                foregroundColor: tokens.primary,
                textStyle: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              child: Text(
                preferQueue
                    ? context.tr('恢复追加')
                    : context.tr('改为排队'),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// 管理员消息气泡下方的持久化投递状态微胶囊：
/// 区分「已中途追加」「正常排队」与「竞态降级自动排队」，多条时最多展示 2 个 + `+N`，点击弹说明 Sheet。
class BotGroupMessageDeliveryBadges extends StatelessWidget {
  const BotGroupMessageDeliveryBadges({
    super.key,
    required this.message,
    required this.members,
  });

  final BotGroupMessageModel message;
  final List<BotGroupMemberModel> members;

  List<DeliveryChipItem> _buildChips() {
    final fallbackSet = message.steerFallbackBotIds.toSet();
    final normalQueuedIds = message.busyDeferredBotIds
        .where((id) => !fallbackSet.contains(id))
        .toList(growable: false);

    final chips = <DeliveryChipItem>[];
    for (final botId in message.steeredBotIds) {
      final name = _memberDisplayName(botId, members);
      chips.add(
        DeliveryChipItem(
          kind: DeliveryChipKind.steered,
          shortText: '追加 @$name',
          fullText: '已中途追加给 @$name',
          explanation: '已补充至当前进行中的任务，不会重复执行',
        ),
      );
    }
    for (final botId in message.steerFallbackBotIds) {
      final name = _memberDisplayName(botId, members);
      chips.add(
        DeliveryChipItem(
          kind: DeliveryChipKind.fallback,
          shortText: '自动排队 @$name',
          fullText: '未能中途接入，已自动为 @$name 排队',
          explanation: '发送瞬间对方刚好完成本轮或暂无法接入，已自动排入下一轮',
        ),
      );
    }
    for (final botId in normalQueuedIds) {
      final name = _memberDisplayName(botId, members);
      chips.add(
        DeliveryChipItem(
          kind: DeliveryChipKind.queued,
          shortText: '排队 @$name',
          fullText: '已为 @$name 排队',
          explanation: '将在对方完成本轮后按序处理',
        ),
      );
    }
    return chips;
  }

  @override
  Widget build(BuildContext context) => MessageDeliveryBadges(
    keyPrefix: 'botgroup',
    chips: _buildChips(),
  );
}
