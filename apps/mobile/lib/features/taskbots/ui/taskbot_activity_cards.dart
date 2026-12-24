part of 'taskbot_chat_cards.dart';

/// 实时运行过程卡片（单一主标题栏 + 同源流水体，消除与过程视图的双重标题叠加）。
class TaskBotLiveActivityCard extends StatefulWidget {
  const TaskBotLiveActivityCard({
    super.key,
    required this.bot,
    required this.activity,
    required this.onDetails,
    this.process,
    this.startedAt,
    this.nowProvider,
  });

  final TaskBotModel bot;
  final TaskBotLiveActivity activity;
  final VoidCallback onDetails;
  final TaskBotProcess? process;
  final DateTime? startedAt;
  final DateTime Function()? nowProvider;

  @override
  State<TaskBotLiveActivityCard> createState() =>
      _TaskBotLiveActivityCardState();
}

class _TaskBotLiveActivityCardState extends State<TaskBotLiveActivityCard> {
  bool _expanded = true;
  bool _userOverridden = false;

  @override
  void didUpdateWidget(covariant TaskBotLiveActivityCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    final taskChanged =
        oldWidget.activity.taskId != widget.activity.taskId ||
        oldWidget.activity.processTurnId != widget.activity.processTurnId;
    if (taskChanged) {
      _userOverridden = false;
      _expanded = true;
    } else if (!_userOverridden && !_expanded) {
      _expanded = true;
    }
  }

  void _toggleFallbackExpanded() {
    setState(() {
      _expanded = !_expanded;
      _userOverridden = true;
    });
  }

  @override
  Widget build(BuildContext context) {
    final process = widget.process;
    final activity = widget.activity;
    final fallbackTitle = activity.steps.isEmpty
        ? activity.label
        : (activity.taskTitle?.trim().isNotEmpty == true
              ? activity.taskTitle!.trim()
              : widget.bot.name);

    if (process != null) {
      return KeyedSubtree(
        key: const ValueKey('taskbot-live-activity-card'),
        child: TaskBotProcessView(
          turn: process,
          live: true,
          bot: widget.bot,
          startedAt: widget.startedAt,
          fallbackTitle: fallbackTitle,
          onDetails: widget.onDetails,
          nowProvider: widget.nowProvider,
        ),
      );
    }

    final tokens = context.appThemeTokens;
    final reasoning = activity.reasoning?.trim() ?? '';
    final preview = activity.preview?.trim() ?? '';
    final showReasoning = reasoning.isNotEmpty && reasoning != preview;
    final showPreview = preview.isNotEmpty;
    final hasBody = activity.steps.isNotEmpty || showReasoning || showPreview;
    final fallbackItems = [
      for (final step in activity.steps)
        TaskBotProcessItem(step.id, step.kind, step.title, step.status),
    ];
    final summary = TaskBotProcessSummary.fromItems(fallbackItems);

    return KeyedSubtree(
      key: const ValueKey('taskbot-live-activity-card'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TaskBotProcessHeader(
            toggleKey: const ValueKey('taskbot-live-activity-toggle'),
            bot: widget.bot,
            live: true,
            expanded: _expanded,
            hasError: summary.hasError,
            collapsible: hasBody,
            startedAt: widget.startedAt,
            nowProvider: widget.nowProvider,
            onToggle: hasBody ? _toggleFallbackExpanded : null,
            onDetails: widget.onDetails,
            titleBuilder: (elapsed) => summary.buildHeaderTitle(
              fallbackTitle: fallbackTitle,
              elapsed: elapsed,
            ),
          ),
          if (hasBody)
            SpringAccordion(
              expanded: _expanded,
              child: TaskBotTimelineContainer(
                live: true,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final item in fallbackItems)
                      TaskBotProcessRow(item: item),
                    if (showReasoning) ...[
                      if (fallbackItems.isNotEmpty) const SizedBox(height: 4),
                      Text(
                        reasoning,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontSize: 12.5,
                          color: tokens.textMuted,
                          height: 1.45,
                        ),
                      ),
                    ],
                    if (showPreview) ...[
                      if (fallbackItems.isNotEmpty || showReasoning)
                        const SizedBox(height: 6),
                      Text(
                        preview,
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          fontSize: 13.5,
                          color: tokens.textPrimary,
                          height: 1.5,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// 阅读历史期间新消息单独分页，已满的旧页独立懒加载，避免原历史项索引漂移。
/// 保留最近两页的高度校正，因为一次轮询最多跨过一个分页边界。
Iterable<Widget> taskBotAppendedSlivers({
  required int count,
  required int pageSize,
  required IndexedWidgetBuilder itemBuilder,
}) sync* {
  if (count == 0) return;
  final newestPage = (count - 1) ~/ pageSize;
  for (var page = newestPage; page >= 0; page--) {
    final start = page * pageSize;
    final length = (count - start).clamp(0, pageSize);
    final key = ValueKey('taskbot-append-$page');
    Widget row(BuildContext context, int i) => Padding(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
      child: itemBuilder(context, start + i),
    );
    if (page < newestPage - 1) {
      yield SliverList.builder(
        key: key,
        itemCount: length,
        itemBuilder: (context, i) => row(context, length - 1 - i),
      );
    } else {
      yield SliverToBoxAdapter(
        key: key,
        child: Builder(
          builder: (context) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [for (var i = 0; i < length; i++) row(context, i)],
          ),
        ),
      );
    }
  }
}

/// 实时过程和新回复可能同帧一减一增，合计后只修正一次，避免分开修正时
/// 先撞到底部零点丢掉偏移。布局修正不会中断拖动。
class TaskBotFeedTail extends SingleChildRenderObjectWidget {
  const TaskBotFeedTail({super.key, required super.child});

  @override
  RenderProxySliver createRenderObject(BuildContext context) =>
      _RenderTaskBotFeedTail();
}

class _RenderTaskBotFeedTail extends RenderProxySliver {
  double? _lastExtent;

  @override
  void performLayout() {
    super.performLayout();
    if (geometry!.scrollOffsetCorrection != null) return;
    final extent = geometry!.scrollExtent;
    final previous = _lastExtent;
    _lastExtent = extent;
    final offset = constraints.scrollOffset;
    if (previous == null || offset <= 40 || extent == previous) return;
    final delta = (extent - previous).clamp(-offset, double.infinity);
    geometry = SliverGeometry(scrollOffsetCorrection: delta);
  }
}

/// 这里展示发送时的投递结果，不把历史排队记录当成当前队列状态。
class TaskBotMessageDeliveryBadge extends StatelessWidget {
  const TaskBotMessageDeliveryBadge({
    super.key,
    required this.steered,
    this.queueDetail,
  });

  final bool steered;
  final TaskBotDeliveryReceipt? queueDetail;

  @override
  Widget build(BuildContext context) {
    final label = context.tr(steered ? '已实时引导' : '已排队');
    final count = queueDetail?.queuedCount ?? 0;
    final explanation = steered
        ? context.tr('这条消息已补充到当时正在执行的任务中。')
        : queueDetail?.mode == 'queued_waiting_approval'
        ? context.tr('发送时正在等待审批，审批后按顺序处理。')
        : context.tr('发送时已加入队列，按顺序处理。');
    return MessageDeliveryBadges(
      keyPrefix: 'taskbot',
      chips: [
        DeliveryChipItem(
          kind: steered ? DeliveryChipKind.steered : DeliveryChipKind.queued,
          shortText: label,
          fullText: label,
          explanation: count > 0
              ? '$explanation\n${context.tr('发送时排队消息数')} · $count'
              : explanation,
        ),
      ],
    );
  }
}
