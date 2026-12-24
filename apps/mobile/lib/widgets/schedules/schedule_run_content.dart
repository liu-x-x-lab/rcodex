import '../../l10n/app_text.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../models/scheduled_run.dart';
import '../../features/schedules/state/schedule_access.dart';
import '../../theme/app_theme_tokens.dart';
import '../markdown_message_content.dart';
import '../app_toast.dart';
import 'schedule_layout.dart';
import 'schedule_ui.dart';
import 'schedule_run_diagnostics.dart';

class ScheduleRunContent extends StatelessWidget {
  const ScheduleRunContent({
    super.key,
    required this.details,
    required this.repository,
  });
  final ScheduledRunDetails details;
  final ScheduleRepository repository;
  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final run = details.run;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ScheduleSection(
          children: [
            Text(run.scheduleName, style: ScheduleType.title(context)),
            const SizedBox(height: 8),
            ScheduleStatus(run.status),
            ScheduleRunDiagnostics(details: details),
            const SizedBox(height: 10),
            Text(
              scheduleLocalized(
                '${scheduleTime(run.plannedAt)} · 耗时 ${details.data['elapsedSeconds'] ?? 0} 秒',
                '${scheduleTime(run.plannedAt)} · ${details.data['elapsedSeconds'] ?? 0}s elapsed',
              ),
              style: ScheduleType.meta(context),
            ),
            if (run.active) ...[
              const SizedBox(height: 16),
              Text(
                scheduleStatus(details.data['phase'] as String?),
                style: ScheduleType.section(
                  context,
                ).copyWith(color: tokens.primary),
              ),
              if (details.data['currentTool'] != null)
                Text(
                  details.data['currentTool'].toString(),
                  style: ScheduleType.secondary(context),
                ),
              ScheduleHint(
                scheduleLocalized(
                  '最近活动 ${scheduleTime(details.data['lastActivityAt'] as String?)}',
                  'Last activity ${scheduleTime(details.data['lastActivityAt'] as String?)}',
                ),
              ),
            ],
            if ((run.data['recoveryCount'] as num? ?? 0) > 0)
              ScheduleHint(
                run.data['recoveryReason'] == 'gateway_restart'
                    ? AppText.current('Gateway 重启后已恢复本次执行。')
                    : AppText.current('执行会话恢复后继续本次任务。'),
              ),
          ],
        ),
        ScheduleSection(
          title: AppText.current('执行结果'),
          trailing: details.content.isEmpty
              ? null
              : IconButton(
                  tooltip: AppText.current('复制结果'),
                  onPressed: () async {
                    await Clipboard.setData(
                      ClipboardData(text: details.content),
                    );
                    if (context.mounted) {
                      AppToast.show(
                        context,
                        AppText.current('结果已复制'),
                        tone: AppToastTone.success,
                      );
                    }
                  },
                  icon: const Icon(Icons.copy_rounded, size: 20),
                ),
          children: [
            if (details.source == 'summary')
              ScheduleHint(AppText.current('此记录仅保留结果摘要。')),
            if (details.content.isNotEmpty)
              Theme(
                // 结果属于详情正文，长文标题仍有层级，但不超过页面主标题。
                data: Theme.of(context).copyWith(
                  textTheme: Theme.of(context).textTheme.copyWith(
                    bodyMedium: ScheduleType.body(context),
                    headlineSmall: ScheduleType.title(context),
                    titleLarge: ScheduleType.item(context),
                    titleMedium: ScheduleType.item(
                      context,
                    ).copyWith(fontSize: 15),
                    titleSmall: ScheduleType.section(context),
                  ),
                ),
                child: MarkdownMessageContent(
                  text: details.content,
                  foregroundColor: tokens.textPrimary,
                  codeBackgroundColor: tokens.surfaceSoft,
                  quoteAccentColor: tokens.primary,
                  gatewayConfig: repository.config,
                  sessionId: run.sessionId ?? '',
                  namespaceId: repository.namespaceId,
                  codeFontFamily: 'JetBrainsMono',
                ),
              )
            else
              ScheduleHint(
                details.source == 'pending'
                    ? AppText.current('结果生成后会显示在这里。')
                    : AppText.current('本次执行没有保留可读结果。'),
              ),
            if (details.truncated)
              ScheduleHint(AppText.current('结果较长，此处展示保留的部分；可进入执行会话查看。')),
          ],
        ),
        ScheduleDisclosure(
          title: AppText.current('通知送达'),
          summary: details.notifications.isEmpty
              ? AppText.current('本次没有通知记录。')
              : details.notifications
                    .map(
                      (n) =>
                          '${n['name'] ?? AppText.current('通知渠道')} · ${n['status'] == 'failed'
                              ? AppText.current('发送失败')
                              : n['status'] == 'queued'
                              ? AppText.current('等待发送')
                              : scheduleStatus(n['status'] as String?)}',
                    )
                    .join('、'),
          summaryColor:
              details.notifications.any((n) => n['status'] == 'failed')
              ? tokens.danger
              : tokens.textSecondary,
          children: [
            if (details.notifications.isEmpty)
              ScheduleHint(AppText.current('本次没有通知记录。')),
            for (final notification in details.notifications)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      notification['name']?.toString() ??
                          AppText.current('通知渠道'),
                      style: ScheduleType.section(context),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      notification['status'] == 'failed'
                          ? (notification['nextAttemptAt'] == null
                                ? AppText.current('发送失败')
                                : AppText.current('发送失败，等待重试'))
                          : notification['status'] == 'queued'
                          ? AppText.current('等待发送')
                          : scheduleStatus(notification['status'] as String?),
                      style: ScheduleType.secondary(context).copyWith(
                        color: notification['status'] == 'failed'
                            ? tokens.danger
                            : tokens.textSecondary,
                      ),
                    ),
                    if (notification['nextAttemptAt'] != null)
                      ScheduleHint(
                        scheduleLocalized(
                          '下次重试 ${scheduleTime(notification['nextAttemptAt'] as String?)}',
                          'Next retry ${scheduleTime(notification['nextAttemptAt'] as String?)}',
                        ),
                      ),
                    if (notification['chunkCount'] != null)
                      ScheduleHint(
                        scheduleLocalized(
                          '已发送 ${notification['completedChunks'] ?? 0}/${notification['chunkCount']} 段',
                          '${notification['completedChunks'] ?? 0}/${notification['chunkCount']} parts sent',
                        ),
                      ),
                    if ((notification['errorCode']?.toString() ?? '')
                        .isNotEmpty)
                      SelectableText(
                        notification['errorCode'].toString(),
                        style: ScheduleType.meta(context),
                      ),
                  ],
                ),
              ),
          ],
        ),
        if (run.data['model'] != null ||
            run.data['providerDisplayName'] != null)
          ScheduleDisclosure(
            title: AppText.current('本次执行配置'),
            children: [
              SelectableText(
                '${run.data['providerDisplayName'] ?? 'Provider'} · ${run.data['model'] ?? AppText.current('默认模型')}',
                style: ScheduleType.secondary(context),
              ),
            ],
          ),
        if (details.failure.isNotEmpty ||
            (run.data['errorCode']?.toString() ?? '').isNotEmpty)
          ScheduleDisclosure(
            title: AppText.current('问题详情'),
            children: [
              SelectableText(
                [
                  details.failure['code'],
                  run.data['errorCode'],
                ].whereType<String>().join(' · '),
                style: ScheduleType.meta(context),
              ),
            ],
          ),
      ],
    );
  }
}
