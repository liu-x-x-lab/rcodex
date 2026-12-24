import '../../../l10n/app_text.dart';
import '../../../widgets/botgroups/botgroup_live_trace_parser.dart';
import 'botgroup_live_models.dart';
import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import '../../../theme/app_theme_tokens.dart';

Widget buildStepRow(BuildContext context, BotGroupLiveStepModel step) {
  final tokens = context.appThemeTokens;
  final running = step.status == 'running';
  final failed = step.status == 'failed';
  return Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Padding(
        padding: const EdgeInsets.only(top: 2),
        child: running
            ? SizedBox(
                width: 12,
                height: 12,
                child: CircularProgressIndicator(
                  strokeWidth: 1.7,
                  color: tokens.primary,
                ),
              )
            : Icon(
                failed
                    ? Icons.close_rounded
                    : Icons.check_circle_outline_rounded,
                size: 14,
                color: failed ? tokens.danger : tokens.success,
              ),
      ),
      const SizedBox(width: 8),
      if (step.at != null && step.at!.isNotEmpty) ...[
        Text(
          step.at!,
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            color: tokens.textMuted,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
        const SizedBox(width: 6),
      ],
      Expanded(
        child: Text(
          step.title,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: tokens.textPrimary,
            height: 1.4,
          ),
        ),
      ),
    ],
  );
}

class SheetNoteBox extends StatelessWidget {
  const SheetNoteBox({
    super.key,
    required this.label,
    required this.text,
    required this.accent,
  });

  final String label;
  final String text;
  final bool accent;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: accent
            ? tokens.primary.withValues(alpha: 0.06)
            : tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: tokens.textMuted,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            text,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.textSecondary,
              height: 1.45,
            ),
          ),
        ],
      ),
    );
  }
}

List<Widget> buildLiveTraceCards(
  BuildContext context,
  BotGroupLiveActivityModel focus,
  BotGroupLiveTrace? focusTrace,
) {
  final tokens = context.appThemeTokens;
  final steps = (focusTrace != null && focusTrace.steps.isNotEmpty)
      ? focusTrace.steps
      : focus.steps;
  final shownSteps = steps.length > 10
      ? steps.sublist(steps.length - 10)
      : steps;
  final reasoning = formatBotGroupReadableReasoning(
    (focus.reasoning?.trim().isNotEmpty == true)
        ? focus.reasoning
        : focusTrace?.reasoning,
  );
  final preview = (focus.preview?.trim().isNotEmpty == true)
      ? focus.preview!.trim()
      : (focusTrace?.preview ?? '');
  return [
    if (shownSteps.isEmpty)
      Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: tokens.surfaceSoft,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Text(
          '${resolveActivityLabel(focus, focusTrace)}\n${context.tr('正在同步实时执行步骤…')}',
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: tokens.textSecondary,
            height: 1.5,
          ),
        ),
      )
    else
      Column(
        key: ValueKey('botgroup-live-trace-${focus.liveKey}'),
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var i = 0; i < shownSteps.length; i += 1) ...[
            if (i > 0) const SizedBox(height: 6),
            buildStepRow(context, shownSteps[i]),
          ],
        ],
      ),
    if (reasoning.isNotEmpty) ...[
      const SizedBox(height: 12),
      SheetNoteBox(label: context.tr('思考摘要'), text: reasoning, accent: false),
    ],
    if (preview.isNotEmpty) ...[
      const SizedBox(height: 10),
      SheetNoteBox(label: context.tr('最新输出'), text: preview, accent: true),
    ],
  ];
}
