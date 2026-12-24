import 'package:flutter/material.dart';

import '../../routing/app_router.dart';
import '../../features/schedules/state/schedule_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/schedule_run_result.dart';
import '../../screens/schedule_run_screen.dart';
import '../../theme/app_theme_tokens.dart';
import '../../theme/app_settings_style.dart';
import '../markdown_message_content.dart';

class ScheduleRunResultCard extends StatefulWidget {
  const ScheduleRunResultCard({
    super.key,
    required this.result,
    this.gatewayConfig,
    required this.namespaceId,
    required this.sourceSessionId,
    this.onOpenSession,
  });

  final ScheduleRunResultModel result;
  final AuthConfig? gatewayConfig;
  final String namespaceId;
  final String sourceSessionId;
  final ValueChanged<String>? onOpenSession;

  @override
  State<ScheduleRunResultCard> createState() => _ScheduleRunResultCardState();
}

class _ScheduleRunResultCardState extends State<ScheduleRunResultCard> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final result = widget.result;
    final presentation = _statusPresentation(result.status, tokens);
    final summary = result.resultSummary.isNotEmpty
        ? result.resultSummary
        : context.tr('任务已结束。');

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: tokens.surface,
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                Icons.event_available_outlined,
                size: 19,
                color: presentation.$2,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      context.tr('定时任务结果'),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      result.scheduleName,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                        color: tokens.textPrimary,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              _ResultStatusChip(label: presentation.$1, color: presentation.$2),
            ],
          ),
          const SizedBox(height: 9),
          Text(
            summary,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.textSecondary,
              height: 1.5,
            ),
          ),
          if (_expanded && result.hasDetailedContent) ...[
            const SizedBox(height: 10),
            const SizedBox(height: 8),
            const SizedBox(height: 9),
            MarkdownMessageContent(
              text: result.content,
              foregroundColor: tokens.textPrimary,
              codeBackgroundColor: tokens.surfaceSoft,
              quoteAccentColor: tokens.primary,
              gatewayConfig: widget.gatewayConfig,
              sessionId: result.executionSessionId ?? widget.sourceSessionId,
              namespaceId: widget.namespaceId,
              codeFontFamily: 'JetBrainsMono',
            ),
          ],
          if (result.hasDetailedContent ||
              (widget.gatewayConfig != null &&
                  result.scheduleRunId.isNotEmpty) ||
              (result.hasExecutionSession && widget.onOpenSession != null)) ...[
            const SizedBox(height: 10),
            Wrap(
              alignment: WrapAlignment.end,
              spacing: 8,
              runSpacing: 8,
              children: [
                if (widget.gatewayConfig != null &&
                    result.scheduleRunId.isNotEmpty)
                  OutlinedButton(
                    onPressed: () => AppRouter.pushPage<void>(
                      context,
                      (_) => ScheduleRunScreen(
                        repository: ScheduleRepository(
                          config: widget.gatewayConfig!,
                          namespaceId: widget.namespaceId,
                        ),
                        runId: result.scheduleRunId,
                      ),
                    ),
                    child: Text(context.tr('查看本次执行')),
                  ),
                if (result.hasDetailedContent)
                  OutlinedButton(
                    onPressed: () => setState(() => _expanded = !_expanded),
                    child: Text(context.tr(_expanded ? '收起完整结果' : '展开完整结果')),
                  ),
                if (result.hasExecutionSession && widget.onOpenSession != null)
                  FilledButton.icon(
                    onPressed: () =>
                        widget.onOpenSession!(result.executionSessionId!),
                    icon: const Icon(Icons.open_in_new_rounded, size: 17),
                    label: Text(context.tr('查看会话')),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  (String, Color) _statusPresentation(String status, AppThemeTokens tokens) {
    return switch (status) {
      'succeeded' => (AppText.current('已完成'), tokens.success),
      'failed' => (AppText.current('失败'), tokens.danger),
      'cancelled' => (AppText.current('已取消'), tokens.neutral),
      'skipped_busy' => (AppText.current('已跳过'), tokens.neutral),
      'needs_attention' => (AppText.current('需处理'), tokens.warning),
      _ => (AppText.current('已结束'), tokens.neutral),
    };
  }
}

class _ResultStatusChip extends StatelessWidget {
  const _ResultStatusChip({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.09),
        border: Border.all(color: color.withValues(alpha: 0.28)),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: color,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}
