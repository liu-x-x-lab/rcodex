import 'package:flutter/material.dart';

import '../features/session_detail/state/conversation_access.dart';
import '../l10n/app_text.dart';
import '../models/session_subagent_snapshot.dart';
import '../theme/app_theme_tokens.dart';
import 'session_floating_panel_chrome.dart';
import 'session_agent_action_icon.dart';
import 'session_subagent_card_parts.dart';
import 'session_subagent_collapsed_summary.dart';

/// 手机端采用中性连线和直接标签；状态同时用图标与文字表达，不依赖颜色。
class SessionAgentRelationshipPanel extends StatelessWidget {
  const SessionAgentRelationshipPanel({
    super.key,
    required this.agents,
    this.isLegacyTurnGroup = false,
    required this.expanded,
    required this.showCompleted,
    required this.onToggle,
    required this.onToggleCompleted,
    required this.onOpen,
    required this.stopStatus,
    required this.onStop,
    this.targetAgentId,
    this.targetKey,
  });

  final List<SessionSubagentModel> agents;
  final bool isLegacyTurnGroup;
  final bool expanded;
  final bool showCompleted;
  final VoidCallback onToggle;
  final VoidCallback onToggleCompleted;
  final ValueChanged<SessionSubagentModel> onOpen;
  final String? Function(String? id) stopStatus;
  final ValueChanged<List<String>> onStop;
  final String? targetAgentId;
  final GlobalKey? targetKey;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    // 与快照容量一致，完成项默认不布局；不再丢弃第 21 个以后的任务。
    final bounded = orderSessionSubagentsForDisplay(agents);
    final active = bounded
        .where((a) => !a.isCompleted && !a.isFailed && !a.isInterrupted)
        .toList();
    final attention = bounded
        .where((a) => a.isFailed || a.isInterrupted)
        .toList();
    final completed = bounded.where((a) => a.isCompleted).toList();
    final hasVisibleTasks =
        active.isNotEmpty ||
        attention.isNotEmpty ||
        (showCompleted && completed.isNotEmpty);
    final ready = bounded
        .where(
          (a) =>
              a.threadId?.trim().isNotEmpty == true &&
              stopStatus(a.threadId) == 'ready',
        )
        .map((a) => a.threadId!)
        .toList();
    final hasPending = bounded.any((a) => stopStatus(a.threadId) == 'pending');
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Material(
        key: const ValueKey('agent-relationship-surface'),
        // 与 Console 一致，用柔和底色分区，不再叠加外框和节点描边。
        color: Color.lerp(tokens.surface, tokens.surfaceSoft, 0.65),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InkWell(
              onTap: onToggle,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 44),
                  child: Row(
                    children: [
                      Icon(
                        expanded ? Icons.expand_more : Icons.chevron_right,
                        size: 20,
                        color: tokens.textMuted,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          '${context.tr(isLegacyTurnGroup ? '本轮 Agent 任务' : 'Agent 任务')} · ${bounded.length}',
                          style: TextStyle(
                            color: tokens.textSecondary,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                      if (completed.isNotEmpty)
                        Semantics(
                          label: '${context.tr('已完成')} ${completed.length}',
                          expanded: expanded && showCompleted,
                          child: TextButton(
                            key: const ValueKey('agent-completed-toggle'),
                            style: TextButton.styleFrom(
                              foregroundColor: tokens.textSecondary,
                              minimumSize: const Size(44, 44),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                              ),
                            ),
                            onPressed: () {
                              // 整组收起时直接打开完成项，不反向关闭已展开的完成组。
                              if (!expanded) onToggle();
                              if (expanded || !showCompleted) {
                                onToggleCompleted();
                              }
                            },
                            child: ExcludeSemantics(
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  IconTheme(
                                    data: IconThemeData(color: tokens.success),
                                    child: const SessionAgentActionIcon(
                                      kind:
                                          SessionAgentActionIconKind.completed,
                                    ),
                                  ),
                                  const SizedBox(width: 4),
                                  Text('${completed.length}'),
                                ],
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
            if (!expanded && bounded.isNotEmpty)
              InkWell(
                onTap: onToggle,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(10, 0, 10, 8),
                  child: SessionSubagentCollapsedSummary(
                    key: const ValueKey('agent-collapsed-summary'),
                    agents: bounded,
                  ),
                ),
              ),
            if (expanded)
              Padding(
                padding: const EdgeInsets.fromLTRB(10, 0, 10, 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      '${context.tr('进行中')} ${active.length} · ${context.tr('已完成')} ${completed.length} · ${context.tr('失败')} ${bounded.where((a) => a.isFailed).length} · ${context.tr('已中断')} ${bounded.where((a) => a.isInterrupted).length}',
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                      ),
                    ),
                    if (ready.isNotEmpty || hasPending)
                      Align(
                        alignment: Alignment.centerRight,
                        child: SessionSubagentActionButton(
                          tooltip: hasPending ? '正在停止' : '停止全部子 Agent',
                          pixelIcon: SessionAgentActionIconKind.stopAll,
                          destructive: true,
                          onPressed: hasPending || ready.isEmpty
                              ? null
                              : () => onStop(ready),
                        ),
                      ),
                    const SizedBox(height: 6),
                    if (hasVisibleTasks)
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 4,
                          ),
                          key: const ValueKey('agent-relationship-parent'),
                          decoration: BoxDecoration(
                            color:
                                Theme.of(context).brightness == Brightness.dark
                                ? tokens.surfaceSoft
                                : tokens.surface,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const SessionPixelSeedAvatar(
                                seed: 'main-agent',
                                size: 24,
                              ),
                              const SizedBox(width: 8),
                              Flexible(
                                child: Text(
                                  context.tr('主 Agent'),
                                  style: TextStyle(
                                    color: tokens.textPrimary,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    for (final agent in [
                      ...active,
                      ...attention,
                      if (showCompleted) ...completed,
                    ])
                      _TaskBranch(
                        key: agent.id == targetAgentId
                            ? targetKey
                            : ValueKey(agent.id),
                        agent: agent,
                        status: stopStatus(agent.threadId),
                        onOpen: () => onOpen(agent),
                        onStop: () => onStop([agent.threadId!]),
                      ),
                    if (!showCompleted && completed.isNotEmpty)
                      InkWell(
                        onTap: onToggleCompleted,
                        child: SessionSubagentCollapsedSummary(
                          key: const ValueKey('agent-completed-summary'),
                          agents: completed,
                        ),
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _TaskBranch extends StatelessWidget {
  const _TaskBranch({
    super.key,
    required this.agent,
    required this.status,
    required this.onOpen,
    required this.onStop,
  });
  final SessionSubagentModel agent;
  final String? status;
  final VoidCallback onOpen;
  final VoidCallback onStop;

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final connector = t.border.withValues(alpha: 0.55);
    final title = sessionSubagentExcerpt(
      agent.task?.trim().isNotEmpty == true ? agent.task! : agent.name,
      240,
    );
    final identity = {
      agent.name,
      if (agent.role != null) agent.role!,
    }.where((s) => s.trim().isNotEmpty && s != title).join(' · ');
    final detail = sessionSubagentSummary(agent);
    return Container(
      margin: const EdgeInsets.only(left: 12),
      decoration: BoxDecoration(
        border: Border(left: BorderSide(color: connector)),
      ),
      child: Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 12,
              margin: const EdgeInsets.only(top: 24),
              height: 1,
              color: connector,
            ),
            Expanded(
              child: Container(
                key: ValueKey('agent-task-surface:${agent.id}'),
                padding: const EdgeInsets.fromLTRB(8, 5, 6, 5),
                decoration: BoxDecoration(
                  color: Theme.of(context).brightness == Brightness.dark
                      ? t.surfaceSoft
                      : t.surface,
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              SessionPixelSeedAvatar(
                                seed: '${agent.id}:${agent.name}',
                                size: 24,
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  title,
                                  maxLines: 3,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontWeight: FontWeight.w600,
                                    color: t.textPrimary,
                                  ),
                                ),
                              ),
                              if (agent.isCompleted)
                                Tooltip(
                                  message: context.tr('已完成'),
                                  child: IconTheme(
                                    data: IconThemeData(color: t.success),
                                    child: const SessionAgentActionIcon(
                                      kind:
                                          SessionAgentActionIconKind.completed,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          if (identity.isNotEmpty || !agent.isCompleted)
                            Wrap(
                              spacing: 6,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                if (identity.isNotEmpty)
                                  Text(
                                    sessionSubagentExcerpt(identity, 160),
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(context).textTheme.bodySmall
                                        ?.copyWith(color: t.textMuted),
                                  ),
                                if (!agent.isCompleted)
                                  SessionSubagentStatusLabel(agent: agent),
                              ],
                            ),
                          if (detail != null)
                            Padding(
                              padding: const EdgeInsets.only(top: 3),
                              child: Text(
                                sessionSubagentExcerpt(detail, 180),
                                maxLines: 4,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodySmall
                                    ?.copyWith(
                                      color: t.textSecondary,
                                      height: 1.4,
                                    ),
                              ),
                            ),
                          SessionSubagentToolMetrics(agent: agent),
                        ],
                      ),
                    ),
                    // 固定右侧触控栏，不用 IntrinsicHeight 测量全部任务正文。
                    if (agent.threadId?.trim().isNotEmpty == true) ...[
                      const SizedBox(width: 6),
                      SizedBox(
                        key: ValueKey('agent-task-actions:${agent.id}'),
                        width: 44,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            SessionSubagentActionButton(
                              tooltip: '查看流水',
                              pixelIcon: SessionAgentActionIconKind.activity,
                              onPressed: onOpen,
                            ),
                            if (status != null)
                              SessionSubagentActionButton(
                                tooltip: status == 'ready' ? '停止' : '正在停止',
                                pixelIcon: SessionAgentActionIconKind.stop,
                                destructive: true,
                                onPressed: status == 'ready' ? onStop : null,
                              ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
