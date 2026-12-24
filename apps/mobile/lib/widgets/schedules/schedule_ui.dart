export '../../features/schedules/state/schedule_access.dart' show scheduleError;
import '../../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../app_dialog.dart';
import 'schedule_layout.dart';
export 'schedule_list_tiles.dart';
import '../session_floating_panel_chrome.dart';

String scheduleLocalized(String zh, String en) =>
    AppText.isCurrentEnglish ? en : zh;

String scheduleTime(String? value) {
  final time = DateTime.tryParse(value ?? '')?.toLocal();
  if (time == null) return AppText.current('暂无');
  String pad(int n) => '$n'.padLeft(2, '0');
  return '${time.year}-${pad(time.month)}-${pad(time.day)} ${pad(time.hour)}:${pad(time.minute)}';
}

String scheduleStatus(String? value) =>
    {
      'active': AppText.current('已启用'),
      'paused': AppText.current('已暂停'),
      'expired': AppText.current('已到期'),
      'disabled': AppText.current('已停用'),
      'queued': AppText.current('排队中'),
      'waiting_session': AppText.current('等待会话'),
      'running': AppText.current('执行中'),
      'succeeded': AppText.current('已完成'),
      'failed': AppText.current('执行失败'),
      'cancelled': AppText.current('已取消'),
      'skipped_busy': AppText.current('忙碌跳过'),
      'needs_attention': AppText.current('需要处理'),
      'starting_session': AppText.current('正在创建会话'),
      'session_missing': AppText.current('正在恢复会话'),
      'waiting_approval': AppText.current('等待审批'),
      'tool_running': AppText.current('正在使用工具'),
      'model_running': AppText.current('正在生成结果'),
      'notification_retry': AppText.current('通知等待重试'),
      'notifying': AppText.current('正在发送通知'),
      'sending': AppText.current('发送中'),
      'delivered': AppText.current('已送达'),
      'abandoned': AppText.current('已停止重试'),
    }[value] ??
    AppText.current('未知状态');

String scheduleRule(Map<String, dynamic> trigger) {
  if (trigger['type'] == 'once') {
    return '${AppText.current('单次')} · ${scheduleTime(trigger['runAt'] as String?)}';
  }
  if (trigger['type'] == 'interval') {
    final seconds = (trigger['intervalSeconds'] as num? ?? 0).toInt();
    return seconds % 3600 == 0
        ? scheduleLocalized(
            '每 ${seconds ~/ 3600} 小时',
            'Every ${seconds ~/ 3600} hours',
          )
        : seconds % 60 == 0
        ? scheduleLocalized(
            '每 ${seconds ~/ 60} 分钟',
            'Every ${seconds ~/ 60} minutes',
          )
        : scheduleLocalized(
            '每 ${seconds ~/ 60} 分 ${seconds % 60} 秒',
            'Every ${seconds ~/ 60}m ${seconds % 60}s',
          );
  }
  if (trigger['type'] != 'cron') return AppText.current('未设置规则');
  final expression = trigger['expression']?.toString() ?? '';
  final parts = expression.split(RegExp(r'\s+'));
  if (parts.length == 5 &&
      int.tryParse(parts[0]) != null &&
      int.tryParse(parts[1]) != null &&
      parts[2] == '*' &&
      parts[3] == '*') {
    final time = '${parts[1].padLeft(2, '0')}:${parts[0].padLeft(2, '0')}';
    final days = parts[4];
    final rule = days == '*'
        ? AppText.current('每日')
        : days == '1,2,3,4,5' || days == '1-5'
        ? AppText.current('每周一至周五')
        : RegExp(r'^[0-6](,[0-6])*$').hasMatch(days)
        ? '${AppText.isCurrentEnglish ? '' : '每'}${days.split(',').map((d) => AppText.current(['周日', '周一', '周二', '周三', '周四', '周五', '周六'][int.parse(d)])).join(AppText.isCurrentEnglish ? ', ' : '、')}'
        : null;
    if (rule != null) return '$rule $time · ${trigger['timezone']}';
  }
  return 'Cron $expression · ${trigger['timezone']}';
}

class ScheduleHint extends StatelessWidget {
  const ScheduleHint(this.text, {super.key, this.error = false, this.onRetry});
  final String text;
  final bool error;
  final VoidCallback? onRetry;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 12),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          text,
          style: ScheduleType.secondary(context).copyWith(
            color: error
                ? Theme.of(context).colorScheme.error
                : Theme.of(context).colorScheme.onSurfaceVariant,
            height: 1.5,
          ),
        ),
        if (onRetry != null)
          TextButton(onPressed: onRetry, child: Text(AppText.current('重试'))),
      ],
    ),
  );
}

class ScheduleStatus extends StatelessWidget {
  const ScheduleStatus(this.status, {super.key});
  final String status;
  @override
  Widget build(BuildContext context) {
    final active = ['running', 'queued', 'waiting_session'].contains(status);
    final failed = ['failed', 'needs_attention'].contains(status);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (active) ...[
          const SessionPixelStatusIcon(
            status: SessionPixelStatus.running,
            size: 18,
          ),
          const SizedBox(width: 7),
        ],
        Flexible(
          child: Text(
            scheduleStatus(status),
            style: ScheduleType.meta(context).copyWith(
              color: failed
                  ? Theme.of(context).colorScheme.error
                  : active
                  ? Theme.of(context).colorScheme.primary
                  : Theme.of(context).colorScheme.onSurfaceVariant,
            ),
          ),
        ),
      ],
    );
  }
}

Future<bool> confirmSchedule(
  BuildContext context,
  String title,
  String message, {
  bool destructive = false,
}) async =>
    await showDialog<bool>(
      context: context,
      builder: (context) => AppDialog(
        preserveContentInsets: true,
        title: Text(title),
        destructive: destructive,
        content: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(AppText.current('取消')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(AppText.current('确认')),
          ),
        ],
      ),
    ) ??
    false;
