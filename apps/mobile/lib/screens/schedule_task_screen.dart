import '../routing/app_router.dart';
import '../features/schedules/state/schedule_task_detail_controller.dart';
import '../widgets/target_controller_state.dart';
import '../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../models/scheduled_task.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import '../widgets/schedules/schedule_ui.dart';
import '../widgets/schedules/schedule_layout.dart';
import '../widgets/schedules/schedule_picker_sheet.dart';
import '../widgets/schedules/schedule_auto_refresh.dart';
import 'schedule_editor_screen.dart';
import 'schedule_run_screen.dart';

class ScheduleTaskScreen extends StatefulWidget {
  const ScheduleTaskScreen({
    super.key,
    required this.repository,
    required this.taskId,
  });
  final ScheduleRepository repository;
  final String taskId;
  @override
  State<ScheduleTaskScreen> createState() => _ScheduleTaskScreenState();
}

class _ScheduleTaskScreenState extends State<ScheduleTaskScreen>
    with
        TargetControllerState<
          ScheduleTaskScreen,
          ScheduleTaskDetailController
        > {
  @override
  Object identityOf(ScheduleTaskScreen page) => (page.repository, page.taskId);
  @override
  ScheduleTaskDetailController createController() =>
      ScheduleTaskDetailController(
        repository: widget.repository,
        taskId: widget.taskId,
      );
  Future<void> _act(String action) async {
    final controller = this.controller;
    final task = controller.task;
    if (task == null) return;
    await controller.act(
      action,
      confirm: () => confirmSchedule(
        context,
        action == 'delete'
            ? AppText.current('删除任务？')
            : AppText.current('立即执行？'),
        action == 'delete'
            ? AppText.current('后续不再定时执行。正在执行的会话不会因此中断，历史结果仍可查看。')
            : scheduleLocalized(
                '将额外执行一次「${task.name}」，不会改变原定时规则。',
                'Run “${task.name}” once now without changing its schedule.',
              ),
        destructive: action == 'delete',
      ),
      deleted: () => Navigator.pop(context),
      openRun: (id) => AppRouter.pushPage<void>(
        context,
        (_) => ScheduleRunScreen(repository: controller.repository, runId: id),
      ),
    );
  }

  Future<void> _edit() async {
    final controller = this.controller;
    await AppRouter.pushPage<ScheduledTask>(
      context,
      (_) => ScheduleEditorScreen(
        repository: controller.repository,
        task: controller.task,
      ),
    );
    if (mounted && controller.active) await controller.load();
  }

  Future<void> _showActions() async {
    final controller = this.controller;
    final task = controller.task;
    if (task == null || controller.acting || controller.loading) return;
    final action = await chooseScheduleValue(
      context,
      title: AppText.current('任务操作'),
      choices: {
        'refresh': AppText.current('刷新'),
        task.status == 'active' ? 'pause' : 'resume': task.status == 'active'
            ? AppText.current('暂停任务')
            : AppText.current('恢复任务'),
        'delete': AppText.current('删除任务'),
      },
      selected: '',
      destructiveValues: const {'delete'},
    );
    if (!mounted || !controller.active || action == null) return;
    if (action == 'refresh') {
      await controller.load();
    } else {
      await _act(action);
    }
  }

  @override
  Widget buildPage(
    BuildContext context,
    ScheduleTaskDetailController controller,
  ) {
    final task = controller.task;
    final input = task?.editableInput() ?? {};
    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(AppText.current('任务详情')),
        actions: [
          IconButton(
            tooltip: AppText.current('编辑任务'),
            onPressed: task == null || controller.loading || controller.acting
                ? null
                : _edit,
            icon: const Icon(Icons.edit_outlined),
          ),
          IconButton(
            tooltip: AppText.current('任务操作'),
            onPressed: task == null || controller.loading || controller.acting
                ? null
                : _showActions,
            icon: const Icon(Icons.more_horiz_rounded),
          ),
        ],
      ),
      body: ScheduleAutoRefresh(
        enabled: controller.runs.length <= 50 && !controller.acting,
        onRefresh: () => controller.load(),
        child: SettingsPageBody(
          onRefresh: () => controller.load(),
          children: [
            if (controller.loading) const LinearProgressIndicator(minHeight: 2),
            if (controller.error != null)
              ScheduleHint(
                controller.error!,
                error: true,
                onRetry: () => controller.load(),
              ),
            if (task != null) ...[
              ScheduleSection(
                children: [
                  Text(task.name, style: ScheduleType.title(context)),
                  const SizedBox(height: 8),
                  ScheduleStatus(task.status),
                  const SizedBox(height: 16),
                  if (task.status == 'active') ...[
                    Text(
                      scheduleLocalized(
                        '下次执行 ${scheduleTime(task.nextRunAt)}',
                        'Next run ${scheduleTime(task.nextRunAt)}',
                      ),
                      style: ScheduleType.section(context),
                    ),
                    const SizedBox(height: 6),
                  ],
                  Text(
                    scheduleRule(task.trigger),
                    style: ScheduleType.secondary(context),
                  ),
                  if (task.status == 'paused')
                    ScheduleHint(AppText.current('暂停只影响后续调度，正在执行的会话会继续。')),
                  const SizedBox(height: 20),
                  FilledButton.icon(
                    onPressed: controller.acting || controller.loading
                        ? null
                        : () => _act('run-once'),
                    icon: const Icon(Icons.play_arrow_rounded, size: 20),
                    label: Text(AppText.current('立即执行')),
                  ),
                ],
              ),
              ScheduleSection(
                title: AppText.current('任务内容'),
                children: [
                  SelectableText(
                    task.prompt,
                    style: ScheduleType.body(context),
                  ),
                ],
              ),
              ScheduleSection(
                title: AppText.current('执行记录'),
                children: [
                  if (controller.runs.isEmpty && !controller.loading)
                    ScheduleHint(AppText.current('这项任务还没有执行记录。')),
                  for (final run in controller.runs)
                    ScheduleRunTile(
                      run: run,
                      nested: true,
                      onTap: () async {
                        await AppRouter.pushPage<void>(
                          context,
                          (_) => ScheduleRunScreen(
                            repository: controller.repository,
                            runId: run.id,
                          ),
                        );
                        if (mounted && controller.active) {
                          await controller.load();
                        }
                      },
                    ),
                  if (controller.offset < controller.total)
                    TextButton(
                      onPressed: controller.loading
                          ? null
                          : () => controller.load(more: true),
                      child: Text(AppText.current('加载更多记录')),
                    ),
                ],
              ),
              ScheduleDisclosure(
                title: AppText.current('执行配置'),
                children: [
                  Text(switch (task.mode) {
                    'development' => AppText.current('开发任务'),
                    'heartbeat' => AppText.current('会话巡检'),
                    'taskbot' => AppText.current('智能体任务'),
                    'botgroup' => AppText.current('协作群任务'),
                    _ => AppText.current('助手任务'),
                  }, style: ScheduleType.body(context)),
                  const SizedBox(height: 8),
                  Text(
                    '${input['providerDisplayName'] ?? AppText.current('继承目标配置')} · ${input['model'] ?? AppText.current('继承目标配置')}',
                    style: ScheduleType.secondary(context),
                  ),
                  if (input['targetBotName'] != null ||
                      input['targetBotId'] != null)
                    ScheduleHint(
                      scheduleLocalized(
                        '目标智能体 ${input['targetBotName'] ?? input['targetBotId']}',
                        'Target agent ${input['targetBotName'] ?? input['targetBotId']}',
                      ),
                    ),
                  if (input['targetGroupName'] != null ||
                      input['targetGroupId'] != null)
                    ScheduleHint(
                      scheduleLocalized(
                        '目标协作群 ${input['targetGroupName'] ?? input['targetGroupId']}',
                        'Target group ${input['targetGroupName'] ?? input['targetGroupId']}',
                      ),
                    ),
                  if (input['workspacePath'] != null)
                    ScheduleHint(
                      scheduleLocalized(
                        '工作目录 ${input['workspacePath']}',
                        'Workspace ${input['workspacePath']}',
                      ),
                    ),
                  if (input['targetSessionId'] != null)
                    ScheduleHint(
                      scheduleLocalized(
                        '目标会话 ${input['targetSessionId']}',
                        'Target session ${input['targetSessionId']}',
                      ),
                    ),
                  const SizedBox(height: 16),
                  Text(
                    AppText.current('通知'),
                    style: ScheduleType.section(context),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    (input['notificationChannelIds'] as List? ?? []).isEmpty
                        ? AppText.current('仅保留执行记录')
                        : (input['notificationChannels'] as List? ??
                                  input['notificationChannelIds'] as List)
                              .map((e) => e is Map ? e['name'] : e)
                              .join('、'),
                    style: ScheduleType.secondary(context),
                  ),
                  ScheduleHint(AppText.current('列表时间按手机本地时区显示。')),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
