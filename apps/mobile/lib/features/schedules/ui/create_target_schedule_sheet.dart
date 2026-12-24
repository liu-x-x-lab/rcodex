part of 'target_schedules_sheet_view.dart';

class _CreateTargetScheduleSheet extends StatefulWidget {
  const _CreateTargetScheduleSheet(this.controller);
  final TargetSchedulesController controller;
  @override
  State<_CreateTargetScheduleSheet> createState() =>
      _CreateTargetScheduleSheetState();
}

class _CreateTargetScheduleSheetState
    extends State<_CreateTargetScheduleSheet> {
  final TextEditingController _nameController = TextEditingController();
  final TextEditingController _promptController = TextEditingController();
  final TextEditingController _cronController = TextEditingController(
    text: '0 9 * * *',
  );
  final TextEditingController _intervalMinutesController =
      TextEditingController(text: '60');
  String _triggerType = 'cron';
  String _deliveryMode = 'source_session';
  bool _saving = false;

  @override
  void dispose() {
    _nameController.dispose();
    _promptController.dispose();
    _cronController.dispose();
    _intervalMinutesController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_saving) return;

    setState(() => _saving = true);
    try {
      final created = await widget.controller.create(
        name: _nameController.text,
        prompt: _promptController.text,
        triggerType: _triggerType,
        minutes: _intervalMinutesController.text,
        cron: _cronController.text,
        deliveryMode: _deliveryMode,
      );
      if (created && mounted) Navigator.of(context).pop(true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '${context.tr('为')}「${widget.controller.targetName}」${context.tr('新建定时任务')}',
              style: Theme.of(
                context,
              ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _nameController,
              decoration: InputDecoration(
                labelText: context.tr('任务名称'),
                hintText: context.tr('例如：每日巡检汇报'),
                border: const OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _promptController,
              minLines: 3,
              maxLines: 5,
              decoration: InputDecoration(
                labelText: context.tr('执行指令'),
                hintText: context.tr('到达触发时间时自动发送的内容'),
                border: const OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 12),
            SegmentedButton<String>(
              showSelectedIcon: false,
              segments: [
                ButtonSegment(
                  value: 'cron',
                  label: Text(context.tr('定时 Cron')),
                ),
                ButtonSegment(
                  value: 'interval',
                  label: Text(context.tr('固定间隔')),
                ),
              ],
              selected: {_triggerType},
              onSelectionChanged: (next) =>
                  setState(() => _triggerType = next.first),
            ),
            const SizedBox(height: 10),
            if (_triggerType == 'cron')
              TextField(
                controller: _cronController,
                decoration: InputDecoration(
                  labelText: context.tr('Cron 表达式'),
                  hintText: '0 9 * * *',
                  helperText: context.tr('例如：0 9 * * * 表示每天 09:00'),
                  border: const OutlineInputBorder(),
                ),
              )
            else
              TextField(
                controller: _intervalMinutesController,
                keyboardType: TextInputType.number,
                decoration: InputDecoration(
                  labelText: context.tr('间隔时间（分钟）'),
                  hintText: '60',
                  border: const OutlineInputBorder(),
                ),
              ),
            if (widget.controller.mode == TargetScheduleMode.taskbot) ...[
              const SizedBox(height: 12),
              Text(
                context.tr('结果投递方式'),
                style: Theme.of(
                  context,
                ).textTheme.labelMedium?.copyWith(color: tokens.textSecondary),
              ),
              const SizedBox(height: 6),
              SegmentedButton<String>(
                showSelectedIcon: false,
                segments: [
                  ButtonSegment(
                    value: 'source_session',
                    label: Text(context.tr('写入主对话')),
                  ),
                  ButtonSegment(
                    value: 'isolated',
                    label: Text(context.tr('静默隔离')),
                  ),
                ],
                selected: {_deliveryMode},
                onSelectionChanged: (next) =>
                    setState(() => _deliveryMode = next.first),
              ),
            ],
            const SizedBox(height: 14),
            FilledButton.icon(
              onPressed: _saving ? null : _submit,
              icon: _saving
                  ? const SizedBox.square(
                      dimension: 14,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.check_rounded, size: 18),
              label: Text(context.tr('创建定时任务')),
            ),
          ],
        ),
      ),
    );
  }
}

extension _ScheduleDialogs on _TargetSchedulesSheetBodyState {
  Future<void> _deleteTask(ScheduledTask task) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(ctx.tr('删除定时任务')),
        content: Text('${ctx.tr('确认删除')}「${task.name}」？'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: Text(ctx.tr('取消')),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: Text(ctx.tr('删除')),
          ),
        ],
      ),
    );

    if (confirmed == true && mounted) await _c.deleteTask(task);
  }

  Future<void> _openCreateDialog() async {
    await showAppModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      maxWidth: AppModalStyle.processSheetMaxWidth,
      maxHeightRatio: AppModalStyle.formManagerSheetMaxHeightRatio,
      builder: (ctx) => _CreateTargetScheduleSheet(_c),
    );
  }

  Future<void> _openTaskDetail(ScheduledTask task) async {
    await AppRouter.openScheduleTask(
      context,
      (_) => ScheduleTaskScreen(repository: _c.repo, taskId: task.id),
    );
    if (mounted) {
      _c.onUpdated?.call();
      await _c.load();
    }
  }
}
