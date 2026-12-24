import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../l10n/domains/bot_memory_text.dart';
import '../../models/session_plan_snapshot.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';

/// 返回计划当前主推步骤（优先进行中，其次首个待处理，最后末步）。
SessionPlanStepModel resolvePlanPrimaryStep(SessionPlanSnapshotModel plan) {
  return plan.activeStep ?? plan.steps.first;
}

/// 返回 1-based 当前焦点步骤序号，供 `k/N` 进度展示。
int resolvePlanActiveDisplayIndex(SessionPlanSnapshotModel plan) {
  if (plan.steps.isEmpty) return 0;
  final primary = resolvePlanPrimaryStep(plan);
  final index = plan.steps.indexOf(primary);
  return index < 0 ? 1 : index + 1;
}

/// 计算 2dp 底部进度细线的归一化比例。
double resolvePlanProgressFraction(SessionPlanSnapshotModel plan) {
  if (plan.totalCount <= 0) return 0;
  final inProgressBonus = plan.steps.any((s) => s.isInProgress) ? 0.35 : 0.0;
  return ((plan.completedCount + inProgressBonus) / plan.totalCount)
      .clamp(0.06, 1.0)
      .toDouble();
}

/// 单条计划步骤指示器（4 态区分：实时进行中、已完成、待处理、归档已中断）。
class PlanStepStatusIndicator extends StatefulWidget {
  const PlanStepStatusIndicator({
    super.key,
    required this.step,
    this.isArchived = false,
    this.planInterrupted = false,
    this.size = 16,
  });

  final SessionPlanStepModel step;
  final bool isArchived;
  final bool planInterrupted;
  final double size;

  @override
  State<PlanStepStatusIndicator> createState() =>
      _PlanStepStatusIndicatorState();
}

class _PlanStepStatusIndicatorState extends State<PlanStepStatusIndicator>
    with SingleTickerProviderStateMixin {
  AnimationController? _controller;

  bool get _shouldAnimate =>
      !widget.isArchived &&
      !widget.planInterrupted &&
      widget.step.isInProgress;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncAnimationController();
  }

  @override
  void didUpdateWidget(covariant PlanStepStatusIndicator oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.isArchived != widget.isArchived ||
        oldWidget.planInterrupted != widget.planInterrupted ||
        oldWidget.step.status != widget.step.status) {
      _syncAnimationController();
    }
  }

  void _syncAnimationController() {
    final reduced =
        AppMotion.isReduced(context) ||
        MediaQuery.maybeDisableAnimationsOf(context) == true;
    if (_shouldAnimate && !reduced) {
      _controller ??= AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 1100),
      );
      if (!_controller!.isAnimating) {
        _controller!.repeat();
      }
    } else {
      _controller?.stop();
    }
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;

    if (widget.step.isCompleted) {
      return Icon(
        Icons.check_circle_rounded,
        size: widget.size,
        color: tokens.success,
      );
    }

    if (widget.step.isInProgress &&
        (widget.isArchived || widget.planInterrupted)) {
      return Icon(
        Icons.pause_circle_rounded,
        size: widget.size,
        color: tokens.warning,
      );
    }

    if (widget.step.isInProgress) {
      final arc = CustomPaint(
        size: Size.square(widget.size),
        painter: _LiveArcPainter(color: tokens.primary),
      );
      final controller = _controller;
      if (controller == null || !_shouldAnimate) {
        return arc;
      }
      return RotationTransition(turns: controller, child: arc);
    }

    final circleDim = math.max(12.0, widget.size - 2);
    return SizedBox.square(
      dimension: widget.size,
      child: Center(
        child: Container(
          width: circleDim,
          height: circleDim,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(
              color: tokens.textMuted.withValues(alpha: 0.55),
              width: 1.5,
            ),
          ),
        ),
      ),
    );
  }
}

class _LiveArcPainter extends CustomPainter {
  const _LiveArcPainter({required this.color});

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final strokeWidth = math.max(1.8, size.shortestSide * 0.13);
    final inset = strokeWidth / 2 + 0.6;
    final rect = Rect.fromLTWH(
      inset,
      inset,
      size.width - inset * 2,
      size.height - inset * 2,
    );
    final trackPaint = Paint()
      ..color = color.withValues(alpha: 0.20)
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth;
    canvas.drawOval(rect, trackPaint);

    final arcPaint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(rect, -math.pi / 2, math.pi * 1.45, false, arcPaint);
  }

  @override
  bool shouldRepaint(covariant _LiveArcPainter oldDelegate) =>
      oldDelegate.color != color;
}

/// 统一任务清单步骤行。
///
/// 历史归档或已中断状态严格禁止任何旋转/呼吸动效；当 `highlightInterruptedStep`
/// 生效时，为中断当步渲染柔暖琥珀背景与「中断于此」静态微标。
class PlanStepRow extends StatelessWidget {
  const PlanStepRow({
    super.key,
    required this.step,
    this.isArchived = false,
    this.planInterrupted = false,
    this.highlightInterruptedStep = false,
  });

  final SessionPlanStepModel step;
  final bool isArchived;
  final bool planInterrupted;
  final bool highlightInterruptedStep;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final showStoppedHere =
        highlightInterruptedStep && planInterrupted && step.isInProgress;

    final String statusLabel;
    if (step.isCompleted) {
      statusLabel = context.tr('已完成');
    } else if (step.isInProgress && (isArchived || planInterrupted)) {
      statusLabel = context.tr('已中断');
    } else if (step.isInProgress) {
      statusLabel = context.tr('进行中');
    } else {
      statusLabel = context.tr('待处理');
    }

    final Color textColor;
    final FontWeight fontWeight;
    if (step.isInProgress) {
      textColor = tokens.textPrimary;
      fontWeight = FontWeight.w600;
    } else if (step.isCompleted) {
      textColor = tokens.textSecondary;
      fontWeight = FontWeight.w400;
    } else {
      textColor = tokens.textSecondary.withValues(alpha: 0.72);
      fontWeight = FontWeight.w400;
    }

    final rowContent = Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 1.5),
          child: PlanStepStatusIndicator(
            step: step,
            isArchived: isArchived,
            planInterrupted: planInterrupted,
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            step.step,
            softWrap: true,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: textColor,
              fontWeight: fontWeight,
              height: 1.38,
            ),
          ),
        ),
        if (showStoppedHere) ...[
          const SizedBox(width: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            decoration: BoxDecoration(
              color: tokens.warningSoft,
              borderRadius: BorderRadius.circular(6),
            ),
            child: Text(
              context.tr('中断于此'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: tokens.warning,
                fontSize: 10,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ],
    );

    return Semantics(
      label: BotMemoryText.planStepAccessibility(statusLabel, step.step),
      child: showStoppedHere
          ? Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
              decoration: BoxDecoration(
                color: tokens.warningSoft.withValues(alpha: 0.42),
                borderRadius: BorderRadius.circular(8),
              ),
              child: rowContent,
            )
          : Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: rowContent,
            ),
    );
  }
}
