import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../di/app_scope.dart';
import '../../l10n/app_text.dart';
import '../../l10n/domains/bot_memory_text.dart';
import '../../models/session_plan_snapshot.dart';
import '../../theme/app_floating_style.dart';
import '../../theme/app_layout_tokens.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';
import 'plan_sheet_section.dart';
import 'plan_step_row.dart';

/// 智能体底部单槽位实时任务清单浮条（默认单行胶囊，支持上拉展开并自动给键盘/审批让位）。
class LiveTaskBotPlanBar extends StatefulWidget {
  const LiveTaskBotPlanBar({
    super.key,
    required this.plan,
    required this.keyboardOpen,
    required this.hasPendingApproval,
    required this.onOpenLiveSheet,
  });

  final SessionPlanSnapshotModel plan;
  final bool keyboardOpen;
  final bool hasPendingApproval;
  final VoidCallback onOpenLiveSheet;

  @override
  State<LiveTaskBotPlanBar> createState() => _LiveTaskBotPlanBarState();
}

class _LiveTaskBotPlanBarState extends State<LiveTaskBotPlanBar> {
  bool _expanded = false;

  @override
  void didUpdateWidget(covariant LiveTaskBotPlanBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if ((widget.keyboardOpen && !oldWidget.keyboardOpen) ||
        (widget.hasPendingApproval && !oldWidget.hasPendingApproval)) {
      _expanded = false;
    }
  }

  void _handleCollapsedTap() {
    if (widget.keyboardOpen) {
      AppScope.read(context).binding.focusManager.primaryFocus?.unfocus();
    }
    setState(() => _expanded = true);
  }

  @override
  Widget build(BuildContext context) {
    final plan = widget.plan;
    if (plan.isEmpty) {
      return const SizedBox.shrink();
    }

    final effectiveExpanded =
        _expanded && !widget.keyboardOpen && !widget.hasPendingApproval;

    return AnimatedSize(
      duration: AppMotion.resolve(context, const Duration(milliseconds: 200)),
      curve: Curves.easeOutCubic,
      alignment: Alignment.bottomLeft,
      child: effectiveExpanded
          ? _buildExpandedCard(context, plan)
          : _buildCollapsedPill(context, plan),
    );
  }

  Widget _buildCollapsedPill(
    BuildContext context,
    SessionPlanSnapshotModel plan,
  ) {
    final tokens = context.appThemeTokens;
    final screenWidth = MediaQuery.sizeOf(context).width;
    final maxWidth = math.min(screenWidth - 24, 268.0);
    final visualHeight = widget.keyboardOpen ? 32.0 : 38.0;
    final hitHeight = widget.keyboardOpen ? 40.0 : 44.0;
    final primaryStep = resolvePlanPrimaryStep(plan);
    final displayIdx = resolvePlanActiveDisplayIndex(plan);
    final label = context.tr('展开任务清单');

    return RepaintBoundary(
      child: Semantics(
        button: true,
        label: label,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          excludeFromSemantics: true,
          onTap: _handleCollapsedTap,
          child: SizedBox(
            height: hitHeight,
            child: Center(
              widthFactor: 1,
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  minWidth: 112,
                  maxWidth: maxWidth,
                ),
                child: ListenableBuilder(
                  listenable: AppScope.of(context).chatBackgroundSettings,
                  builder: (context, child) => DecoratedBox(
                    decoration: AppFloatingStyle.floatingStrip(
                      tokens,
                      radius: BorderRadius.circular(
                        widget.keyboardOpen ? 999 : 14,
                      ),
                    ),
                    child: Material(
                      key: const ValueKey('taskbot-plan-collapsed-bar'),
                      type: MaterialType.transparency,
                      borderRadius: BorderRadius.circular(
                        widget.keyboardOpen ? 999 : 14,
                      ),
                      clipBehavior: Clip.antiAlias,
                      child: child,
                    ),
                  ),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(
                      widget.keyboardOpen ? 999 : 14,
                    ),
                    onTap: _handleCollapsedTap,
                    child: SizedBox(
                      height: visualHeight,
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Expanded(
                            child: Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  PlanStepStatusIndicator(
                                    step: primaryStep,
                                    planInterrupted: plan.interrupted,
                                    size: widget.keyboardOpen ? 14 : 16,
                                  ),
                                  const SizedBox(width: 6),
                                  Flexible(
                                    fit: FlexFit.loose,
                                    child: Text(
                                      primaryStep.step,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(
                                            fontSize: 12,
                                            color: tokens.textPrimary,
                                            fontWeight: FontWeight.w600,
                                          ),
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  Text(
                                    '$displayIdx/${plan.totalCount}',
                                    style: Theme.of(context)
                                        .textTheme
                                        .labelSmall
                                        ?.copyWith(
                                          fontSize: 11,
                                          color: tokens.textMuted,
                                          fontWeight: FontWeight.w600,
                                          fontFeatures: const [
                                            FontFeature.tabularFigures(),
                                          ],
                                        ),
                                  ),
                                  const SizedBox(width: 2),
                                  Icon(
                                    Icons.keyboard_arrow_up_rounded,
                                    size: 18,
                                    color: tokens.textSecondary,
                                  ),
                                ],
                              ),
                            ),
                          ),
                          if (!widget.keyboardOpen)
                            PlanProgressHairline(plan: plan),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildExpandedCard(
    BuildContext context,
    SessionPlanSnapshotModel plan,
  ) {
    final tokens = context.appThemeTokens;
    final displayIdx = resolvePlanActiveDisplayIndex(plan);
    final maxStepsHeight = math.min(
      MediaQuery.sizeOf(context).height * 0.28,
      220.0,
    );

    return RepaintBoundary(
      child: ListenableBuilder(
        listenable: AppScope.of(context).chatBackgroundSettings,
        builder: (context, child) => Container(
          key: const ValueKey('taskbot-plan-expanded-card'),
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
                          BotMemoryText.planHeaderProgress(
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
                      Material(
                        color: Colors.transparent,
                        child: InkWell(
                          key: const ValueKey('taskbot-plan-open-process-btn'),
                          borderRadius: BorderRadius.circular(8),
                          onTap: widget.onOpenLiveSheet,
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(minHeight: 36),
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
                      const SizedBox(width: 8),
                      Semantics(
                        button: true,
                        label: context.tr('收起任务清单'),
                        child: InkWell(
                          key: const ValueKey('taskbot-plan-collapse-btn'),
                          borderRadius: BorderRadius.circular(8),
                          onTap: () => setState(() => _expanded = false),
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
