import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import '../../../models/taskbot.dart';
import '../../../models/taskbot_process.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../di/app_scope.dart';
import '../../../widgets/motion/neon_shimmer_text.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';

part 'taskbot_process_header.dart';
part 'taskbot_process_row.dart';

/// 同源左引导线时间轴容器（对齐 20dp 头像圆心 X=12dp）。
class TaskBotTimelineContainer extends StatelessWidget {
  const TaskBotTimelineContainer({
    super.key,
    required this.live,
    this.inSheet = false,
    required this.child,
  });

  final bool live;
  final bool inSheet;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      margin: EdgeInsets.only(
        left: inSheet ? 5 : 11.5,
        top: 2,
        bottom: inSheet ? 4 : 8,
      ),
      padding: EdgeInsets.only(left: inSheet ? 12 : 13, top: 2, bottom: 2),
      decoration: BoxDecoration(
        border: Border(
          left: BorderSide(
            color: live
                ? tokens.primary.withValues(alpha: 0.28)
                : tokens.border,
            width: live ? 1.5 : 1.0,
          ),
        ),
      ),
      child: child,
    );
  }
}

/// 智能体执行过程视图（归档折叠态、消息流实时态与 Live Sheet 共用同源组件）。
class TaskBotProcessView extends StatefulWidget {
  const TaskBotProcessView({
    super.key,
    required this.turn,
    this.live = false,
    this.answer,
    this.bot,
    this.showHeader = true,
    this.inSheet = false,
    this.startedAt,
    this.fallbackTitle,
    this.onDetails,
    this.nowProvider,
  });

  final TaskBotProcess turn;
  final bool live;
  final String? answer;
  final TaskBotModel? bot;
  final bool showHeader;
  final bool inSheet;
  final DateTime? startedAt;
  final String? fallbackTitle;
  final VoidCallback? onDetails;
  final DateTime Function()? nowProvider;

  @override
  State<TaskBotProcessView> createState() => _TaskBotProcessViewState();
}

class _TaskBotProcessViewState extends State<TaskBotProcessView> {
  late bool _expanded = !widget.showHeader || widget.live;
  bool _userOverriddenInLive = false;
  bool _retrying = false;

  @override
  void initState() {
    super.initState();
    if (!widget.live) widget.turn.ensureArchive();
  }

  @override
  void didUpdateWidget(TaskBotProcessView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.showHeader) {
      _expanded = true;
    } else if (oldWidget.live != widget.live ||
        oldWidget.turn.turnId != widget.turn.turnId) {
      // 实时态转归档态（或切换轮次）时复位为各自默认态；同一轮次实时刷新保持用户手动收起态。
      _userOverriddenInLive = false;
      _expanded = widget.live;
    } else if (widget.live && !_userOverriddenInLive && !_expanded) {
      _expanded = true;
    }
    if (!widget.live && (oldWidget.live || oldWidget.turn != widget.turn)) {
      widget.turn.ensureArchive();
    }
  }

  void _toggleExpanded() {
    setState(() {
      _expanded = !_expanded;
      if (widget.live) {
        _userOverriddenInLive = true;
      }
    });
  }

  Future<void> _handleRetry() async {
    if (_retrying) return;
    setState(() => _retrying = true);
    try {
      await widget.turn.refresh();
    } finally {
      if (mounted) {
        setState(() => _retrying = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.turn,
    builder: (context, _) {
      final rows = widget.turn.rows(widget.answer);

      // 归档首载拉取中：展示与折叠头等高 44dp 骨架条，避免闪现“0 步”。
      if (!widget.live &&
          widget.showHeader &&
          rows.isEmpty &&
          !widget.turn.failed &&
          widget.turn.isLoading) {
        return _TaskBotProcessSkeleton(
          key: ValueKey('taskbot-process-skeleton-${widget.turn.turnId}'),
        );
      }

      // 无步骤且加载失败：不静默消失，直接渲染内联恢复条。
      if (rows.isEmpty && widget.turn.failed) {
        return _TaskBotProcessErrorBanner(
          message: context.tr('执行过程加载失败'),
          retrying: _retrying,
          onRetry: _handleRetry,
          onDetails: widget.live ? widget.onDetails : null,
        );
      }

      if (rows.isEmpty) {
        if (!widget.showHeader &&
            widget.fallbackTitle != null &&
            widget.fallbackTitle!.trim().isNotEmpty) {
          final tokens = context.appThemeTokens;
          return Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(
              widget.fallbackTitle!.trim(),
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.textSecondary,
                height: 1.5,
              ),
            ),
          );
        }
        if (widget.live && widget.showHeader && widget.onDetails != null) {
          return TaskBotProcessHeader(
            toggleKey: ValueKey('taskbot-process-toggle-${widget.turn.turnId}'),
            bot: widget.bot,
            live: true,
            expanded: false,
            hasError: false,
            collapsible: false,
            startedAt: widget.startedAt,
            nowProvider: widget.nowProvider,
            onDetails: widget.onDetails,
            titleBuilder: (elapsed) =>
                TaskBotProcessSummary(
                  kinds: const [],
                  stepCount: 0,
                  hasError: false,
                ).buildHeaderTitle(
                  fallbackTitle: widget.fallbackTitle,
                  elapsed: elapsed,
                ),
          );
        }
        return const SizedBox.shrink();
      }

      final summary = TaskBotProcessSummary.fromItems(rows);
      final latestLiveTextIndex = widget.live
          ? rows.lastIndexWhere((r) => r.kind == 'text')
          : -1;

      final timeline = TaskBotTimelineContainer(
        live: widget.live,
        inSheet: widget.inSheet,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var start = 0; start < rows.length; start += 24)
              _ProcessBlock(
                key: ValueKey((widget.turn, start)),
                items: rows.sublist(start, (start + 24).clamp(0, rows.length)),
                activeTextOffset:
                    latestLiveTextIndex >= start &&
                        latestLiveTextIndex < start + 24
                    ? latestLiveTextIndex - start
                    : null,
              ),
            if (widget.turn.failed)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: _TaskBotProcessErrorBanner(
                  message: context.tr('部分步骤加载失败'),
                  retrying: _retrying,
                  onRetry: _handleRetry,
                ),
              ),
          ],
        ),
      );

      if (!widget.showHeader) {
        return timeline;
      }

      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TaskBotProcessHeader(
            toggleKey: ValueKey('taskbot-process-toggle-${widget.turn.turnId}'),
            bot: widget.bot,
            live: widget.live,
            expanded: _expanded,
            hasError: summary.hasError || widget.turn.failed,
            startedAt: widget.startedAt,
            nowProvider: widget.nowProvider,
            onToggle: _toggleExpanded,
            onDetails: widget.onDetails,
            titleBuilder: (elapsed) => summary.buildHeaderTitle(
              fallbackTitle: widget.fallbackTitle,
              elapsed: elapsed,
            ),
          ),
          SpringAccordion(expanded: _expanded, child: timeline),
          if (!_expanded && widget.turn.failed)
            _TaskBotProcessErrorBanner(
              message: context.tr('部分步骤加载失败'),
              retrying: _retrying,
              onRetry: _handleRetry,
            ),
        ],
      );
    },
  );
}

class _TaskBotProcessSkeleton extends StatelessWidget {
  const _TaskBotProcessSkeleton({super.key});

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final fill = tokens.motion.skeletonBase;
    return SizedBox(
      height: 44,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 10),
        child: Row(
          children: [
            Container(
              width: 20,
              height: 20,
              decoration: BoxDecoration(
                color: fill,
                borderRadius: BorderRadius.circular(6.5),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Align(
                alignment: Alignment.centerLeft,
                child: FractionallySizedBox(
                  widthFactor: 0.62,
                  child: Container(
                    height: 12,
                    decoration: BoxDecoration(
                      color: fill,
                      borderRadius: BorderRadius.circular(6),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _TaskBotProcessErrorBanner extends StatelessWidget {
  const _TaskBotProcessErrorBanner({
    required this.message,
    required this.retrying,
    required this.onRetry,
    this.onDetails,
  });

  final String message;
  final bool retrying;
  final Future<void> Function() onRetry;
  final VoidCallback? onDetails;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(
            child: Container(
              constraints: const BoxConstraints(minHeight: 44),
              padding: const EdgeInsets.fromLTRB(10, 4, 4, 4),
              decoration: BoxDecoration(
                color: tokens.dangerSoft,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Row(
                children: [
                  Icon(
                    Icons.error_outline_rounded,
                    size: 16,
                    color: tokens.danger,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      message,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        fontSize: 12.5,
                        color: tokens.danger,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  TextButton(
                    style: TextButton.styleFrom(
                      minimumSize: const Size(48, 36),
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      foregroundColor: tokens.danger,
                      tapTargetSize: MaterialTapTargetSize.padded,
                    ),
                    onPressed: retrying ? null : () => unawaited(onRetry()),
                    child: retrying
                        ? SizedBox.square(
                            dimension: 14,
                            child: CircularProgressIndicator(
                              strokeWidth: 1.8,
                              color: tokens.danger,
                            ),
                          )
                        : Text(
                            context.tr('重试'),
                            style: const TextStyle(fontWeight: FontWeight.w700),
                          ),
                  ),
                ],
              ),
            ),
          ),
          if (onDetails != null)
            IconButton(
              key: const ValueKey('taskbot-live-details'),
              tooltip: context.tr('查看详情'),
              constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
              padding: EdgeInsets.zero,
              visualDensity: VisualDensity.compact,
              icon: Icon(
                Icons.more_horiz_rounded,
                size: 18,
                color: tokens.textMuted,
              ),
              onPressed: onDetails,
            ),
        ],
      ),
    );
  }
}
