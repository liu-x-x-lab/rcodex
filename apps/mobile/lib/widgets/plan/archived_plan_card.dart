import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../l10n/domains/bot_memory_text.dart';
import '../../models/session_plan_snapshot.dart';
import '../../theme/app_modal_style.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import 'plan_step_row.dart';

/// 历史消息内嵌可折叠任务清单条（方案 A：无底色轻行触发器 + 1.5dp 左细竖线轨道，中断态零转圈）。
class ArchivedPlanCard extends StatefulWidget {
  const ArchivedPlanCard({
    super.key,
    required this.plan,
    this.initiallyExpanded = false,
  });

  final SessionPlanSnapshotModel plan;
  final bool initiallyExpanded;

  @override
  State<ArchivedPlanCard> createState() => _ArchivedPlanCardState();
}

class _ArchivedPlanCardState extends State<ArchivedPlanCard> {
  static const int _inlineMaxSteps = 8;

  late bool _expanded;
  bool _openingFullSheet = false;

  @override
  void initState() {
    super.initState();
    _expanded = widget.initiallyExpanded;
  }

  int _firstInterruptedStepIndex(SessionPlanSnapshotModel plan) {
    if (!plan.interrupted) return -1;
    return plan.steps.indexWhere((s) => s.isInProgress);
  }

  /// 超过 8 步时，气泡内最多保留 8 步；若中断步位于第 8 步之后，保留前 7 步 + 中断步，
  /// 确保无需打开全量弹层即可一眼看到中断现场。
  List<({int index, SessionPlanStepModel step})> _buildInlinePreviewSteps(
    SessionPlanSnapshotModel plan,
    int interruptedIdx,
  ) {
    final steps = plan.steps;
    if (steps.length <= _inlineMaxSteps) {
      return [
        for (var i = 0; i < steps.length; i += 1) (index: i, step: steps[i]),
      ];
    }
    if (interruptedIdx >= _inlineMaxSteps) {
      return [
        for (var i = 0; i < _inlineMaxSteps - 1; i += 1)
          (index: i, step: steps[i]),
        (index: interruptedIdx, step: steps[interruptedIdx]),
      ];
    }
    return [
      for (var i = 0; i < _inlineMaxSteps; i += 1) (index: i, step: steps[i]),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final plan = widget.plan;
    if (plan.isEmpty) {
      return const SizedBox.shrink();
    }

    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final interruptedIdx = _firstInterruptedStepIndex(plan);
    final previewSteps = _buildInlinePreviewSteps(plan, interruptedIdx);
    final hasOverflowSteps = plan.steps.length > _inlineMaxSteps;
    final omittedBeforeInterrupted = interruptedIdx >= _inlineMaxSteps
        ? interruptedIdx - (_inlineMaxSteps - 1)
        : 0;
    final toggleLabel = _expanded
        ? context.tr('收起任务清单')
        : context.tr('展开任务清单');
    final String summaryText;
    final IconData leadingIcon;
    final Color leadingColor;
    if (plan.interrupted) {
      summaryText = BotMemoryText.planInterruptedProgress(
        plan.completedCount,
        plan.totalCount,
      );
      leadingIcon = Icons.pause_circle_outline_rounded;
      leadingColor = tokens.warning;
    } else if (plan.isCompleted) {
      summaryText = BotMemoryText.planCompletedSummary(plan.totalCount);
      leadingIcon = Icons.check_rounded;
      leadingColor = tokens.success;
    } else {
      summaryText = BotMemoryText.planHeaderProgress(
        plan.completedCount,
        plan.totalCount,
      );
      leadingIcon = Icons.checklist_rounded;
      leadingColor = tokens.textSecondary;
    }
    final railColor = plan.interrupted
        ? tokens.warning.withValues(alpha: 0.38)
        : (isDark
              ? Colors.white.withValues(alpha: 0.16)
              : tokens.textMuted.withValues(alpha: 0.24));

    // 显式屏蔽外层 SelectionArea，防止跨段划选正文时误拖入 UI 折叠控件文案或与点击展开抢手势。
    return SelectionContainer.disabled(
      child: KeyedSubtree(
        key: const ValueKey('archived-plan-card'),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Align(
              alignment: Alignment.centerLeft,
              child: Semantics(
                button: true,
                expanded: _expanded,
                label: '$toggleLabel，$summaryText',
                child: Material(
                  color: Colors.transparent,
                  child: InkWell(
                    key: const ValueKey('archived-plan-card-header'),
                    borderRadius: BorderRadius.circular(8),
                    onTap: () => setState(() => _expanded = !_expanded),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 40),
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(0, 6, 8, 6),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            SizedBox(
                              width: 15,
                              child: Center(
                                child: Icon(
                                  leadingIcon,
                                  size: 15,
                                  color: leadingColor,
                                ),
                              ),
                            ),
                            const SizedBox(width: 6),
                            Flexible(
                              child: Text(
                                summaryText,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.labelMedium
                                    ?.copyWith(
                                      fontSize: 13,
                                      color: tokens.textSecondary,
                                      fontWeight: FontWeight.w500,
                                      height: 1.25,
                                      fontFeatures: const [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                              ),
                            ),
                            const SizedBox(width: 4),
                            AnimatedRotation(
                              turns: _expanded ? 0.5 : 0.0,
                              duration: AppMotion.resolve(
                                context,
                                const Duration(milliseconds: 180),
                              ),
                              curve: AppMotion.snappyCurve,
                              child: Icon(
                                Icons.keyboard_arrow_down_rounded,
                                size: 17,
                                color: tokens.textMuted,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            AnimatedSize(
              duration: AppMotion.resolve(
                context,
                const Duration(milliseconds: 180),
              ),
              curve: Curves.easeOutCubic,
              alignment: Alignment.topLeft,
              child: _expanded
                  ? Container(
                      key: const ValueKey('archived-plan-rail-body'),
                      margin: const EdgeInsets.only(left: 7, top: 2, bottom: 4),
                      padding: const EdgeInsets.only(
                        left: 12,
                        top: 2,
                        bottom: 4,
                      ),
                      decoration: BoxDecoration(
                        border: Border(
                          left: BorderSide(color: railColor, width: 1.5),
                        ),
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (var i = 0; i < previewSteps.length; i += 1) ...[
                            if (i > 0) const SizedBox(height: 4),
                            if (omittedBeforeInterrupted > 0 &&
                                i == previewSteps.length - 1) ...[
                              Padding(
                                padding: const EdgeInsets.symmetric(
                                  vertical: 2,
                                ),
                                child: Text(
                                  BotMemoryText.planOmittedSteps(
                                    omittedBeforeInterrupted,
                                  ),
                                  style: Theme.of(context).textTheme.labelSmall
                                      ?.copyWith(
                                        color: tokens.textMuted,
                                        fontWeight: FontWeight.w500,
                                        fontFeatures: const [
                                          FontFeature.tabularFigures(),
                                        ],
                                      ),
                                ),
                              ),
                              const SizedBox(height: 2),
                            ],
                            PlanStepRow(
                              step: previewSteps[i].step,
                              isArchived: true,
                              planInterrupted: plan.interrupted,
                              highlightInterruptedStep:
                                  plan.interrupted &&
                                  previewSteps[i].index == interruptedIdx,
                            ),
                          ],
                          if (hasOverflowSteps) ...[
                            const SizedBox(height: 4),
                            Align(
                              alignment: Alignment.centerLeft,
                              child: Material(
                                color: Colors.transparent,
                                child: InkWell(
                                  key: const ValueKey(
                                    'archived-plan-view-all-btn',
                                  ),
                                  borderRadius: BorderRadius.circular(8),
                                  onTap: _openingFullSheet
                                      ? null
                                      : () {
                                          _openingFullSheet = true;
                                          showArchivedPlanFullSheet(
                                            context,
                                            plan: plan,
                                          ).whenComplete(() {
                                            _openingFullSheet = false;
                                          });
                                        },
                                  child: ConstrainedBox(
                                    constraints: const BoxConstraints(
                                      minHeight: 40,
                                    ),
                                    child: Padding(
                                      padding: const EdgeInsets.only(right: 8),
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Text(
                                            BotMemoryText.planViewAllSteps(
                                              plan.steps.length,
                                            ),
                                            style: Theme.of(context)
                                                .textTheme
                                                .labelSmall
                                                ?.copyWith(
                                                  fontSize: 12,
                                                  color: tokens.primary,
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
                                            color: tokens.primary,
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    )
                  : const SizedBox.shrink(),
            ),
          ],
        ),
      ),
    );
  }
}

/// 当历史任务清单超过 8 步时，弹出完整只读 BottomSheet 查看全部步骤。
Future<void> showArchivedPlanFullSheet(
  BuildContext context, {
  required SessionPlanSnapshotModel plan,
}) {
  final tokens = context.appThemeTokens;
  final interruptedIdx = plan.interrupted
      ? plan.steps.indexWhere((s) => s.isInProgress)
      : -1;
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.liveDetailSheetMaxHeightRatio,
    builder: (sheetCtx) => KeyedSubtree(
      key: const ValueKey('archived-plan-full-sheet'),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 8, 8),
            child: Row(
              children: [
                Icon(
                  plan.interrupted
                      ? Icons.pause_circle_outline_rounded
                      : Icons.checklist_rounded,
                  size: 18,
                  color: plan.interrupted
                      ? tokens.warning
                      : (plan.isCompleted ? tokens.success : tokens.primary),
                ),
                const SizedBox(width: 8),
                Text(
                  sheetCtx.tr('任务清单'),
                  style: Theme.of(sheetCtx).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                if (plan.interrupted) ...[
                  const SizedBox(width: 8),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 7,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: tokens.warningSoft,
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(
                      sheetCtx.tr('已中断'),
                      style: Theme.of(sheetCtx).textTheme.labelSmall?.copyWith(
                        color: tokens.warning,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ],
                const Spacer(),
                Text(
                  '${plan.completedCount}/${plan.totalCount}',
                  style: Theme.of(sheetCtx).textTheme.labelMedium?.copyWith(
                    color: tokens.textSecondary,
                    fontWeight: FontWeight.w600,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.of(sheetCtx).pop(),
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
          Flexible(
            fit: FlexFit.loose,
            child: SelectionArea(
              child: ListView.separated(
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
                itemCount: plan.steps.length,
                separatorBuilder: (_, _) => const SizedBox(height: 6),
                itemBuilder: (ctx, index) => PlanStepRow(
                  step: plan.steps[index],
                  isArchived: true,
                  planInterrupted: plan.interrupted,
                  highlightInterruptedStep:
                      plan.interrupted && index == interruptedIdx,
                ),
              ),
            ),
          ),
        ],
      ),
    ),
  );
}
