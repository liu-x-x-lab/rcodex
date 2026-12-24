part of 'taskbot_live_panel.dart';

/// 弹出底部实时过程详情 Sheet（内容自适应 + 0.78 屏高封顶内滚，任务取消采用 3 秒二次确认）。
Future<void> showTaskBotLiveSheet(
  BuildContext context, {
  required ValueListenable<TaskBotLiveSheetSnapshot> snapshotListenable,
  required Future<void> Function(String taskId) onCancelTask,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.liveDetailSheetMaxHeightRatio,
    sheetAnimationStyle: AppModalStyle.sheetAnimationStyle(
      context,
      enterDuration: const Duration(milliseconds: 260),
    ),
    builder: (_) => _TaskBotLiveSheetBody(
      snapshotListenable: snapshotListenable,
      onCancelTask: onCancelTask,
    ),
  );
}

class _TaskBotLiveSheetBody extends StatefulWidget {
  const _TaskBotLiveSheetBody({
    required this.snapshotListenable,
    required this.onCancelTask,
  });

  final ValueListenable<TaskBotLiveSheetSnapshot> snapshotListenable;
  final Future<void> Function(String taskId) onCancelTask;

  @override
  State<_TaskBotLiveSheetBody> createState() => _TaskBotLiveSheetBodyState();
}

class _TaskBotLiveSheetBodyState extends State<_TaskBotLiveSheetBody> {
  String? _confirmTaskId;
  bool _cancelling = false;
  Timer? _confirmTimer;
  Timer? _elapsedTimer;
  bool _closedOnEmpty = false;

  @override
  void initState() {
    super.initState();
    widget.snapshotListenable.addListener(_onSnapshotChanged);
    _elapsedTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    widget.snapshotListenable.removeListener(_onSnapshotChanged);
    _confirmTimer?.cancel();
    _elapsedTimer?.cancel();
    super.dispose();
  }

  void _onSnapshotChanged() {
    if (!mounted) return;
    if (widget.snapshotListenable.value.activity == null && !_closedOnEmpty) {
      _closedOnEmpty = true;
      AppScope.read(context).binding.addPostFrameCallback((_) {
        if (mounted && Navigator.of(context).canPop()) {
          Navigator.of(context).pop();
        }
      });
    }
  }

  Future<void> _handleCancel(String taskId) async {
    if (_cancelling) return;
    if (_confirmTaskId != taskId) {
      AppHaptics.tick();
      _confirmTimer?.cancel();
      setState(() => _confirmTaskId = taskId);
      _confirmTimer = Timer(const Duration(seconds: 3), () {
        if (mounted) setState(() => _confirmTaskId = null);
      });
      return;
    }
    _confirmTimer?.cancel();
    AppHaptics.action();
    setState(() {
      _confirmTaskId = null;
      _cancelling = true;
    });
    try {
      await widget.onCancelTask(taskId);
    } finally {
      if (mounted) setState(() => _cancelling = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ValueListenableBuilder<TaskBotLiveSheetSnapshot>(
      valueListenable: widget.snapshotListenable,
      builder: (context, snapshot, _) {
        final activity = snapshot.activity;
        return AnimatedSize(
          duration: AppMotion.resolve(
            context,
            const Duration(milliseconds: 180),
          ),
          curve: Curves.easeOutCubic,
          alignment: Alignment.topCenter,
          child: KeyedSubtree(
            key: const ValueKey('taskbot-live-sheet'),
            child: Builder(
              builder: (context) {
                if (activity == null) {
                  return Padding(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
                    child: Center(
                      child: Text(
                        context.tr('当前处理已结束'),
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                    ),
                  );
                }
                final elapsed = _formatElapsedClock(
                  snapshot.startedAt,
                  DateTime.now(),
                );
                final confirmCancel =
                    _confirmTaskId != null && _confirmTaskId == activity.taskId;
                final canCancelTask =
                    activity.kind == 'task' &&
                    activity.taskId != null &&
                    activity.taskId!.isNotEmpty;

                return Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 8, 8),
                      child: Row(
                        children: [
                          TaskBotAvatar(avatar: snapshot.bot.avatar, size: 28),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  activity.taskTitle?.trim().isNotEmpty == true
                                      ? activity.taskTitle!.trim()
                                      : snapshot.bot.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.titleSmall
                                      ?.copyWith(fontWeight: FontWeight.w700),
                                ),
                                Text(
                                  elapsed.isNotEmpty
                                      ? '${activity.label} · $elapsed'
                                      : activity.label,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.labelSmall
                                      ?.copyWith(
                                        color: tokens.primary,
                                        fontFeatures: const [
                                          FontFeature.tabularFigures(),
                                        ],
                                      ),
                                ),
                              ],
                            ),
                          ),
                          if (canCancelTask)
                            Padding(
                              padding: const EdgeInsets.only(right: 4),
                              child: Material(
                                color: confirmCancel
                                    ? tokens.dangerSoft
                                    : tokens.surfaceSoft,
                                shape: const StadiumBorder(),
                                child: InkWell(
                                  key: const ValueKey(
                                    'taskbot-live-cancel-task-btn',
                                  ),
                                  customBorder: const StadiumBorder(),
                                  onTap: _cancelling
                                      ? null
                                      : () => unawaited(
                                          _handleCancel(activity.taskId!),
                                        ),
                                  child: SizedBox(
                                    height: 32,
                                    child: Padding(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 12,
                                      ),
                                      child: Center(
                                        child: _cancelling
                                            ? SizedBox.square(
                                                dimension: 14,
                                                child:
                                                    CircularProgressIndicator(
                                                      strokeWidth: 2,
                                                      color: tokens.danger,
                                                    ),
                                              )
                                            : Text(
                                                confirmCancel
                                                    ? context.tr('确认取消')
                                                    : context.tr('取消任务'),
                                                style: Theme.of(context)
                                                    .textTheme
                                                    .labelSmall
                                                    ?.copyWith(
                                                      fontSize: 12,
                                                      fontWeight: confirmCancel
                                                          ? FontWeight.w600
                                                          : FontWeight.w500,
                                                      color: confirmCancel
                                                          ? tokens.danger
                                                          : tokens
                                                                .textSecondary,
                                                    ),
                                              ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          IconButton(
                            onPressed: () => Navigator.of(context).pop(),
                            icon: const Icon(Icons.close_rounded, size: 20),
                          ),
                        ],
                      ),
                    ),
                    const Divider(height: 1),
                    Flexible(
                      fit: FlexFit.loose,
                      child: SingleChildScrollView(
                        padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (activity.plan != null &&
                                !activity.plan!.isEmpty) ...[
                              PlanSheetSection(plan: activity.plan!),
                              const SizedBox(height: 12),
                            ],
                            if (snapshot.process != null)
                              TaskBotProcessView(
                                turn: snapshot.process!,
                                live: true,
                                showHeader: false,
                                inSheet: true,
                                fallbackTitle: activity.label,
                              )
                            else ...[
                              if (activity.steps.isEmpty)
                                Container(
                                  padding: const EdgeInsets.all(12),
                                  decoration: BoxDecoration(
                                    color: tokens.surfaceSoft,
                                    borderRadius: BorderRadius.circular(12),
                                  ),
                                  child: Text(
                                    activity.label,
                                    style: Theme.of(context).textTheme.bodySmall
                                        ?.copyWith(
                                          color: tokens.textSecondary,
                                          height: 1.5,
                                        ),
                                  ),
                                )
                              else
                                TaskBotTimelineContainer(
                                  live: true,
                                  inSheet: true,
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      for (final step in activity.steps)
                                        TaskBotProcessRow(
                                          item: TaskBotProcessItem(
                                            step.id,
                                            step.kind,
                                            step.title,
                                            step.status,
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                              if (activity.reasoning?.trim().isNotEmpty ==
                                  true) ...[
                                const SizedBox(height: 14),
                                _TaskBotSheetSectionBox(
                                  label: context.tr('思考摘要'),
                                  text: activity.reasoning!.trim(),
                                  accent: false,
                                ),
                              ],
                              if (activity.preview?.trim().isNotEmpty ==
                                  true) ...[
                                const SizedBox(height: 12),
                                _TaskBotSheetSectionBox(
                                  label: context.tr('最新输出预览'),
                                  text: activity.preview!.trim(),
                                  accent: true,
                                ),
                              ],
                            ],
                          ],
                        ),
                      ),
                    ),
                  ],
                );
              },
            ),
          ),
        );
      },
    );
  }
}
