import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../di/app_scope.dart';
import '../../l10n/app_text.dart';
import '../../models/remote_session.dart';
import '../../models/session_summary.dart';
import '../../models/session_token_usage.dart';
import '../running_mascot_indicator.dart';
import '../app_toast.dart';
import '../session_overview_widgets.dart';

class SessionOverviewSheet extends StatelessWidget {
  const SessionOverviewSheet({
    super.key,
    required this.session,
    this.workspaceBranch,
    required this.mascotState,
    required this.statusColor,
    required this.stateHint,
    required this.modelLabel,
    required this.assistantCount,
    required this.commandCount,
    required this.pendingApprovalCount,
    required this.pendingInputCount,
    required this.tokenUsage,
    required this.summaryFuture,
    required this.forkingSession,
    this.canForkSession = true,
    required this.onOpenChanges,
    required this.onCopyPrompt,
    required this.onForkSession,
  });

  final RemoteSessionModel session;
  final String? workspaceBranch;
  final SessionMascotState mascotState;
  final Color statusColor;
  final String stateHint;
  final String modelLabel;
  final int assistantCount;
  final int commandCount;
  final int pendingApprovalCount;
  final int pendingInputCount;
  final SessionTokenUsageModel? tokenUsage;
  final Future<SessionSummaryModel> summaryFuture;
  final bool forkingSession;
  final bool canForkSession;
  final VoidCallback onOpenChanges;
  final VoidCallback onCopyPrompt;
  final VoidCallback onForkSession;

  Future<void> _copyWorkspacePath(BuildContext context) async {
    await Clipboard.setData(ClipboardData(text: session.workspacePath));
    if (context.mounted) {
      AppToast.showSuccess(context, context.tr('路径已复制'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final colorScheme = Theme.of(context).colorScheme;
    final presetName = session.agentPresetName?.trim() ?? '';
    final presetId = session.agentPreset?.trim() ?? '';
    final agentPresetLabel = presetName.isNotEmpty
        ? presetName
        : presetId.isNotEmpty
        ? presetId
        : null;
    return SafeArea(
      child: FractionallySizedBox(
        heightFactor: 0.92,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 12, 10),
              child: Row(
                children: [
                  SessionMascotIndicator(
                    state: mascotState,
                    size: 24,
                    compact: true,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      context.tr('会话概览'),
                      style: textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  Text(
                    session.statusLabel,
                    style: textTheme.labelLarge?.copyWith(
                      color: statusColor,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox(
                      width: double.infinity,
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Icon(
                              Icons.info_outline,
                              size: 18,
                              color: colorScheme.primary,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                stateHint,
                                style: textTheme.bodyMedium?.copyWith(
                                  height: 1.45,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 18),
                    FutureBuilder<SessionSummaryModel>(
                      future: summaryFuture,
                      builder: (context, snapshot) {
                        if (snapshot.connectionState ==
                            ConnectionState.waiting) {
                          return SessionOverviewSection(
                            title: context.tr('任务概览'),
                            child: const LinearProgressIndicator(minHeight: 4),
                          );
                        }
                        if (snapshot.hasError || snapshot.data == null) {
                          return SessionOverviewSection(
                            title: context.tr('任务概览'),
                            subtitle: context.tr('本地数据'),
                            child: Text(
                              stateHint,
                              style: textTheme.bodyMedium?.copyWith(
                                height: 1.42,
                              ),
                            ),
                          );
                        }
                        return _buildSummarySection(
                          context,
                          snapshot.data!,
                          assistant: session.isAssistant,
                        );
                      },
                    ),
                    const SizedBox(height: 16),
                    SessionOverviewSection(
                      title: context.tr('任务信息'),
                      child: Column(
                        children: [
                          if (!session.isAssistant) ...[
                            SessionMetaRow(
                              icon: Icons.folder_outlined,
                              label: context.tr('工作区'),
                              value: session.workspacePath,
                              maxLines: null,
                              selectable: true,
                              trailing: IconButton(
                                tooltip: context.tr('复制完整路径'),
                                visualDensity: VisualDensity.compact,
                                onPressed: session.workspacePath.isEmpty
                                    ? null
                                    : () => _copyWorkspacePath(context),
                                icon: const Icon(Icons.copy_rounded, size: 18),
                              ),
                            ),
                            const SizedBox(height: 10),
                            if (workspaceBranch?.trim().isNotEmpty ?? false) ...[
                              SessionMetaRow(
                                icon: Icons.account_tree_outlined,
                                label: context.tr('Git 分支'),
                                value: workspaceBranch!.trim(),
                              ),
                              const SizedBox(height: 10),
                            ],
                          ],
                          SessionMetaRow(
                            icon: Icons.replay_circle_filled_outlined,
                            label: context.tr('恢复状态'),
                            value: session.resumeLabel,
                          ),
                          const SizedBox(height: 10),
                          SessionMetaRow(
                            icon: Icons.auto_awesome_rounded,
                            label: context.tr('运行时'),
                            value: session.providerLabel,
                          ),
                          if (!session.isAssistant &&
                              agentPresetLabel != null) ...[
                            const SizedBox(height: 10),
                            SessionMetaRow(
                              icon: Icons.psychology_alt_outlined,
                              label: context.tr('Agent 模式'),
                              value: agentPresetLabel,
                            ),
                          ],
                          const SizedBox(height: 10),
                          SessionMetaRow(
                            icon: Icons.psychology_alt_outlined,
                            label: context.tr('模型'),
                            value: modelLabel,
                          ),
                          const SizedBox(height: 10),
                          SessionMetaRow(
                            icon: Icons.speed_rounded,
                            label: context.tr('速度'),
                            value: session.serviceTierLabel,
                          ),
                          const SizedBox(height: 10),
                          SessionMetaRow(
                            icon: Icons.psychology_outlined,
                            label: context.tr('推理强度'),
                            value: session.reasoningEffortLabel,
                          ),
                          const SizedBox(height: 12),
                          PromptPreviewBox(prompt: session.prompt),
                        ],
                      ),
                    ),
                    const SizedBox(height: 16),
                    SessionOverviewSection(
                      title: context.tr('当前进展'),
                      child: SessionOverviewMetricGrid(
                        metrics: [
                          SessionOverviewMetricData(
                            icon: Icons.chat_bubble_outline,
                            label: context.tr('助手回复'),
                            value: assistantCount.toString(),
                          ),
                          if (!session.isAssistant) ...[
                            SessionOverviewMetricData(
                              icon: Icons.terminal,
                              label: context.tr('命令/变更'),
                              value: commandCount.toString(),
                            ),
                            SessionOverviewMetricData(
                              icon: Icons.verified_user_outlined,
                              label: context.tr('待授权'),
                              value: pendingApprovalCount.toString(),
                              highlight: pendingApprovalCount > 0,
                            ),
                          ],
                          SessionOverviewMetricData(
                            icon: Icons.fact_check_outlined,
                            label: context.tr('待输入'),
                            value: pendingInputCount.toString(),
                            highlight: pendingInputCount > 0,
                          ),
                        ],
                      ),
                    ),
                    if (tokenUsage != null) ...[
                      const SizedBox(height: 16),
                      _buildUsageSection(context, tokenUsage!),
                    ],
                    if (!session.isResumable) ...[
                      const SizedBox(height: 16),
                      SessionOverviewSection(
                        title: context.tr('继续处理'),
                        child: Wrap(
                          spacing: 10,
                          runSpacing: 10,
                          children: [
                            OutlinedButton.icon(
                              onPressed: onCopyPrompt,
                              icon: const Icon(Icons.copy_all),
                              label: Text(context.tr('复制描述')),
                            ),
                            FilledButton.icon(
                              onPressed: forkingSession || !canForkSession
                                  ? null
                                  : onForkSession,
                              icon: forkingSession
                                  ? const SizedBox.square(
                                      dimension: 18,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                      ),
                                    )
                                  : const Icon(Icons.call_split),
                              label: Text(
                                forkingSession
                                    ? context.tr('正在新建')
                                    : context.tr('续开新会话'),
                              ),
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

  Widget _buildSummarySection(
    BuildContext context,
    SessionSummaryModel summary, {
    required bool assistant,
  }) {
    final textTheme = Theme.of(context).textTheme;
    final progressItems = assistant
        ? summary.progressItems
              .where((item) => item.type != 'command' && item.type != 'change')
              .toList(growable: false)
        : summary.progressItems;
    return SessionOverviewSection(
      title: context.tr('任务概览'),
      subtitle: summary.statusLabel,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            summary.nextAction,
            style: textTheme.titleSmall?.copyWith(
              fontWeight: FontWeight.w800,
              height: 1.35,
            ),
          ),
          const SizedBox(height: 12),
          if (!assistant)
            SessionOverviewMetricGrid(
              metrics: [
                SessionOverviewMetricData(
                  icon: Icons.difference_outlined,
                  label: context.tr('改动文件'),
                  value: summary.changedFilesCount.toString(),
                  highlight: summary.changedFilesCount > 0,
                ),
                SessionOverviewMetricData(
                  icon: Icons.addchart_rounded,
                  label: context.tr('增 / 删'),
                  value: '+${summary.insertions} / -${summary.deletions}',
                ),
                SessionOverviewMetricData(
                  icon: Icons.verified_user_outlined,
                  label: context.tr('待授权'),
                  value: summary.pendingApprovalCount.toString(),
                  highlight: summary.pendingApprovalCount > 0,
                ),
                SessionOverviewMetricData(
                  icon: Icons.fact_check_outlined,
                  label: context.tr('待输入'),
                  value: summary.pendingInputCount.toString(),
                  highlight: summary.pendingInputCount > 0,
                ),
              ],
            ),
          if (progressItems.isNotEmpty) ...[
            const SizedBox(height: 12),
            ...progressItems
                .take(4)
                .map(
                  (item) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: SessionMetaRow(
                      icon: Icons.timeline_rounded,
                      label: item.label,
                      value: item.detail,
                    ),
                  ),
                ),
          ],
          if (!assistant &&
              ((summary.latestTest ?? '').isNotEmpty ||
                  (summary.latestCommand ?? '').isNotEmpty)) ...[
            const SizedBox(height: 4),
            SessionMetaRow(
              icon: Icons.terminal,
              label: summary.latestTest == null
                  ? context.tr('最近命令')
                  : context.tr('最近测试'),
              value: summary.latestTest ?? summary.latestCommand ?? '',
            ),
          ],
          if (!assistant && summary.changedFilesCount > 0) ...[
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: () {
                Navigator.of(context).maybePop();
                AppScope.read(context).binding.addPostFrameCallback((_) {
                  onOpenChanges();
                });
              },
              icon: const Icon(Icons.difference_outlined),
              label: Text(context.tr('改动文件')),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildUsageSection(
    BuildContext context,
    SessionTokenUsageModel usage,
  ) {
    return SessionOverviewSection(
      title: context.tr('用量'),
      subtitle: _formatTokenUsageTime(usage.updatedAt),
      child: SessionUsageOverview(
        currentValue: _formatCount(usage.lastTokens),
        totalValue: _formatCount(usage.totalTokens),
        inputOutputValue:
            '${_formatCount(usage.totalInputTokens)} / ${_formatCount(usage.totalOutputTokens)}',
        cacheReasoningValue:
            '${_formatCount(usage.totalCachedInputTokens)} / ${_formatCount(usage.totalReasoningOutputTokens)}',
        contextLimitValue: _formatCount(usage.modelContextWindow),
      ),
    );
  }
}

String _formatCount(int value) {
  if (value >= 1000000) {
    final compact = value / 1000000;
    return compact >= 10
        ? '${compact.toStringAsFixed(0)}M'
        : '${compact.toStringAsFixed(1)}M';
  }
  final compact = value / 1000;
  return compact >= 10
      ? '${compact.toStringAsFixed(0)}K'
      : '${compact.toStringAsFixed(1)}K';
}

String _formatTokenUsageTime(String value) {
  final dateTime = DateTime.tryParse(value);
  if (dateTime == null) {
    return AppText.current('刚刚更新');
  }
  final local = dateTime.toLocal();
  return '${local.hour.toString().padLeft(2, '0')}:'
      '${local.minute.toString().padLeft(2, '0')}:'
      '${local.second.toString().padLeft(2, '0')} ${AppText.current('更新')}';
}
