part of 'live_botgroup_plan_bar.dart';

extension on _LiveBotGroupPlanBarState {
  Widget _buildExpandedCard(
    BuildContext context,
    List<BotGroupLiveActivityModel> planActivities,
    BotGroupLiveActivityModel focused,
  ) {
    final tokens = context.appThemeTokens;
    final memberById = {for (final m in widget.members) m.botId: m};
    final plan = focused.plan!;
    final displayIdx = resolvePlanActiveDisplayIndex(plan);
    final multiMember = planActivities.length >= 2;
    final maxStepsHeight = math.min(
      MediaQuery.sizeOf(context).height * 0.25,
      200.0,
    );

    return RepaintBoundary(
      child: ListenableBuilder(
        listenable: AppScope.of(context).chatBackgroundSettings,
        builder: (context, child) => Container(
          key: const ValueKey('botgroup-plan-expanded-card'),
          width: double.infinity,
          clipBehavior: Clip.antiAlias,
          decoration: AppFloatingStyle.panel(tokens),
          child: ClipRRect(
            borderRadius: AppLayoutTokens.panelRadius,
            child: child,
          ),
        ),
        child: Material(
          type: MaterialType.transparency,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 40),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 6, 8, 6),
                  child: Row(
                    children: [
                      Icon(
                        Icons.checklist_rounded,
                        size: 16,
                        color: tokens.primary,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          multiMember
                              ? '${context.tr('任务清单')} · ${BotMemoryText.botGroupPlanActiveCount(planActivities.length)}'
                              : BotMemoryText.planHeaderProgress(
                                  displayIdx,
                                  plan.totalCount,
                                ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(
                                color: tokens.textPrimary,
                                fontWeight: FontWeight.w700,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                        ),
                      ),
                      if (multiMember)
                        Padding(
                          padding: const EdgeInsets.only(right: 4),
                          child: Material(
                            color: tokens.primarySoft,
                            shape: const StadiumBorder(),
                            child: InkWell(
                              key: const ValueKey('botgroup-plan-open-all-btn'),
                              customBorder: const StadiumBorder(),
                              onTap: () => _openAllPlansSheet(),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 9,
                                  vertical: 4,
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      context.tr('全部'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(
                                            color: tokens.primary,
                                            fontWeight: FontWeight.w700,
                                          ),
                                    ),
                                    Icon(
                                      Icons.chevron_right_rounded,
                                      size: 15,
                                      color: tokens.primary,
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        )
                      else
                        Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: Material(
                            color: Colors.transparent,
                            child: InkWell(
                              key: const ValueKey(
                                'botgroup-plan-open-process-btn',
                              ),
                              borderRadius: BorderRadius.circular(8),
                              onTap: () =>
                                  widget.onOpenLiveSheet(focused.botId),
                              child: ConstrainedBox(
                                constraints: const BoxConstraints(
                                  minHeight: 36,
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 6,
                                    vertical: 4,
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        context.tr('过程'),
                                        style: Theme.of(context)
                                            .textTheme
                                            .labelSmall
                                            ?.copyWith(
                                              color: tokens.primary,
                                              fontWeight: FontWeight.w600,
                                            ),
                                      ),
                                      Icon(
                                        Icons.chevron_right_rounded,
                                        size: 15,
                                        color: tokens.primary,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      Semantics(
                        button: true,
                        label: context.tr('收起任务清单'),
                        child: InkWell(
                          key: const ValueKey('botgroup-plan-collapse-btn'),
                          borderRadius: BorderRadius.circular(8),
                          onTap: () => _update(() => _expanded = false),
                          child: SizedBox(
                            width: 40,
                            height: 40,
                            child: Center(
                              child: Icon(
                                Icons.keyboard_arrow_down_rounded,
                                size: 20,
                                color: tokens.textSecondary,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (multiMember)
                SizedBox(
                  height: 36,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.fromLTRB(12, 0, 12, 6),
                    itemCount: planActivities.length,
                    separatorBuilder: (_, _) => const SizedBox(width: 6),
                    itemBuilder: (ctx, index) {
                      final act = planActivities[index];
                      final actPlan = act.plan!;
                      final selected = act.botId == focused.botId;
                      final actIdx = resolvePlanActiveDisplayIndex(actPlan);

                      return Material(
                        key: ValueKey('botgroup-plan-tab-${act.botId}'),
                        color: selected
                            ? tokens.primarySoft
                            : tokens.textPrimary.withValues(alpha: 0.05),
                        shape: StadiumBorder(
                          side: selected
                              ? BorderSide(
                                  color: tokens.primary.withValues(alpha: 0.45),
                                  width: 1,
                                )
                              : BorderSide.none,
                        ),
                        child: InkWell(
                          customBorder: const StadiumBorder(),
                          onTap: () => _update(() {
                            _pinnedFocusBotId = act.botId;
                          }),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 9,
                              vertical: 4,
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                _buildMemberAvatar(ctx, act, memberById, 18),
                                const SizedBox(width: 5),
                                Text(
                                  act.botName,
                                  style: Theme.of(ctx).textTheme.labelSmall
                                      ?.copyWith(
                                        color: selected
                                            ? tokens.primary
                                            : tokens.textPrimary,
                                        fontWeight: selected
                                            ? FontWeight.w700
                                            : FontWeight.w500,
                                      ),
                                ),
                                const SizedBox(width: 4),
                                Text(
                                  '$actIdx/${actPlan.totalCount}',
                                  style: Theme.of(ctx).textTheme.labelSmall
                                      ?.copyWith(
                                        fontSize: 10.5,
                                        color: tokens.textMuted,
                                        fontFeatures: const [
                                          FontFeature.tabularFigures(),
                                        ],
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
              Divider(
                height: 0.5,
                thickness: 0.5,
                color: tokens.border.withValues(alpha: 0.45),
              ),
              ConstrainedBox(
                constraints: BoxConstraints(maxHeight: maxStepsHeight),
                child: ListView.builder(
                  shrinkWrap: true,
                  padding: const EdgeInsets.fromLTRB(12, 6, 12, 8),
                  itemCount: plan.steps.length,
                  itemBuilder: (ctx, index) => PlanStepRow(
                    step: plan.steps[index],
                    isArchived: false,
                    planInterrupted: plan.interrupted,
                  ),
                ),
              ),
              PlanProgressHairline(plan: plan),
            ],
          ),
        ),
      ),
    );
  }
}
