import '../features/schedules/state/schedule_run_detail_controller.dart';
import '../widgets/target_controller_state.dart';
import '../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import '../widgets/schedules/schedule_auto_refresh.dart';
import '../widgets/schedules/schedule_navigation.dart';
import '../widgets/schedules/schedule_run_content.dart';
import '../widgets/schedules/schedule_ui.dart';
import '../widgets/schedules/schedule_layout.dart';

class ScheduleRunScreen extends StatefulWidget {
  const ScheduleRunScreen({
    super.key,
    required this.repository,
    required this.runId,
  });
  final ScheduleRepository repository;
  final String runId;
  @override
  State<ScheduleRunScreen> createState() => _ScheduleRunScreenState();
}

class _ScheduleRunScreenState extends State<ScheduleRunScreen>
    with TargetControllerState<ScheduleRunScreen, ScheduleRunDetailController> {
  @override
  Object identityOf(ScheduleRunScreen page) => (page.repository, page.runId);
  @override
  ScheduleRunDetailController createController() => ScheduleRunDetailController(
    repository: widget.repository,
    runId: widget.runId,
  );
  @override
  Widget buildPage(
    BuildContext context,
    ScheduleRunDetailController controller,
  ) {
    final details = controller.details;
    final entries =
        {
          ...controller.older,
          if (details != null)
            for (final e in details.entries) e['id'].toString(): e,
        }.values.toList()..sort(
          (a, b) => ((a['sequence'] as num?) ?? 0).compareTo(
            (b['sequence'] as num?) ?? 0,
          ),
        );
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(AppText.current('执行详情')),
        actions: [
          IconButton(
            tooltip: AppText.current('刷新'),
            onPressed: controller.loading ? null : () => controller.load(),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: ScheduleAutoRefresh(
        enabled: details?.refresh ?? false,
        interval: const Duration(seconds: 3),
        onRefresh: () => controller.load(),
        child: SettingsPageBody(
          children: [
            if (controller.loading && details == null)
              const LinearProgressIndicator(minHeight: 2),
            if (controller.error != null)
              ScheduleHint(
                controller.error!,
                error: true,
                onRetry: () => controller.load(),
              ),
            if (details != null) ...[
              ScheduleRunContent(
                details: details,
                repository: widget.repository,
              ),
              if (details.run.sessionId != null &&
                  details.data['historyState'] != 'session_removed')
                OutlinedButton.icon(
                  onPressed: () => openScheduledSession(
                    context,
                    widget.repository,
                    details.run.sessionId!,
                  ),
                  icon: const Icon(Icons.forum_outlined),
                  label: Text(AppText.current('查看会话')),
                ),
              if (details.data['historyState'] == 'session_removed')
                ScheduleHint(AppText.current('执行会话已清理，仍可查看保留的结果。')),
              const SizedBox(height: 16),
              ScheduleDisclosure(
                key: ValueKey('schedule-process-${widget.runId}'),
                title: AppText.current('执行过程'),
                children: [
                  if (entries.isEmpty)
                    ScheduleHint(AppText.current('暂无可查看的过程记录。')),
                  for (final entry in entries)
                    ExpansionTile(
                      key: ValueKey('event-${entry['id']}'),
                      tilePadding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 8,
                      ),
                      childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
                      title: Text(
                        entry['title']?.toString() ?? AppText.current('执行事件'),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: ScheduleType.body(context),
                      ),
                      subtitle: Text(
                        scheduleTime(entry['timestamp'] as String?),
                        style: ScheduleType.meta(context),
                      ),
                      children: [
                        Align(
                          alignment: Alignment.centerLeft,
                          child: SelectableText(
                            entry['detail']?.toString() ??
                                AppText.current('无详细内容'),
                            style: ScheduleType.secondary(context),
                          ),
                        ),
                      ],
                    ),
                  if (controller.hasMore && controller.older.length < 200)
                    TextButton(
                      onPressed: controller.loading
                          ? null
                          : () => controller.load(more: true),
                      child: Text(AppText.current('更早过程')),
                    ),
                  if (controller.older.length >= 200)
                    ScheduleHint(
                      AppText.current('已显示最近 250 条过程，可进入执行会话查看更早内容。'),
                    ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
