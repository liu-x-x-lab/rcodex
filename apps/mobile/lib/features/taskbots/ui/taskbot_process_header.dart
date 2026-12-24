part of 'taskbot_process_timeline.dart';

/// 从过程条目中提炼折叠头 Top-2 动作语义与异常标志（纯前端归纳，零协议改动）。
class TaskBotProcessSummary {
  const TaskBotProcessSummary({
    required this.kinds,
    required this.stepCount,
    required this.hasError,
  });

  final List<String> kinds;
  final int stepCount;
  final bool hasError;

  static const _actionKinds = <String>{'command', 'file', 'tool'};

  factory TaskBotProcessSummary.fromItems(Iterable<TaskBotProcessItem> items) {
    final actionKinds = <String>[];
    var hasText = false;
    var count = 0;
    var hasError = false;

    for (final item in items) {
      count += 1;
      if (item.status == 'failed' || item.status == 'error') {
        hasError = true;
      }
      if (_actionKinds.contains(item.kind)) {
        if (!actionKinds.contains(item.kind) && actionKinds.length < 2) {
          actionKinds.add(item.kind);
        }
      } else if (item.kind == 'text') {
        hasText = true;
      }
    }

    // 仅当完全没有工具动作行时才回退为「阶段播报」，避免播报稀释动作语义。
    final kinds = actionKinds.isNotEmpty
        ? List<String>.unmodifiable(actionKinds)
        : (hasText ? const <String>['text'] : const <String>[]);

    return TaskBotProcessSummary(
      kinds: kinds,
      stepCount: count,
      hasError: hasError,
    );
  }

  String buildHeaderTitle({String? fallbackTitle, Duration? elapsed}) {
    if (stepCount <= 0) {
      final base = (fallbackTitle != null && fallbackTitle.trim().isNotEmpty)
          ? fallbackTitle.trim()
          : BotMemoryText.taskBotProcessActionLabel('');
      if (elapsed == null) return base;
      return '$base · ${BotMemoryText.taskBotProcessElapsed(elapsed)}';
    }

    final action = kinds.isEmpty
        ? BotMemoryText.taskBotProcessActionLabel('')
        : kinds
              .map(BotMemoryText.taskBotProcessActionLabel)
              .join(AppText.isCurrentEnglish ? ', ' : '、');

    final parts = <String>[
      action,
      BotMemoryText.taskBotProcessStepCount(stepCount),
      if (elapsed != null) BotMemoryText.taskBotProcessElapsed(elapsed),
    ];
    return parts.join(' · ');
  }
}

/// 智能体执行过程折叠触发头（归档态 & 实时态同源，热区与详情按钮严格隔离）。
class TaskBotProcessHeader extends StatefulWidget {
  const TaskBotProcessHeader({
    super.key,
    this.toggleKey,
    this.bot,
    required this.live,
    required this.expanded,
    required this.hasError,
    required this.titleBuilder,
    this.collapsible = true,
    this.startedAt,
    this.nowProvider,
    this.onToggle,
    this.onDetails,
  });

  final Key? toggleKey;
  final TaskBotModel? bot;
  final bool live;
  final bool expanded;
  final bool hasError;
  final String Function(Duration? elapsed) titleBuilder;
  final bool collapsible;
  final DateTime? startedAt;
  final DateTime Function()? nowProvider;
  final VoidCallback? onToggle;
  final VoidCallback? onDetails;

  @override
  State<TaskBotProcessHeader> createState() => _TaskBotProcessHeaderState();
}

class _TaskBotProcessHeaderState extends State<TaskBotProcessHeader> {
  Timer? _elapsedTimer;
  ValueNotifier<DateTime>? _clock;

  DateTime _now() => (widget.nowProvider ?? DateTime.now)();

  bool get _hasTimer => widget.live && widget.startedAt != null;

  @override
  void initState() {
    super.initState();
    _syncTimer();
  }

  @override
  void didUpdateWidget(covariant TaskBotProcessHeader oldWidget) {
    super.didUpdateWidget(oldWidget);
    if ((oldWidget.startedAt != widget.startedAt) ||
        (oldWidget.live != widget.live)) {
      _syncTimer();
    }
  }

  void _syncTimer() {
    _elapsedTimer?.cancel();
    _elapsedTimer = null;
    if (!_hasTimer) {
      _clock?.dispose();
      _clock = null;
      return;
    }
    _clock ??= ValueNotifier<DateTime>(_now());
    _clock!.value = _now();
    // 仅驱动标题局部计时文本刷新，绝不重建下方流水体。
    _elapsedTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) {
        _clock?.value = _now();
      }
    });
  }

  @override
  void dispose() {
    _elapsedTimer?.cancel();
    _clock?.dispose();
    super.dispose();
  }

  Duration? _elapsedAt(DateTime now) {
    final startedAt = widget.startedAt;
    if (!widget.live || startedAt == null) return null;
    final diff = now.difference(startedAt);
    return diff.isNegative ? Duration.zero : diff;
  }

  @override
  Widget build(BuildContext context) {
    final clock = _clock;
    if (clock == null) {
      return _buildRow(context, null);
    }
    return ValueListenableBuilder<DateTime>(
      valueListenable: clock,
      builder: (context, now, _) => _buildRow(context, _elapsedAt(now)),
    );
  }

  Widget _buildRow(BuildContext context, Duration? elapsed) {
    final tokens = context.appThemeTokens;
    final title = widget.titleBuilder(elapsed);
    final reduced = AppMotion.isReduced(context);
    final semanticsLabel = widget.hasError
        ? '$title · ${context.tr('含失败')}'
        : title;

    final titleStyle = Theme.of(context).textTheme.bodySmall?.copyWith(
      fontSize: 12.5,
      height: 1.25,
      fontWeight: FontWeight.w600,
      color: tokens.primary,
      fontFeatures: const [FontFeature.tabularFigures()],
    );

    return SelectionContainer.disabled(
      child: Padding(
        padding: EdgeInsets.only(top: widget.live ? 2 : 4),
        child: Row(
          children: [
            Expanded(
              child: Semantics(
                button: widget.collapsible,
                expanded: widget.collapsible ? widget.expanded : null,
                label: semanticsLabel,
                child: Material(
                  color: Colors.transparent,
                  child: InkWell(
                    key: widget.toggleKey,
                    borderRadius: BorderRadius.circular(8),
                    onTap: widget.collapsible ? widget.onToggle : null,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 44),
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(2, 4, 4, 4),
                        child: Row(
                          children: [
                            _buildLeadingMark(context, tokens),
                            const SizedBox(width: 8),
                            if (widget.live) ...[
                              NeonThreeDotPulse(color: tokens.primary),
                              const SizedBox(width: 6),
                            ],
                            Expanded(
                              child: Semantics(
                                header: true,
                                child: NeonShimmerText(
                                  text: title,
                                  active: widget.live && !reduced,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: titleStyle,
                                ),
                              ),
                            ),
                            if (widget.hasError)
                              Container(
                                margin: const EdgeInsets.only(left: 6),
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 7,
                                  vertical: 2,
                                ),
                                decoration: BoxDecoration(
                                  color: tokens.dangerSoft,
                                  borderRadius: BorderRadius.circular(999),
                                ),
                                child: Text(
                                  context.tr('含失败'),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.labelSmall
                                      ?.copyWith(
                                        fontSize: 10.5,
                                        height: 1.2,
                                        fontWeight: FontWeight.w700,
                                        color: tokens.danger,
                                      ),
                                ),
                              ),
                            if (widget.collapsible) ...[
                              const SizedBox(width: 4),
                              AnimatedRotation(
                                turns: widget.expanded ? 0.5 : 0,
                                duration: AppMotion.resolveCrossFade(
                                  context,
                                  normal: AppMotion.snappyDuration,
                                ),
                                curve: AppMotion.snappyCurve,
                                child: Icon(
                                  Icons.keyboard_arrow_down_rounded,
                                  size: 20,
                                  color: tokens.textMuted,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            if (widget.onDetails != null)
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
                onPressed: widget.onDetails,
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildLeadingMark(BuildContext context, AppThemeTokens tokens) {
    final bot = widget.bot;
    if (bot == null) {
      if (widget.hasError && !widget.live) {
        return Icon(
          Icons.error_outline_rounded,
          size: 18,
          color: tokens.danger,
        );
      }
      return Icon(Icons.timeline_rounded, size: 18, color: tokens.primary);
    }

    final showDot = widget.live || widget.hasError;
    final dotColor = widget.live ? tokens.motion.opticalAccent : tokens.danger;

    return SizedBox.square(
      dimension: 20,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          TaskBotAvatar(avatar: bot.avatar, size: 20),
          if (showDot)
            Positioned(
              right: -2,
              bottom: -2,
              child: _AvatarStatusDot(
                color: dotColor,
                borderColor: tokens.pageBackground,
                glowColor: tokens.motion.opticalGlow,
                pulse: widget.live,
              ),
            ),
        ],
      ),
    );
  }
}

class _AvatarStatusDot extends StatefulWidget {
  const _AvatarStatusDot({
    required this.color,
    required this.borderColor,
    required this.glowColor,
    required this.pulse,
  });

  final Color color;
  final Color borderColor;
  final Color glowColor;
  final bool pulse;

  @override
  State<_AvatarStatusDot> createState() => _AvatarStatusDotState();
}

class _AvatarStatusDotState extends State<_AvatarStatusDot>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1600),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncLoop();
  }

  @override
  void didUpdateWidget(covariant _AvatarStatusDot oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.pulse != widget.pulse) {
      _syncLoop();
    }
  }

  void _syncLoop() {
    if (widget.pulse && AppMotion.shouldRunAmbientLoop(context)) {
      if (!_controller.isAnimating) {
        _controller.repeat(reverse: true);
      }
    } else {
      _controller.stop();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final coreDot = Container(
      width: 8,
      height: 8,
      decoration: BoxDecoration(
        color: widget.color,
        shape: BoxShape.circle,
        border: Border.all(color: widget.borderColor, width: 1.5),
      ),
    );
    if (!widget.pulse || !AppMotion.shouldRunAmbientLoop(context)) {
      return coreDot;
    }
    return RepaintBoundary(
      child: AnimatedBuilder(
        animation: _controller,
        builder: (context, child) {
          final t = Curves.easeInOut.transform(_controller.value);
          return Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              boxShadow: [
                BoxShadow(
                  color: widget.glowColor.withValues(alpha: 0.65 - 0.45 * t),
                  blurRadius: 3 + 4 * t,
                  spreadRadius: 1 + 2 * t,
                ),
              ],
            ),
            child: child,
          );
        },
        child: coreDot,
      ),
    );
  }
}
