import '../../../di/app_scope.dart';
import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/taskbot.dart';
import '../../../models/taskbot_process.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_system_ui.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/live_capsule_shell.dart';
import '../../../widgets/motion/neon_shimmer_text.dart';
import '../../../widgets/plan/plan_sheet_section.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/taskbots/taskbot_process_view.dart';
import '../state/taskbot_snapshot.dart';
export '../state/taskbot_snapshot.dart';
part 'taskbot_live_sheet.dart';
part 'taskbot_sheet_section.dart';

String _resolveTaskBotCapsuleLabel(
  BuildContext context,
  TaskBotLiveActivity activity,
) {
  for (var i = activity.steps.length - 1; i >= 0; i -= 1) {
    final step = activity.steps[i];
    if (step.status == 'running' && step.title.trim().isNotEmpty) {
      return step.title.trim();
    }
  }
  if (activity.steps.isNotEmpty &&
      activity.steps.last.title.trim().isNotEmpty) {
    return activity.steps.last.title.trim();
  }
  if (activity.preview?.trim().isNotEmpty == true) {
    return activity.preview!.trim();
  }
  if (activity.label.trim().isNotEmpty) {
    return activity.label.trim();
  }
  return context.tr('正在处理…');
}

String _formatElapsedClock(DateTime? startedAt, DateTime now) {
  if (startedAt == null) return '';
  final sec = now.difference(startedAt).inSeconds;
  if (sec < 0) return '0s';
  if (sec < 60) return '${sec}s';
  final min = sec ~/ 60;
  final rem = sec % 60;
  return '${min}m${rem.toString().padLeft(2, '0')}s';
}

/// 智能体底部靠左控宽实时过程胶囊（视觉 36dp / 键盘态 32dp，外层补足 44/40dp 垂直热区），
/// 最大宽度 ≤218dp，去除“详情”文字冗余，替代消息流内平铺大卡片。
class TaskBotLiveCapsuleBar extends StatefulWidget {
  const TaskBotLiveCapsuleBar({
    super.key,
    required this.bot,
    required this.activity,
    this.startedAt,
    this.hasWallpaper = false,
    this.embedded = false,
    this.nowProvider,
    required this.onTap,
  });

  final TaskBotModel bot;
  final TaskBotLiveActivity activity;
  final DateTime? startedAt;
  final bool hasWallpaper;

  /// 为 true 时嵌入统一底栏外边距内，去除多余外侧 padding。
  final bool embedded;
  final DateTime Function()? nowProvider;
  final VoidCallback onTap;

  @override
  State<TaskBotLiveCapsuleBar> createState() => _TaskBotLiveCapsuleBarState();
}

class _TaskBotLiveCapsuleBarState extends State<TaskBotLiveCapsuleBar> {
  Timer? _elapsedTimer;
  late final ValueNotifier<DateTime> _elapsedClock;

  DateTime _now() => (widget.nowProvider ?? DateTime.now)();

  @override
  void initState() {
    super.initState();
    _elapsedClock = ValueNotifier<DateTime>(_now());
    _syncElapsedTimer();
  }

  @override
  void didUpdateWidget(covariant TaskBotLiveCapsuleBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if ((oldWidget.startedAt == null) != (widget.startedAt == null)) {
      _syncElapsedTimer();
    }
  }

  void _syncElapsedTimer() {
    _elapsedTimer?.cancel();
    _elapsedTimer = null;
    if (widget.startedAt == null) {
      return;
    }
    _elapsedClock.value = _now();
    // 仅驱动右侧计时文本局部刷新，避免每秒重建整条运行胶囊与微光动画。
    _elapsedTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) {
        _elapsedClock.value = _now();
      }
    });
  }

  @override
  void dispose() {
    _elapsedTimer?.cancel();
    _elapsedClock.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final reduced = AppMotion.isReduced(context);
    final keyboardOpen = AppKeyboardVisibilityScope.isVisibleOf(context);
    final screenW = MediaQuery.sizeOf(context).width;
    final visualHeight = keyboardOpen ? 32.0 : 36.0;
    final hitHeight = keyboardOpen ? 40.0 : 44.0;
    final avatarSize = keyboardOpen ? 20.0 : 22.0;
    final stepText = _resolveTaskBotCapsuleLabel(context, widget.activity);
    final cutoutColor = resolveFloatingCapsuleCutoutColor(
      tokens,
      isDark: isDark,
    );
    final semanticsLabel = AppText.isCurrentEnglish
        ? '${widget.bot.name} working: $stepText, double tap to view live progress'
        : '${widget.bot.name} 正在$stepText，双击查看实时进度';

    return FloatingLiveCapsuleShell(
      materialKey: const ValueKey('taskbot-live-capsule'),
      semanticsLabel: semanticsLabel,
      minWidth: 136.0,
      maxWidth: math.min(screenW * 0.56, 218.0),
      visualHeight: visualHeight,
      hitHeight: hitHeight,
      innerPadding: EdgeInsets.fromLTRB(
        keyboardOpen ? 5 : 6,
        0,
        keyboardOpen ? 9 : 10,
        0,
      ),
      embedded: widget.embedded,
      onTap: widget.onTap,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          LiveCapsuleLeadAvatar(
            avatarSize: avatarSize,
            cutoutColor: cutoutColor,
            isWaiting: false,
            restrainedRing: false,
            avatarBuilder: (innerSize) =>
                TaskBotAvatar(avatar: widget.bot.avatar, size: innerSize),
          ),
          SizedBox(width: keyboardOpen ? 6 : 7),
          Flexible(
            fit: FlexFit.loose,
            child: NeonShimmerText(
              text: stepText,
              active: !reduced,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                fontSize: 12,
                fontWeight: FontWeight.w500,
                color: tokens.textSecondary,
              ),
            ),
          ),
          if (widget.startedAt != null)
            ValueListenableBuilder<DateTime>(
              valueListenable: _elapsedClock,
              builder: (context, now, _) {
                final elapsed = _formatElapsedClock(widget.startedAt, now);
                if (elapsed.isEmpty) {
                  return const SizedBox.shrink();
                }
                return Padding(
                  padding: const EdgeInsets.only(left: 6),
                  child: Text(
                    elapsed,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      fontSize: 11,
                      fontWeight: FontWeight.w500,
                      color: tokens.textMuted,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                );
              },
            ),
        ],
      ),
    );
  }
}
