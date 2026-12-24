part of 'target_schedules_sheet_view.dart';

/// 格式化「更多操作」菜单中定时任务条目的状态胶囊与左对齐相对时间副行；无任务时返回 null 留白。
({String? statusLabel, bool isRunning, String? nextRunLabel})
formatTargetScheduleMenuParts(
  BuildContext context, {
  required int activeCount,
  required int runningCount,
  String? nextRunAt,
  DateTime? now,
}) {
  if (runningCount <= 0 && activeCount <= 0) {
    return (statusLabel: null, isRunning: false, nextRunLabel: null);
  }
  final isRunning = runningCount > 0;
  final statusLabel = isRunning
      ? (AppText.isCurrentEnglish
            ? 'Running · $runningCount'
            : '运行中 · $runningCount')
      : (AppText.isCurrentEnglish ? '$activeCount active' : '$activeCount 项启用');
  final nextRunLabel = _formatRelativeNextRun(
    context,
    nextRunAt,
    now: now ?? DateTime.now(),
  );
  return (
    statusLabel: statusLabel,
    isRunning: isRunning,
    nextRunLabel: nextRunLabel,
  );
}

/// 小助手 / BOT 群聊天顶部的紧凑型定时任务与巡检状态条。
class TargetScheduleStatusStrip extends StatelessWidget {
  const TargetScheduleStatusStrip({
    super.key,
    required this.activeCount,
    required this.runningCount,
    this.nextRunAt,
    this.heartbeatEnabled = false,
    this.heartbeatRunning = false,
    this.heartbeatEveryMinutes,
    required this.onOpenSchedules,
    this.onOpenHeartbeat,
    this.onRunHeartbeatNow,
  });

  final int activeCount;
  final int runningCount;
  final String? nextRunAt;
  final bool heartbeatEnabled;
  final bool heartbeatRunning;
  final int? heartbeatEveryMinutes;
  final VoidCallback onOpenSchedules;
  final VoidCallback? onOpenHeartbeat;
  final VoidCallback? onRunHeartbeatNow;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final hasSchedules = activeCount > 0 || runningCount > 0;
    final hasHeartbeat = heartbeatEnabled || heartbeatRunning;
    if (!hasSchedules && !hasHeartbeat) {
      return const SizedBox.shrink();
    }

    final isRunning = runningCount > 0 || heartbeatRunning;
    final accent = isRunning ? tokens.primary : tokens.textSecondary;
    final parts = <String>[];
    if (runningCount > 0) {
      parts.add('${context.tr('执行中')} $runningCount');
    } else if (activeCount > 0) {
      parts.add('${context.tr('定时任务')} $activeCount');
    }
    if (nextRunAt != null && nextRunAt!.trim().isNotEmpty) {
      parts.add('${context.tr('下次')} ${scheduleTime(nextRunAt)}');
    }
    if (heartbeatRunning) {
      parts.add(context.tr('正在巡检'));
    } else if (heartbeatEnabled) {
      final mins = heartbeatEveryMinutes ?? 30;
      parts.add('${context.tr('巡检')} · $mins${context.tr('分钟')}');
    }

    return Container(
      margin: const EdgeInsets.fromLTRB(12, 4, 12, 4),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: isRunning ? tokens.primarySoft : tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          if (isRunning)
            SizedBox(
              width: 14,
              height: 14,
              child: CircularProgressIndicator(strokeWidth: 2, color: accent),
            )
          else
            Icon(Icons.schedule_rounded, size: 15, color: accent),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              parts.join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: isRunning ? tokens.primary : tokens.textSecondary,
                fontWeight: isRunning ? FontWeight.w700 : FontWeight.w500,
              ),
            ),
          ),
          if (onOpenHeartbeat != null && hasHeartbeat)
            TextButton(
              onPressed: onOpenHeartbeat,
              style: TextButton.styleFrom(
                visualDensity: VisualDensity.compact,
                padding: const EdgeInsets.symmetric(horizontal: 6),
                minimumSize: const Size(0, 26),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              child: Text(
                context.tr('巡检'),
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: tokens.primary,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          if (onRunHeartbeatNow != null &&
              heartbeatEnabled &&
              !heartbeatRunning)
            IconButton(
              onPressed: onRunHeartbeatNow,
              tooltip: context.tr('立即巡检'),
              visualDensity: VisualDensity.compact,
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints(minWidth: 28, minHeight: 26),
              icon: Icon(
                Icons.play_arrow_rounded,
                size: 16,
                color: tokens.primary,
              ),
            ),
          TextButton(
            onPressed: onOpenSchedules,
            style: TextButton.styleFrom(
              visualDensity: VisualDensity.compact,
              padding: const EdgeInsets.symmetric(horizontal: 6),
              minimumSize: const Size(0, 26),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            child: Text(
              context.tr('定时'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: tokens.primary,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
