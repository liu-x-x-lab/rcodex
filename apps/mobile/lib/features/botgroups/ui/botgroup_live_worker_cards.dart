import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/motion/agent_avatar_badge.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/botgroups/botgroup_workflow_cards.dart';

Widget buildFocusHeader(
  BuildContext context, {
  required BotGroupLiveActivityModel focus,
  required BotGroupMemberModel? member,
  required bool isWaiting,
  required String silenceText,
  required bool multiMember,
  required String? confirmInterruptBotId,
  required String? interruptingBotId,
  required ValueChanged<String> handleInterruptBot,
}) {
  final tokens = context.appThemeTokens;
  final avatar = TaskBotAvatarScope.resolveAvatar(
    context,
    direct: focus.botAvatar,
    member: member?.avatar,
    botId: focus.botId,
  );
  final modelName =
      formatBotGroupModelAndEffort(
        model: focus.model ?? member?.model,
        provider: member?.provider,
        reasoningEffort: member?.reasoningEffort,
      ) ??
      '';
  final isConfirmingThis = confirmInterruptBotId == focus.botId;
  final isInterruptingThis = interruptingBotId == focus.botId;

  return Row(
    children: [
      AgentAvatarBadge(
        size: 28,
        state: isWaiting
            ? AgentPresenceState.error
            : AgentPresenceState.working,
        cutoutColor: tokens.surface,
        child: avatar != null
            ? TaskBotAvatar(avatar: avatar, size: 28)
            : CircleAvatar(
                radius: 14,
                backgroundColor: tokens.primary.withValues(alpha: 0.14),
                child: Text(
                  focus.botName.isNotEmpty
                      ? focus.botName.substring(0, 1)
                      : 'B',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    color: tokens.primary,
                  ),
                ),
              ),
      ),
      const SizedBox(width: 8),
      Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Flexible(
                  child: Text(
                    focus.botName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelLarge?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                if (isWaiting)
                  Text(
                    context.tr('待你审批'),
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: tokens.warning,
                      fontWeight: FontWeight.w700,
                    ),
                  )
                else if (silenceText.isNotEmpty)
                  Text(
                    BotMemoryText.botGroupWaitingResponse(silenceText),
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: tokens.warning,
                      fontWeight: FontWeight.w600,
                    ),
                  )
                else
                  Text(
                    context.tr('工作中'),
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: tokens.primary,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
              ],
            ),
            if (modelName.isNotEmpty)
              Text(
                modelName,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(
                  context,
                ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
              ),
          ],
        ),
      ),
      if (multiMember) ...[
        const SizedBox(width: 8),
        isConfirmingThis
            ? FilledButton(
                key: ValueKey('botgroup-live-interrupt-bot-${focus.botId}'),
                onPressed: isInterruptingThis
                    ? null
                    : () => handleInterruptBot(focus.botId),
                style: FilledButton.styleFrom(
                  backgroundColor: tokens.danger,
                  foregroundColor: Theme.of(context).colorScheme.onError,
                  minimumSize: const Size(0, 32),
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  visualDensity: VisualDensity.compact,
                ),
                child: Text(context.tr('确认打断？')),
              )
            : OutlinedButton(
                key: ValueKey('botgroup-live-interrupt-bot-${focus.botId}'),
                onPressed: isInterruptingThis
                    ? null
                    : () => handleInterruptBot(focus.botId),
                style: OutlinedButton.styleFrom(
                  foregroundColor: tokens.danger,
                  side: BorderSide(
                    color: tokens.danger.withValues(alpha: 0.45),
                  ),
                  minimumSize: const Size(0, 32),
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  visualDensity: VisualDensity.compact,
                ),
                child: isInterruptingThis
                    ? const SizedBox.square(
                        dimension: 12,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(context.tr('打断此成员')),
              ),
      ],
    ],
  );
}

Widget buildApprovalCard(
  BuildContext context,
  BotGroupPendingApprovalModel pending, {
  required String? resolvingApprovalId,
  required String? resolvingDecision,
  required String? approvalError,
  required void Function(BotGroupPendingApprovalModel, String) handleApproval,
}) {
  final tokens = context.appThemeTokens;
  final busy = resolvingApprovalId == pending.id;
  final commandText = pending.summary.trim().isNotEmpty
      ? pending.summary.trim()
      : '待审批操作';

  return Container(
    key: ValueKey('botgroup-approval-card-${pending.id}'),
    clipBehavior: Clip.antiAlias,
    decoration: BoxDecoration(
      color: tokens.warningSoft,
      borderRadius: BorderRadius.circular(14),
    ),
    child: Stack(
      children: [
        Positioned(
          left: 0,
          top: 0,
          bottom: 0,
          width: 3,
          child: ColoredBox(color: tokens.warning),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(17, 14, 14, 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                pending.reason ?? context.tr('该成员请求执行敏感操作，请确认后继续：'),
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: tokens.warning,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 10),
              GestureDetector(
                onLongPress: () {
                  Clipboard.setData(ClipboardData(text: commandText));
                  AppHaptics.tick();
                  AppToast.showSuccess(context, context.tr('已复制命令全文'));
                },
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 140),
                  child: Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: tokens.surface,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: SingleChildScrollView(
                      child: SelectableText(
                        commandText,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontFamily: 'monospace',
                          height: 1.45,
                          color: tokens.textPrimary,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              if (approvalError != null) ...[
                const SizedBox(height: 8),
                Text(
                  approvalError,
                  style: Theme.of(
                    context,
                  ).textTheme.labelSmall?.copyWith(color: tokens.danger),
                ),
              ],
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                height: 44,
                child: FilledButton(
                  key: ValueKey('botgroup-approval-approve-${pending.id}'),
                  onPressed: busy
                      ? null
                      : () => handleApproval(pending, 'approved'),
                  child: busy && resolvingDecision == 'approved'
                      ? const SizedBox.square(
                          dimension: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : Text(context.tr('允许本次')),
                ),
              ),
              if (pending.allowsAlways) ...[
                const SizedBox(height: 8),
                SizedBox(
                  width: double.infinity,
                  height: 44,
                  child: OutlinedButton(
                    key: ValueKey('botgroup-approval-always-${pending.id}'),
                    onPressed: busy
                        ? null
                        : () => handleApproval(pending, 'always'),
                    child: busy && resolvingDecision == 'always'
                        ? const SizedBox.square(
                            dimension: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : Text(context.tr('本会话始终允许')),
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  context.tr('仅当前成员本会话自动放行，开启新话题失效'),
                  style: Theme.of(
                    context,
                  ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                ),
              ],
              const SizedBox(height: 8),
              SizedBox(
                width: double.infinity,
                height: 44,
                child: OutlinedButton(
                  key: ValueKey('botgroup-approval-reject-${pending.id}'),
                  onPressed: busy
                      ? null
                      : () => handleApproval(pending, 'rejected'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: tokens.danger,
                    side: BorderSide(
                      color: tokens.danger.withValues(alpha: 0.45),
                    ),
                  ),
                  child: busy && resolvingDecision == 'rejected'
                      ? const SizedBox.square(
                          dimension: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : Text(context.tr('拒绝')),
                ),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}
