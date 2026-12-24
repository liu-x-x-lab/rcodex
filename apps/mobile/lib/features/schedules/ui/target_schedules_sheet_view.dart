import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/scheduled_task.dart';
import '../../../screens/schedule_task_screen.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/schedules/schedule_ui.dart';
import '../../../routing/app_router.dart';
import '../state/target_schedules_controller.dart';
export '../state/target_schedules_controller.dart' show TargetScheduleMode;

part 'create_target_schedule_sheet.dart';
part 'target_schedule_status_strip.dart';

String? _formatRelativeNextRun(
  BuildContext context,
  String? nextRunAt, {
  required DateTime now,
}) {
  final parsed = DateTime.tryParse(nextRunAt ?? '')?.toLocal();
  if (parsed == null) return null;
  String pad(int n) => '$n'.padLeft(2, '0');
  final hhmm = '${pad(parsed.hour)}:${pad(parsed.minute)}';
  final today = DateTime(now.year, now.month, now.day);
  final targetDay = DateTime(parsed.year, parsed.month, parsed.day);
  final dayDiff = targetDay.difference(today).inDays;
  final nextPrefix = context.tr('下次');
  if (dayDiff == 0) {
    return '$nextPrefix ${AppText.isCurrentEnglish ? 'Today' : '今天'} $hhmm';
  }
  if (dayDiff == 1) {
    return '$nextPrefix ${AppText.isCurrentEnglish ? 'Tomorrow' : '明天'} $hhmm';
  }
  if (parsed.year == today.year) {
    return '$nextPrefix ${pad(parsed.month)}-${pad(parsed.day)} $hhmm';
  }
  return '$nextPrefix ${parsed.year}-${pad(parsed.month)}-${pad(parsed.day)} $hhmm';
}

/// 格式化「更多操作」菜单中定时任务条目的单行状态摘要；未配置时返回 null 留白。
String? formatTargetScheduleMenuSummary(
  BuildContext context, {
  required int activeCount,
  required int runningCount,
  String? nextRunAt,
}) {
  final parts = formatTargetScheduleMenuParts(
    context,
    activeCount: activeCount,
    runningCount: runningCount,
    nextRunAt: nextRunAt,
  );
  if (parts.statusLabel == null) return null;
  if (parts.nextRunLabel == null) return parts.statusLabel;
  return '${parts.statusLabel} · ${parts.nextRunLabel}';
}

/// 打开小助手或 BOT 群关联的定时任务管理面板。
Future<void> showTargetSchedulesSheet(
  BuildContext context, {
  required AuthConfig config,
  required String namespaceId,
  required TargetScheduleMode mode,
  required String targetId,
  required String targetName,
  TargetSchedulesApi gatewayApi = const TargetSchedulesApi(),
  VoidCallback? onUpdated,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.formManagerSheetMaxHeightRatio,
    builder: (ctx) => _TargetSchedulesSheetBody(
      (context) => TargetSchedulesController(
        config: config,
        namespaceId: namespaceId,
        mode: mode,
        targetId: targetId,
        targetName: targetName,
        api: gatewayApi,
        onUpdated: onUpdated,
        onNotice: (s) => AppToast.show(context, s),
        onError: (s) => AppToast.showError(context, s),
      ),
    ),
  );
}

class _TargetSchedulesSheetBody extends StatefulWidget {
  const _TargetSchedulesSheetBody(this.createController);
  final TargetSchedulesController Function(BuildContext) createController;

  @override
  State<_TargetSchedulesSheetBody> createState() =>
      _TargetSchedulesSheetBodyState();
}

class _TargetSchedulesSheetBodyState extends State<_TargetSchedulesSheetBody> {
  late final _c = widget.createController(context)..load();
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _body(context),
  );
  Widget _body(BuildContext context) {
    final tokens = context.appThemeTokens;
    final modeTitle = _c.mode == TargetScheduleMode.taskbot
        ? context.tr('智能体定时任务')
        : context.tr('协作群定时任务');

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${_c.targetName} · $modeTitle',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    Text(
                      '${_c.tasks.length} ${context.tr('项定时任务')}',
                      style: Theme.of(
                        context,
                      ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                    ),
                  ],
                ),
              ),
              FilledButton.tonalIcon(
                onPressed: _c.mutating ? null : _openCreateDialog,
                icon: const Icon(Icons.add_rounded, size: 16),
                label: Text(context.tr('新建')),
              ),
              const SizedBox(width: 4),
              IconButton(
                onPressed: _c.loading ? null : _c.load,
                tooltip: context.tr('刷新'),
                icon: const Icon(Icons.refresh_rounded, size: 20),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Flexible(
            fit: FlexFit.loose,
            child: _c.loading
                ? const Padding(
                    padding: EdgeInsets.all(24),
                    child: Center(child: CircularProgressIndicator()),
                  )
                : _c.errorMessage != null
                ? Padding(
                    padding: const EdgeInsets.all(16),
                    child: Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            _c.errorMessage!,
                            textAlign: TextAlign.center,
                            style: TextStyle(color: tokens.danger),
                          ),
                          const SizedBox(height: 8),
                          FilledButton(
                            onPressed: _c.load,
                            child: Text(context.tr('重试')),
                          ),
                        ],
                      ),
                    ),
                  )
                : _c.tasks.isEmpty
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 20),
                    child: Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Icon(
                            Icons.event_repeat_rounded,
                            size: 36,
                            color: tokens.textMuted,
                          ),
                          const SizedBox(height: 8),
                          Text(
                            context.tr('还没有关联的定时任务'),
                            style: Theme.of(context).textTheme.bodyMedium
                                ?.copyWith(color: tokens.textSecondary),
                          ),
                          const SizedBox(height: 10),
                          FilledButton.icon(
                            onPressed: _openCreateDialog,
                            icon: const Icon(Icons.add_rounded, size: 18),
                            label: Text(context.tr('创建定时任务')),
                          ),
                        ],
                      ),
                    ),
                  )
                : ListView.separated(
                    shrinkWrap: true,
                    itemCount: _c.tasks.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (ctx, index) {
                      final task = _c.tasks[index];
                      final paused = task.status == 'paused';
                      final running = task.isRunning;
                      return InkWell(
                        borderRadius: BorderRadius.circular(12),
                        onTap: () => _openTaskDetail(task),
                        child: Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: tokens.surfaceSoft,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(
                              color: running
                                  ? tokens.primary.withValues(alpha: 0.45)
                                  : tokens.border,
                            ),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          task.name,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: Theme.of(ctx)
                                              .textTheme
                                              .titleSmall
                                              ?.copyWith(
                                                fontWeight: FontWeight.w700,
                                              ),
                                        ),
                                        const SizedBox(height: 4),
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 7,
                                            vertical: 2,
                                          ),
                                          decoration: BoxDecoration(
                                            color: running
                                                ? tokens.primary.withValues(
                                                    alpha: 0.14,
                                                  )
                                                : paused
                                                ? tokens.textMuted.withValues(
                                                    alpha: 0.14,
                                                  )
                                                : tokens.success.withValues(
                                                    alpha: 0.14,
                                                  ),
                                            borderRadius: BorderRadius.circular(
                                              999,
                                            ),
                                          ),
                                          child: Text(
                                            running
                                                ? ctx.tr('执行中')
                                                : paused
                                                ? ctx.tr('已暂停')
                                                : ctx.tr('已启用'),
                                            style: Theme.of(ctx)
                                                .textTheme
                                                .labelSmall
                                                ?.copyWith(
                                                  color: running
                                                      ? tokens.primary
                                                      : paused
                                                      ? tokens.textMuted
                                                      : tokens.success,
                                                  fontWeight: FontWeight.w600,
                                                ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 4),
                                  IconButton.filledTonal(
                                    onPressed: _c.mutating || running
                                        ? null
                                        : () => _c.runNow(task),
                                    tooltip: ctx.tr('立即执行'),
                                    constraints: const BoxConstraints(
                                      minWidth: 44,
                                      minHeight: 44,
                                    ),
                                    icon: const Icon(
                                      Icons.play_arrow_rounded,
                                      size: 18,
                                    ),
                                  ),
                                  IconButton.outlined(
                                    onPressed: _c.mutating
                                        ? null
                                        : () => _c.toggleStatus(task),
                                    tooltip: paused
                                        ? ctx.tr('恢复')
                                        : ctx.tr('暂停'),
                                    constraints: const BoxConstraints(
                                      minWidth: 44,
                                      minHeight: 44,
                                    ),
                                    icon: Icon(
                                      paused
                                          ? Icons.play_circle_outline_rounded
                                          : Icons.pause_circle_outline_rounded,
                                      size: 18,
                                    ),
                                  ),
                                  IconButton(
                                    onPressed: _c.mutating
                                        ? null
                                        : () => _deleteTask(task),
                                    tooltip: ctx.tr('删除'),
                                    constraints: const BoxConstraints(
                                      minWidth: 44,
                                      minHeight: 44,
                                    ),
                                    icon: Icon(
                                      Icons.delete_outline_rounded,
                                      size: 18,
                                      color: tokens.danger,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 6),
                              Text(
                                [
                                  scheduleRule(task.trigger),
                                  if (task.nextRunAt != null)
                                    '${ctx.tr('下次')} ${scheduleTime(task.nextRunAt)}',
                                ].join(' · '),
                                style: Theme.of(ctx).textTheme.labelSmall
                                    ?.copyWith(color: tokens.textMuted),
                              ),
                              if (task.prompt.trim().isNotEmpty) ...[
                                const SizedBox(height: 6),
                                Text(
                                  task.prompt.trim(),
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(ctx).textTheme.bodySmall
                                      ?.copyWith(color: tokens.textSecondary),
                                ),
                              ],
                            ],
                          ),
                        ),
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}
