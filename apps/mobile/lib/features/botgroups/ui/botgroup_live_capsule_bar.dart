import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_system_ui.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/live_capsule_shell.dart';
import '../../../widgets/motion/neon_shimmer_text.dart';
import '../../../widgets/botgroups/botgroup_live_trace_parser.dart';
import '../../../widgets/botgroups/botgroup_pending_actions.dart';
import 'botgroup_live_models.dart';
import 'botgroup_live_avatar_stack.dart';

/// 移动端聊天页底部靠左单行实时协作胶囊（方案 A · Facepile 定稿，视觉 36dp / 键盘态 32dp，热区 44/40dp）：
/// - 1 人：`[头像+呼吸环] 短称 · 扫光步骤  00:42`（≤232dp）；
/// - 2~3 人：`[头1][头2][头3] N 位协作中 · 扫光步骤 ›`（≤252dp）；
/// - 4+ 人：`[头1][头2][+N] N 位协作中 · 扫光步骤 ›`（≤256dp）；
/// - 单待办直达对应回答或审批，多待办按成员选择。
/// - 整条单一热区直达可拖拽实时流与审批 BottomSheet，计时仅通过 ValueNotifier 局部刷新。
class BotGroupLiveCapsuleBar extends StatefulWidget {
  const BotGroupLiveCapsuleBar({
    super.key,
    required this.activities,
    required this.members,
    required this.tracesBySession,
    required this.onTap,
    this.pendingActions,
    this.embedded = false,
    this.nowProvider,
  });

  final List<BotGroupLiveActivityModel> activities;
  final List<BotGroupMemberModel> members;
  final Map<String, BotGroupLiveTrace> tracesBySession;
  final VoidCallback onTap;
  final List<BotGroupPendingAction>? pendingActions;

  /// 为 true 时嵌入统一底栏外边距内，去除多余外侧 padding。
  final bool embedded;
  final DateTime Function()? nowProvider;

  @override
  State<BotGroupLiveCapsuleBar> createState() => _BotGroupLiveCapsuleBarState();
}

class _BotGroupLiveCapsuleBarState extends State<BotGroupLiveCapsuleBar> {
  Timer? _elapsedTimer;
  late final ValueNotifier<DateTime> _elapsedClock;

  DateTime _now() => (widget.nowProvider ?? DateTime.now)();

  @override
  void initState() {
    super.initState();
    _elapsedClock = ValueNotifier<DateTime>(_now());
    _syncTimer();
  }

  @override
  void didUpdateWidget(covariant BotGroupLiveCapsuleBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncTimer();
  }

  @override
  void dispose() {
    _elapsedTimer?.cancel();
    _elapsedClock.dispose();
    super.dispose();
  }

  void _syncTimer() {
    _elapsedTimer?.cancel();
    _elapsedTimer = null;
    final singleRunning =
        widget.activities.length == 1 &&
        widget.activities.first.status != 'waiting_approval' &&
        widget.activities.first.status != 'waiting_input' &&
        (widget.activities.first.startedAt ??
                widget.activities.first.updatedAt) !=
            null;
    if (!singleRunning) {
      return;
    }
    _elapsedClock.value = _now();
    // 仅驱动单人态右侧计时器局部刷新，避免每秒重建胶囊、头像呼吸环与扫光文字。
    _elapsedTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) {
        _elapsedClock.value = _now();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    if (widget.activities.isEmpty) return const SizedBox.shrink();

    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final reduced = AppMotion.isReduced(context);
    final keyboardOpen = AppKeyboardVisibilityScope.isVisibleOf(context);
    final screenW = MediaQuery.sizeOf(context).width;
    final memberById = {for (final m in widget.members) m.botId: m};

    final actions =
        widget.pendingActions ??
        BotGroupPendingAction.collect(widget.activities);
    final hasWaiting = actions.isNotEmpty;
    final waiting = actions.map((action) => action.activity).toSet();
    final orderedActivities = hasWaiting
        ? [
            ...waiting,
            ...widget.activities.where((act) => !waiting.contains(act)),
          ]
        : widget.activities;

    final planCount = !hasWaiting && orderedActivities.length > 1
        ? orderedActivities.where((a) => a.plan?.isEmpty == false).length
        : 0;
    final planSummary = AppText.isCurrentEnglish
        ? '$planCount ${planCount == 1 ? "plan" : "plans"}'
        : '$planCount 份计划';
    final double minWidth;
    final double maxWidth;
    if (hasWaiting) {
      minWidth = 172.0;
      maxWidth = math.min(screenW * 0.66, 256.0);
    } else if (planCount > 0) {
      minWidth = 164;
      maxWidth = math.min(screenW - 32, 320);
    } else if (orderedActivities.length == 1) {
      minWidth = 140.0;
      maxWidth = math.min(screenW * 0.60, 232.0);
    } else if (orderedActivities.length <= 3) {
      minWidth = 164.0;
      maxWidth = math.min(screenW * 0.65, 252.0);
    } else {
      minWidth = 172.0;
      maxWidth = math.min(screenW * 0.66, 256.0);
    }

    final visualHeight = keyboardOpen ? 32.0 : 36.0;
    final hitHeight = keyboardOpen ? 40.0 : 44.0;
    final innerPadding = EdgeInsets.fromLTRB(
      keyboardOpen ? 5 : 6,
      0,
      keyboardOpen ? 9 : 10,
      0,
    );

    final focus = orderedActivities.first;
    final focusTrace = focus.sessionId != null
        ? widget.tracesBySession[focus.sessionId!]
        : null;
    final leadStep = resolveActivityLabel(focus, focusTrace);
    final now = _now();
    final silenceText = !hasWaiting
        ? formatShortSilence(focus.updatedAt ?? focus.startedAt, now)
        : '';

    final cutoutColor = resolveFloatingCapsuleCutoutColor(
      tokens,
      isDark: isDark,
      tintAccent: hasWaiting ? tokens.warning : null,
      tintAlpha: hasWaiting ? (isDark ? 0.16 : 0.12) : null,
    );

    final waitingLabel = actions.length > 1
        ? '${context.tr('待处理')} · ${actions.length}'
        : hasWaiting
        ? '${actions.first.label} · ${focus.botName}'
        : '';
    final actionLabel = actions.length == 1
        ? actions.first.action
        : context.tr('查看');
    final semanticsLabel = hasWaiting
        ? '${actions.map((a) => "${a.label} · ${a.activity.botName}").join("，")}，$actionLabel'
        : planCount > 0
        ? '${BotMemoryText.botGroupActiveCountLabel(orderedActivities.length)} · $planSummary'
        : orderedActivities.length == 1
        ? (AppText.isCurrentEnglish
              ? '${focus.botName} working: ${silenceText.isNotEmpty ? silenceText : leadStep}, double tap to view live progress'
              : '${focus.botName} 正在${silenceText.isNotEmpty ? '等待响应（已静默 $silenceText）' : leadStep}，双击查看实时协作进度')
        : (AppText.isCurrentEnglish
              ? '${orderedActivities.length} members collaborating, focusing ${focus.botName}, double tap to view live progress'
              : '${orderedActivities.length} 位成员协作中，当前聚焦 ${focus.botName}，双击查看实时协作进度');

    final leadLabel = orderedActivities.length == 1
        ? focus.botName
        : BotMemoryText.botGroupActiveCountLabel(orderedActivities.length);
    final showSingleClock =
        !hasWaiting &&
        orderedActivities.length == 1 &&
        (focus.startedAt ?? focus.updatedAt) != null;

    return FloatingLiveCapsuleShell(
      materialKey: const ValueKey('botgroup-live-capsule'),
      semanticsLabel: semanticsLabel,
      minWidth: minWidth,
      maxWidth: maxWidth,
      visualHeight: visualHeight,
      hitHeight: hitHeight,
      innerPadding: innerPadding,
      embedded: widget.embedded,
      tintAccent: hasWaiting ? tokens.warning : null,
      tintAlpha: hasWaiting ? (isDark ? 0.16 : 0.12) : null,
      borderAlpha: hasWaiting ? (isDark ? 0.50 : 0.45) : null,
      onTap: widget.onTap,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          LiveAvatarStack(
            activities: orderedActivities,
            memberById: memberById,
            cutoutColor: cutoutColor,
            isDark: isDark,
            keyboardOpen: keyboardOpen,
            hasWaiting: hasWaiting,
          ),
          SizedBox(width: keyboardOpen ? 6 : 7),
          if (hasWaiting) ...[
            Flexible(
              fit: FlexFit.loose,
              child: Text(
                waitingLabel,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontSize: 12,
                  color: tokens.warning,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            const SizedBox(width: 6),
            Container(
              height: 21,
              padding: const EdgeInsets.symmetric(horizontal: 7),
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: tokens.warning,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                actionLabel,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: isDark ? tokens.onDarkAction : Colors.white,
                  fontWeight: FontWeight.w700,
                  fontSize: 10.5,
                  height: 1.0,
                ),
              ),
            ),
          ] else if (planCount > 0) ...[
            Flexible(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  '$leadLabel · $planSummary',
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    fontSize: 12,
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
            const SizedBox(width: 4),
            Icon(
              Icons.chevron_right_rounded,
              size: 13,
              color: tokens.textMuted,
            ),
          ] else ...[
            ConstrainedBox(
              constraints: BoxConstraints(
                maxWidth: math.min(78.0, maxWidth * 0.34),
              ),
              child: Text(
                leadLabel,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontSize: 12,
                  color: tokens.textPrimary,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: Text(
                '·',
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontSize: 11,
                  color: tokens.textMuted,
                ),
              ),
            ),
            Flexible(
              fit: FlexFit.loose,
              child: NeonShimmerText(
                text: silenceText.isNotEmpty
                    ? '等待响应（已静默 $silenceText）'
                    : leadStep,
                active: silenceText.isEmpty && !reduced,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontSize: 12,
                  fontWeight: FontWeight.w500,
                  color: silenceText.isNotEmpty
                      ? tokens.warning
                      : tokens.textSecondary,
                ),
              ),
            ),
            if (showSingleClock)
              ValueListenableBuilder<DateTime>(
                valueListenable: _elapsedClock,
                builder: (context, tickNow, _) {
                  final elapsed = formatBotGroupElapsed(
                    focus.startedAt ?? focus.updatedAt,
                    now: tickNow,
                  );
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
              )
            else if (orderedActivities.length >= 2)
              Padding(
                padding: const EdgeInsets.only(left: 4),
                child: Icon(
                  Icons.chevron_right_rounded,
                  size: 13,
                  color: tokens.textMuted,
                ),
              ),
          ],
        ],
      ),
    );
  }
}
