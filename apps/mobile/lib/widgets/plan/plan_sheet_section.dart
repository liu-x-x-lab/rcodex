import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/session_plan_snapshot.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';
import 'plan_step_row.dart';

/// 2dp 底部极细任务进度条（用于实时悬浮胶囊/卡片底边）。
class PlanProgressHairline extends StatelessWidget {
  const PlanProgressHairline({super.key, required this.plan});

  final SessionPlanSnapshotModel plan;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final fraction = resolvePlanProgressFraction(plan);
    return SizedBox(
      height: 2,
      child: ColoredBox(
        color: tokens.border.withValues(alpha: 0.35),
        child: Align(
          alignment: Alignment.centerLeft,
          child: AnimatedFractionallySizedBox(
            duration: AppMotion.resolve(
              context,
              const Duration(milliseconds: 220),
            ),
            curve: Curves.easeOutCubic,
            widthFactor: fraction,
            child: ColoredBox(
              color: plan.interrupted ? tokens.warning : tokens.primary,
              child: const SizedBox.expand(),
            ),
          ),
        ),
      ),
    );
  }
}

/// 过程 Sheet 内置任务清单区块（零边框实色基底 `surfaceSoft`，展示全部步骤进度）。
class PlanSheetSection extends StatelessWidget {
  const PlanSheetSection({super.key, required this.plan});

  final SessionPlanSnapshotModel plan;

  @override
  Widget build(BuildContext context) {
    if (plan.isEmpty) {
      return const SizedBox.shrink();
    }
    final tokens = context.appThemeTokens;
    final displayIdx = resolvePlanActiveDisplayIndex(plan);
    return Container(
      key: const ValueKey('plan-sheet-section'),
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                Icons.checklist_rounded,
                size: 16,
                color: plan.interrupted ? tokens.warning : tokens.primary,
              ),
              const SizedBox(width: 6),
              Text(
                context.tr('任务清单'),
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: tokens.textPrimary,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const Spacer(),
              Text(
                '$displayIdx/${plan.totalCount}',
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: tokens.textSecondary,
                  fontWeight: FontWeight.w600,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          for (var i = 0; i < plan.steps.length; i += 1) ...[
            if (i > 0) const SizedBox(height: 4),
            PlanStepRow(
              step: plan.steps[i],
              isArchived: false,
              planInterrupted: plan.interrupted,
              highlightInterruptedStep:
                  plan.interrupted && plan.steps[i].isInProgress,
            ),
          ],
        ],
      ),
    );
  }
}
