import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';

List<Widget> buildLiveSheetControls(
  BuildContext context, {
  required List<BotGroupLiveActivityModel> activities,
  required BotGroupLiveActivityModel focus,
  required Map<String, BotGroupMemberModel> memberById,
  required bool confirmInterruptAll,
  required bool interruptingAll,
  required VoidCallback handleInterruptAll,
  required ValueChanged<BotGroupLiveActivityModel> onSelect,
}) {
  final tokens = context.appThemeTokens;
  return [
    // 固定顶栏
    Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 8, 8),
      child: Row(
        children: [
          Expanded(
            child: Text(
              activities.length > 1
                  ? BotMemoryText.botGroupLiveCollabTitle(activities.length)
                  : focus.botName,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(
                context,
              ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
          ),
          if (confirmInterruptAll)
            Builder(
              builder: (context) {
                final onError = Theme.of(context).colorScheme.onError;
                return FilledButton(
                  key: const ValueKey('botgroup-live-interrupt-all-btn'),
                  onPressed: interruptingAll ? null : handleInterruptAll,
                  style: FilledButton.styleFrom(
                    backgroundColor: tokens.danger,
                    foregroundColor: onError,
                    minimumSize: const Size(0, 34),
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    visualDensity: VisualDensity.compact,
                  ),
                  child: interruptingAll
                      ? SizedBox.square(
                          dimension: 14,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: onError,
                          ),
                        )
                      : Text(context.tr('确认打断？')),
                );
              },
            )
          else
            TextButton(
              key: const ValueKey('botgroup-live-interrupt-all-btn'),
              onPressed: interruptingAll ? null : handleInterruptAll,
              style: TextButton.styleFrom(
                foregroundColor: tokens.danger,
                minimumSize: const Size(0, 34),
                padding: const EdgeInsets.symmetric(horizontal: 10),
                visualDensity: VisualDensity.compact,
              ),
              child: Text(
                activities.length > 1 ? context.tr('全部打断') : context.tr('打断'),
              ),
            ),
          IconButton(
            onPressed: () => Navigator.of(context).pop(),
            icon: const Icon(Icons.close_rounded, size: 20),
          ),
        ],
      ),
    ),
    // 多成员 Tab 条
    if (activities.length > 1)
      SizedBox(
        height: 38,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 6),
          itemCount: activities.length,
          separatorBuilder: (_, _) => const SizedBox(width: 6),
          itemBuilder: (context, index) {
            final act = activities[index];
            final active = identical(act, focus);
            final wait = act.status == 'waiting_approval';
            final avatar = TaskBotAvatarScope.resolveAvatar(
              context,
              direct: act.botAvatar,
              member: memberById[act.botId]?.avatar,
              botId: act.botId,
            );
            return Material(
              key: ValueKey('botgroup-live-tab-${act.botId}'),
              color: active
                  ? (wait ? tokens.warningSoft : tokens.primarySoft)
                  : tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(10),
              child: InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => onSelect(act),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (avatar != null)
                        TaskBotAvatar(avatar: avatar, size: 16)
                      else
                        CircleAvatar(
                          radius: 8,
                          backgroundColor: tokens.primary.withValues(
                            alpha: 0.16,
                          ),
                          child: Text(
                            act.botName.isNotEmpty
                                ? act.botName.substring(0, 1)
                                : 'B',
                            style: TextStyle(
                              fontSize: 8,
                              fontWeight: FontWeight.w700,
                              color: tokens.primary,
                            ),
                          ),
                        ),
                      const SizedBox(width: 6),
                      Text(
                        act.botName,
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          fontWeight: active
                              ? FontWeight.w700
                              : FontWeight.w500,
                          color: wait && active
                              ? tokens.warning
                              : tokens.textPrimary,
                        ),
                      ),
                      const SizedBox(width: 5),
                      if (wait)
                        Icon(
                          Icons.shield_outlined,
                          size: 12,
                          color: tokens.warning,
                        )
                      else if (act.plan?.isEmpty == false)
                        Icon(
                          Icons.checklist_rounded,
                          semanticLabel: context.tr('任务清单'),
                          size: 14,
                          color: tokens.primary,
                        )
                      else
                        Container(
                          width: 6,
                          height: 6,
                          decoration: BoxDecoration(
                            color: tokens.primary,
                            shape: BoxShape.circle,
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            );
          },
        ),
      ),
  ];
}
