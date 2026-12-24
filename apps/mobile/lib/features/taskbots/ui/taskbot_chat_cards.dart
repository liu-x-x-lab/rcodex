import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import '../../../l10n/app_text.dart';
import '../../../models/taskbot.dart';
import '../../../models/taskbot_process.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/message_delivery_badges.dart';
import '../../../widgets/motion/neon_shimmer_text.dart';
import '../../../widgets/taskbots/taskbot_process_view.dart';
part 'taskbot_activity_cards.dart';

/// 人格首次引导轻卡片。
class TaskBotPersonaGuideCard extends StatelessWidget {
  const TaskBotPersonaGuideCard({
    super.key,
    required this.botName,
    required this.personaState,
    required this.extracting,
    required this.onStartChatGuide,
    required this.onQuickExtract,
    required this.onDismiss,
  });

  final String botName;
  final TaskBotPersonaState personaState;
  final bool extracting;
  final VoidCallback onStartChatGuide;
  final VoidCallback onQuickExtract;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final missing = personaState.missingDimensions.isNotEmpty
        ? personaState.missingDimensions.join('、')
        : context.tr('服务对象、沟通风格、汇报偏好、协作红线');

    return Container(
      key: const ValueKey('taskbot-persona-guide-card'),
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      decoration: BoxDecoration(
        color: tokens.primary.withValues(alpha: 0.05),
        borderRadius: const BorderRadius.only(
          topRight: Radius.circular(12),
          bottomRight: Radius.circular(12),
        ),
        border: Border(
          left: BorderSide(
            color: tokens.primary.withValues(alpha: 0.58),
            width: 3,
          ),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '${context.tr('完善人格与偏好')} · ${personaState.completeness}%',
                  style: Theme.of(
                    context,
                  ).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w700),
                ),
              ),
              TextButton(
                onPressed: onDismiss,
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                ),
                child: Text(context.tr('暂不需要')),
              ),
            ],
          ),
          Text(
            '${context.tr('待明确')}：$missing',
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.textSecondary,
              height: 1.4,
            ),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                onPressed: onStartChatGuide,
                style: FilledButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                ),
                child: Text(context.tr('对话引导设定')),
              ),
              OutlinedButton(
                onPressed: extracting ? null : onQuickExtract,
                style: OutlinedButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                ),
                child: Text(
                  extracting ? context.tr('正在提炼…') : context.tr('从仓库与历史提炼'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// 待确认方案内联操作卡片（支持确认执行、补充意见重析或取消）。
class TaskBotAwaitingConfirmationCard extends StatefulWidget {
  const TaskBotAwaitingConfirmationCard({
    super.key,
    required this.task,
    required this.busy,
    required this.onConfirm,
    required this.onRevise,
    required this.onCancel,
  });

  final TaskBotActiveTask task;
  final bool busy;
  final ValueChanged<String> onConfirm;
  final ValueChanged<String> onRevise;
  final VoidCallback onCancel;

  @override
  State<TaskBotAwaitingConfirmationCard> createState() =>
      _TaskBotAwaitingConfirmationCardState();
}

class _TaskBotAwaitingConfirmationCardState
    extends State<TaskBotAwaitingConfirmationCard> {
  final TextEditingController _noteController = TextEditingController();

  @override
  void dispose() {
    _noteController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      key: ValueKey('taskbot-confirm-card-${widget.task.id}'),
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      decoration: BoxDecoration(
        color: tokens.warningSoft,
        borderRadius: const BorderRadius.only(
          topRight: Radius.circular(12),
          bottomRight: Radius.circular(12),
        ),
        border: Border(
          left: BorderSide(
            color: tokens.warning.withValues(alpha: 0.68),
            width: 3,
          ),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(
                  color: tokens.warning.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  context.tr('待确认方案'),
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: tokens.warning,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  widget.task.id,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: tokens.textMuted,
                    fontFamily: 'JetBrainsMono',
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            widget.task.title,
            style: Theme.of(
              context,
            ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _noteController,
            enabled: !widget.busy,
            minLines: 1,
            maxLines: 3,
            decoration: InputDecoration(
              isDense: true,
              hintText: context.tr('可选：补充确认要求或重析意见'),
              filled: true,
              fillColor: tokens.surface,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(10),
                borderSide: BorderSide.none,
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(10),
                borderSide: BorderSide.none,
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(10),
                borderSide: BorderSide(color: tokens.primary, width: 1.5),
              ),
            ),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                onPressed: widget.busy
                    ? null
                    : () => widget.onConfirm(_noteController.text.trim()),
                style: FilledButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                ),
                child: Text(context.tr('确认并执行')),
              ),
              OutlinedButton(
                onPressed: widget.busy
                    ? null
                    : () => widget.onRevise(_noteController.text.trim()),
                style: OutlinedButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                ),
                child: Text(context.tr('按意见重析')),
              ),
              TextButton(
                onPressed: widget.busy ? null : widget.onCancel,
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                ),
                child: Text(context.tr('取消')),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
