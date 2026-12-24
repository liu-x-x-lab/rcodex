import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../l10n/domains/bot_memory_text.dart';
import '../../models/botgroup.dart';
import '../../theme/app_modal_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../taskbots/taskbot_avatar.dart';
import 'plan_step_row.dart';

/// 协作群全量「成员任务清单」可拖拽弹层（零边框实色分组卡，支持点选聚焦并回写底部浮层）。
Future<void> showBotGroupPlansSheet(
  BuildContext context, {
  required ValueListenable<List<BotGroupLiveActivityModel>>
  activitiesListenable,
  required List<BotGroupMemberModel> members,
  required ValueChanged<String> onFocusMember,
}) {
  final inheritedConfig = TaskBotAvatarScope.of(context);
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.liveDetailSheetMaxHeightRatio,
    builder: (sheetCtx) => TaskBotAvatarScope(
      config: inheritedConfig,
      child: _BotGroupPlansSheetBody(
        activitiesListenable: activitiesListenable,
        members: members,
        onFocusMember: onFocusMember,
      ),
    ),
  );
}

class _BotGroupPlansSheetBody extends StatelessWidget {
  const _BotGroupPlansSheetBody({
    required this.activitiesListenable,
    required this.members,
    required this.onFocusMember,
  });

  final ValueListenable<List<BotGroupLiveActivityModel>> activitiesListenable;
  final List<BotGroupMemberModel> members;
  final ValueChanged<String> onFocusMember;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final memberById = {for (final m in members) m.botId: m};

    return ValueListenableBuilder<List<BotGroupLiveActivityModel>>(
      valueListenable: activitiesListenable,
      builder: (context, activities, _) {
        final planActivities = activities
            .where((a) => a.plan != null && !a.plan!.isEmpty)
            .toList(growable: false);

        return KeyedSubtree(
          key: const ValueKey('botgroup-plans-sheet'),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 8, 8),
                child: Row(
                  children: [
                    Icon(
                      Icons.checklist_rounded,
                      size: 18,
                      color: tokens.primary,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        context.tr('成员任务清单'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w700),
                      ),
                    ),
                    if (planActivities.isNotEmpty)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: tokens.primarySoft,
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          BotMemoryText.botGroupPlanActiveCount(
                            planActivities.length,
                          ),
                          style: Theme.of(context).textTheme.labelSmall
                              ?.copyWith(
                                color: tokens.primary,
                                fontWeight: FontWeight.w600,
                              ),
                        ),
                      ),
                    IconButton(
                      onPressed: () => Navigator.of(context).pop(),
                      icon: const Icon(Icons.close_rounded, size: 20),
                    ),
                  ],
                ),
              ),
              Divider(
                height: 0.5,
                thickness: 0.5,
                color: tokens.border.withValues(alpha: 0.45),
              ),
              if (planActivities.isEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 20, 16, 28),
                  child: Text(
                    context.tr('暂无进行中的任务清单'),
                    style: Theme.of(
                      context,
                    ).textTheme.bodyMedium?.copyWith(color: tokens.textMuted),
                  ),
                )
              else
                Flexible(
                  fit: FlexFit.loose,
                  child: ListView.separated(
                    shrinkWrap: true,
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
                    itemCount: planActivities.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (ctx, index) {
                      final act = planActivities[index];
                      final plan = act.plan!;
                      final displayIdx = resolvePlanActiveDisplayIndex(plan);
                      final avatar = TaskBotAvatarScope.resolveAvatar(
                        ctx,
                        direct: act.botAvatar,
                        member: memberById[act.botId]?.avatar,
                        botId: act.botId,
                      );

                      return Material(
                        key: ValueKey('botgroup-plans-sheet-card-${act.botId}'),
                        color: tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(14),
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          onTap: () {
                            onFocusMember(act.botId);
                            Navigator.of(context).pop();
                          },
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Row(
                                  children: [
                                    if (avatar != null)
                                      TaskBotAvatar(avatar: avatar, size: 20)
                                    else
                                      CircleAvatar(
                                        radius: 10,
                                        backgroundColor: tokens.primarySoft,
                                        child: Text(
                                          act.botName.isNotEmpty
                                              ? act.botName.substring(0, 1)
                                              : 'B',
                                          style: TextStyle(
                                            fontSize: 10,
                                            fontWeight: FontWeight.w700,
                                            color: tokens.primary,
                                          ),
                                        ),
                                      ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Text(
                                        act.botName,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: Theme.of(ctx)
                                            .textTheme
                                            .labelMedium
                                            ?.copyWith(
                                              color: tokens.textPrimary,
                                              fontWeight: FontWeight.w700,
                                            ),
                                      ),
                                    ),
                                    Text(
                                      '$displayIdx/${plan.totalCount}',
                                      style: Theme.of(ctx).textTheme.labelSmall
                                          ?.copyWith(
                                            color: tokens.textSecondary,
                                            fontWeight: FontWeight.w600,
                                            fontFeatures: const [
                                              FontFeature.tabularFigures(),
                                            ],
                                          ),
                                    ),
                                    const SizedBox(width: 2),
                                    Icon(
                                      Icons.chevron_right_rounded,
                                      size: 16,
                                      color: tokens.textMuted,
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 8),
                                for (
                                  var stepIndex = 0;
                                  stepIndex < plan.steps.length;
                                  stepIndex += 1
                                ) ...[
                                  if (stepIndex > 0) const SizedBox(height: 4),
                                  PlanStepRow(
                                    step: plan.steps[stepIndex],
                                    isArchived: false,
                                    planInterrupted: plan.interrupted,
                                  ),
                                ],
                              ],
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}
