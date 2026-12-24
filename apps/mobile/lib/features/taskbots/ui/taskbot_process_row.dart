part of 'taskbot_process_timeline.dart';

/// 与聊天共用一个滚动面。远离视口的段落以实测等高占位，避免嵌套滚动和估算高度跳动。
class _ProcessBlock extends StatefulWidget {
  const _ProcessBlock({super.key, required this.items, this.activeTextOffset});

  final List<TaskBotProcessItem> items;
  final int? activeTextOffset;

  @override
  State<_ProcessBlock> createState() => _ProcessBlockState();
}

class _ProcessBlockState extends State<_ProcessBlock> {
  ScrollPosition? _position;
  double? _placeholder;
  double? _width;
  bool _scheduled = false;
  late WidgetsBinding _binding;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _binding = AppScope.of(context).binding;
    _position?.removeListener(_schedule);
    _position = Scrollable.maybeOf(context)?.position;
    _position?.addListener(_schedule);
    _placeholder = null;
    MediaQuery.textScalerOf(context);
  }

  @override
  void didUpdateWidget(_ProcessBlock oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!listEquals(oldWidget.items, widget.items)) _placeholder = null;
  }

  @override
  void dispose() {
    _position?.removeListener(_schedule);
    super.dispose();
  }

  void _schedule() {
    if (_scheduled) return;
    _scheduled = true;
    _binding.addPostFrameCallback((_) {
      _scheduled = false;
      if (!mounted) return;
      final box = context.findRenderObject();
      final viewport = Scrollable.maybeOf(context)?.context.findRenderObject();
      if (box is! RenderBox ||
          !box.hasSize ||
          viewport is! RenderBox ||
          !viewport.hasSize) {
        return;
      }
      final top = box.localToGlobal(Offset.zero, ancestor: viewport).dy;
      final h = viewport.size.height;
      final far = top + box.size.height < -h || top > 2 * h;
      if (far != (_placeholder != null)) {
        setState(() => _placeholder = far ? box.size.height : null);
      }
    });
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      _schedule();
      if (_width != constraints.maxWidth) {
        _placeholder = null;
        _width = constraints.maxWidth;
      }
      if (_placeholder != null) return SizedBox(height: _placeholder);
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < widget.items.length; i += 1)
            TaskBotProcessRow(
              item: widget.items[i],
              highlightActiveText: widget.activeTextOffset == i,
            ),
        ],
      );
    },
  );
}

/// 智能体双层叙事单行组件：阶段播报自然语言行 + 对齐 SystemEventCard 的紧凑步骤行。
class TaskBotProcessRow extends StatefulWidget {
  const TaskBotProcessRow({
    super.key,
    required this.item,
    this.highlightActiveText = false,
  });

  final TaskBotProcessItem item;
  final bool highlightActiveText;

  @override
  State<TaskBotProcessRow> createState() => _TaskBotProcessRowState();
}

class _TaskBotProcessRowState extends State<TaskBotProcessRow> {
  bool _expandedText = false;

  @override
  void didUpdateWidget(covariant TaskBotProcessRow oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.item.id != widget.item.id) {
      _expandedText = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final item = widget.item;
    final tokens = context.appThemeTokens;
    final typography = Theme.of(context).textTheme;

    if (item.kind == 'text') {
      final isFinal = item.status == 'final_answer';
      final isActive = widget.highlightActiveText || isFinal;
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 5, horizontal: 2),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 4,
              height: 4,
              margin: const EdgeInsets.only(top: 8, right: 8),
              decoration: BoxDecoration(
                color: widget.highlightActiveText
                    ? tokens.motion.opticalAccent
                    : tokens.textMuted.withValues(alpha: 0.6),
                shape: BoxShape.circle,
              ),
            ),
            Expanded(
              child: Text(
                item.text,
                style: typography.bodyMedium?.copyWith(
                  fontSize: 13,
                  height: 1.48,
                  color: isActive ? tokens.textPrimary : tokens.textSecondary,
                  fontWeight: isFinal
                      ? FontWeight.w600
                      : (widget.highlightActiveText
                            ? FontWeight.w500
                            : FontWeight.w400),
                ),
              ),
            ),
          ],
        ),
      );
    }

    final running = item.status == 'running';
    final done = item.status == 'completed';
    final failed = item.status == 'failed' || item.status == 'error';
    final isDark = Theme.of(context).brightness == Brightness.dark;

    final Color accentColor;
    final Color badgeBg;
    final IconData kindIcon;
    if (failed) {
      accentColor = tokens.danger;
      badgeBg = tokens.danger.withValues(alpha: 0.14);
      kindIcon = Icons.error_outline_rounded;
    } else if (item.kind == 'command') {
      accentColor = isDark ? const Color(0xFFECECE8) : const Color(0xFF45433F);
      badgeBg = accentColor.withValues(alpha: isDark ? 0.10 : 0.09);
      kindIcon = Icons.terminal_rounded;
    } else if (item.kind == 'file') {
      accentColor = tokens.commandDiff;
      badgeBg = accentColor.withValues(alpha: isDark ? 0.13 : 0.10);
      kindIcon = Icons.description_outlined;
    } else {
      accentColor = tokens.info;
      badgeBg = accentColor.withValues(alpha: isDark ? 0.13 : 0.09);
      kindIcon = Icons.build_outlined;
    }

    final badgeLabel = BotMemoryText.taskBotProcessStepBadge(
      item.kind,
      failed: failed,
    );
    final textScaler = MediaQuery.textScalerOf(context);
    final largeTextScale = textScaler.scale(1.0) >= 1.25;
    final summaryStyle = typography.bodySmall?.copyWith(
      fontSize: item.kind == 'command' ? 12 : 12.5,
      height: 1.32,
      fontFamily: item.kind == 'command' ? 'JetBrainsMono' : null,
      fontWeight: (running || failed) ? FontWeight.w600 : FontWeight.w500,
      color: failed
          ? tokens.danger
          : (running ? tokens.textPrimary : tokens.textSecondary),
    );

    return LayoutBuilder(
      builder: (context, rowConstraints) {
        final effectiveMaxLines = (_expandedText || largeTextScale) ? null : 2;
        var isTruncated = false;
        if (effectiveMaxLines != null && item.text.isNotEmpty) {
          // 粗略扣除左侧固定元素+尾标占用，精确测定仅在文本可能跨两行时触发，零额外布局。
          final reserved = failed ? 120.0 : 128.0;
          final availableWidth = (rowConstraints.maxWidth - reserved).clamp(
            60.0,
            double.infinity,
          );
          final painter = TextPainter(
            text: TextSpan(text: item.text, style: summaryStyle),
            maxLines: 2,
            textDirection: Directionality.of(context),
            textScaler: textScaler,
          )..layout(maxWidth: availableWidth);
          isTruncated = painter.didExceedMaxLines;
          painter.dispose();
        }
        final canToggle = _expandedText || isTruncated;

        return Padding(
          padding: EdgeInsets.symmetric(vertical: failed ? 2 : 0.5),
          child: Material(
            color: failed ? tokens.dangerSoft : Colors.transparent,
            borderRadius: BorderRadius.circular(8),
            child: InkWell(
              borderRadius: BorderRadius.circular(8),
              onTap: canToggle
                  ? () => setState(() => _expandedText = !_expandedText)
                  : null,
              child: Padding(
                padding: failed
                    ? const EdgeInsets.symmetric(horizontal: 8, vertical: 5.5)
                    : const EdgeInsets.symmetric(horizontal: 2, vertical: 3.5),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // 锚定第一行视觉中心，多行展开时左侧标记稳居首行不飘移。
                    SizedBox(
                      height: 18,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: 3,
                            height: 14,
                            decoration: BoxDecoration(
                              color: failed
                                  ? tokens.danger.withValues(alpha: 0.85)
                                  : accentColor.withValues(alpha: 0.78),
                              borderRadius: BorderRadius.circular(999),
                            ),
                          ),
                          const SizedBox(width: 6),
                          Icon(kindIcon, size: 14, color: accentColor),
                          const SizedBox(width: 5),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 1.5,
                            ),
                            decoration: BoxDecoration(
                              color: badgeBg,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              badgeLabel,
                              maxLines: 1,
                              softWrap: false,
                              style: typography.labelSmall?.copyWith(
                                fontSize: 10.5,
                                height: 1.15,
                                fontWeight: FontWeight.w700,
                                color: failed
                                    ? tokens.danger
                                    : tokens.textSecondary,
                              ),
                            ),
                          ),
                          const SizedBox(width: 7),
                        ],
                      ),
                    ),
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.only(top: 1),
                        child: Text(
                          item.text,
                          maxLines: effectiveMaxLines,
                          overflow: effectiveMaxLines == null
                              ? null
                              : TextOverflow.ellipsis,
                          style: summaryStyle,
                        ),
                      ),
                    ),
                    if (!failed && (running || done))
                      SizedBox(
                        width: 22,
                        height: 18,
                        child: Align(
                          alignment: Alignment.centerRight,
                          child: running
                              ? SizedBox.square(
                                  dimension: 11,
                                  child: CircularProgressIndicator(
                                    value:
                                        AppMotion.shouldRunAmbientLoop(context)
                                        ? null
                                        : 0.72,
                                    strokeWidth: 1.6,
                                    color: tokens.motion.opticalAccent,
                                  ),
                                )
                              : Icon(
                                  Icons.check_rounded,
                                  size: 13,
                                  color: tokens.textMuted.withValues(
                                    alpha: 0.65,
                                  ),
                                ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
