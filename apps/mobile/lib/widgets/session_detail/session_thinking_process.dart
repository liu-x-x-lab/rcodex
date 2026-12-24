import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../features/session_detail/state/conversation_access.dart';
import '../../l10n/app_text.dart';
import '../../l10n/domains/session_text.dart';
import '../../models/auth_config.dart';
import '../../models/chat_message.dart';
import '../../models/session_turn_speed.dart';
import '../../models/session_conversation_turn.dart';
import '../chat_message_bubble.dart';
import '../../theme/app_motion.dart';
import '../motion/neon_shimmer_text.dart';
import '../pi_historical_diff.dart';
import '../system_event_card.dart';
import 'schedule_draft_card.dart';
import 'schedule_run_result_card.dart';
import 'input_request_card.dart';
import 'session_plan_card.dart';

class SessionConversationMessageView extends StatelessWidget {
  const SessionConversationMessageView({
    super.key,
    required this.message,
    this.gatewayConfig,
    required this.namespaceId,
    required this.sessionId,
    this.turnSpeed,
    this.onOpenSession,
    this.onBranch,
  });

  final ChatMessageModel message;
  final AuthConfig? gatewayConfig;
  final String namespaceId;
  final String sessionId;
  final SessionTurnSpeedModel? turnSpeed;
  final ValueChanged<String>? onOpenSession;
  final VoidCallback? onBranch;

  @override
  Widget build(BuildContext context) {
    final Widget content;
    if (message.isInputRequest) {
      content = InputRequestCard(request: message.inputRequest!);
    } else if (message.isPlan) {
      content = SessionPlanCard(snapshot: message.planSnapshot!);
    } else if (message.isScheduleDraft) {
      content = ScheduleDraftCard(
        draft: message.scheduleDraft!,
        gatewayConfig: gatewayConfig,
        namespaceId: namespaceId,
        onOpenSession: onOpenSession,
      );
    } else if (message.isScheduleRunResult) {
      content = ScheduleRunResultCard(
        result: message.scheduleRunResult!,
        gatewayConfig: gatewayConfig,
        namespaceId: namespaceId,
        sourceSessionId: sessionId,
        onOpenSession: onOpenSession,
      );
    } else {
      content =
          (message.isUser || message.isAssistant) &&
              !isSessionReasoningEvent(message)
          ? ChatMessageBubble(
              message: message,
              turnSpeed: turnSpeed,
              gatewayConfig: gatewayConfig,
              namespaceId: namespaceId,
              sessionId: sessionId,
              onBranch: onBranch,
            )
          : SystemEventCard(message: message);
    }

    final config = gatewayConfig;
    return config == null
        ? content
        : HistoricalDiffScope(
            load: (ref, offset) => const GatewayApi().fetchHistoricalContent(
              config,
              sessionId,
              ref,
              offset,
            ),
            child: content,
          );
  }
}

class SessionThinkingProcessHeader extends StatelessWidget {
  const SessionThinkingProcessHeader({
    super.key,
    required this.expanded,
    required this.elapsed,
    required this.status,
    required this.onToggle,
    this.summary,
    this.elapsedAt,
    this.clock,
  });

  final bool expanded;
  final Duration? elapsed;
  final SessionConversationTurnStatus status;
  final VoidCallback onToggle;
  final SessionProcessSummary? summary;

  /// 运行中阶段按 [clock] 实时计算耗时；只有标题随时钟重建，整页不再每秒刷新。
  final Duration? Function(DateTime now)? elapsedAt;
  final ValueListenable<DateTime>? clock;

  @override
  Widget build(BuildContext context) {
    final clock = this.clock;
    final elapsedAt = this.elapsedAt;
    if (clock == null || elapsedAt == null) {
      return _buildHeader(context, elapsed);
    }
    return ValueListenableBuilder<DateTime>(
      valueListenable: clock,
      builder: (context, now, _) => _buildHeader(context, elapsedAt(now)),
    );
  }

  Widget _buildHeader(BuildContext context, Duration? elapsed) {
    final colorScheme = Theme.of(context).colorScheme;
    final title = _title(context, elapsed);

    final isRunning = status == SessionConversationTurnStatus.running;
    final titleStyle = Theme.of(context).textTheme.bodySmall?.copyWith(
      color: colorScheme.primary,
      fontWeight: FontWeight.w700,
    );

    return Padding(
      padding: const EdgeInsets.only(top: 2, bottom: 6),
      child: Semantics(
        button: true,
        expanded: expanded,
        label: title,
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            key: const ValueKey('thinking-process-toggle'),
            onTap: onToggle,
            borderRadius: BorderRadius.circular(6),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 40),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 2),
                child: Row(
                  children: [
                    if (isRunning)
                      NeonThreeDotPulse(color: colorScheme.primary)
                    else
                      Icon(
                        Icons.psychology_alt_outlined,
                        size: 18,
                        color: colorScheme.primary,
                      ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: NeonShimmerText(
                        text: title,
                        active: isRunning,
                        style: titleStyle,
                      ),
                    ),
                    AnimatedRotation(
                      turns: expanded ? 0.5 : 0,
                      duration: AppMotion.resolveCrossFade(
                        context,
                        normal: AppMotion.snappyDuration,
                      ),
                      curve: AppMotion.snappyCurve,
                      child: Icon(
                        Icons.keyboard_arrow_down_rounded,
                        size: 20,
                        color: colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  String _title(BuildContext context, Duration? elapsed) {
    final summary = this.summary;
    if (summary == null) {
      return SessionText.executionProcessLabel(
        elapsed,
        failed: status == SessionConversationTurnStatus.failed,
        cancelled: status == SessionConversationTurnStatus.cancelled,
      );
    }

    final labels = summary.kinds
        .map((kind) {
          return switch (kind) {
            SessionProcessKind.command => context.tr('执行命令'),
            SessionProcessKind.file => context.tr('处理文件'),
            SessionProcessKind.search => context.tr('搜索内容'),
            SessionProcessKind.network => context.tr('获取信息'),
            SessionProcessKind.subagent => context.tr('协作 Agent'),
            SessionProcessKind.reasoning => context.tr('分析任务'),
            SessionProcessKind.approval => context.tr('授权申请'),
            SessionProcessKind.generic => context.tr('处理任务'),
          };
        })
        .toList(growable: false);
    final action = labels.isEmpty
        ? context.tr('处理任务')
        : labels.join(AppText.isCurrentEnglish ? ', ' : '、');
    final parts = <String>[
      action,
      SessionText.executionProcessItemCount(summary.itemCount),
      if (status == SessionConversationTurnStatus.failed) context.tr('失败'),
      if (status == SessionConversationTurnStatus.cancelled) context.tr('已取消'),
      if (elapsed != null) SessionText.thinkingDuration(elapsed),
    ];
    return parts.join(' · ');
  }
}

/// 展开过程中的单条懒渲染消息。
///
/// 每条消息独立成为外层 ListView 子项，避免一个大轮次用 Column 同时创建全部
/// RenderObject。首尾标记只用于保持原有连续引导线的圆润留白。
class SessionThinkingProcessMessageView extends StatelessWidget {
  const SessionThinkingProcessMessageView({
    super.key,
    required this.message,
    required this.isFirst,
    required this.isLast,
    this.gatewayConfig,
    required this.namespaceId,
    required this.sessionId,
    this.onOpenSession,
  });

  final ChatMessageModel message;
  final bool isFirst;
  final bool isLast;
  final AuthConfig? gatewayConfig;
  final String namespaceId;
  final String sessionId;
  final ValueChanged<String>? onOpenSession;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      margin: const EdgeInsets.only(left: 8),
      padding: EdgeInsets.only(
        left: 12,
        top: isFirst ? 0 : 0,
        bottom: isLast ? 2 : 0,
      ),
      decoration: BoxDecoration(
        border: Border(left: BorderSide(color: colorScheme.outlineVariant)),
      ),
      child: SessionConversationMessageView(
        key: ValueKey('thinking-message-${message.id}'),
        message: message,
        gatewayConfig: gatewayConfig,
        namespaceId: namespaceId,
        sessionId: sessionId,
        onOpenSession: onOpenSession,
      ),
    );
  }
}
