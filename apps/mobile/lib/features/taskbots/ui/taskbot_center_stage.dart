import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../l10n/app_text.dart';
import '../../../models/taskbot.dart';
import '../../../theme/app_floating_style.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../state/taskbot_avatar_state_resolver.dart';
import 'taskbot_avatar_ring_tokens.dart';
import 'taskbot_companion_avatar.dart';

export '../state/taskbot_center_stage_controller.dart';

/// 顶栏中央主角舞台（单一 Q 弹花瓣头像实例，零跳闪在 Stage 64dp ↔ Compact 44dp 间平滑微缩）。
/// - `Stage` 态：`64dp` 花瓣头像 + `6dp` 安全距 + 贴底名称微胶囊（零重叠）；
/// - `Compact` 态：彻底取消横条退化，同一花瓣头像平滑微缩至 `44dp` 并上移对齐左右 `48dp` 圆囊，名称条淡出且穿透点击。
class TaskBotCenterStageSlot extends StatefulWidget {
  const TaskBotCenterStageSlot({
    super.key,
    required this.bot,
    required this.avatarStateKey,
    required this.mode,
    required this.onTap,
    required this.onLongPressAvatarPicker,
  });

  final TaskBotModel bot;
  final String avatarStateKey;
  final TaskBotHeaderMode mode;
  final VoidCallback onTap;
  final VoidCallback onLongPressAvatarPicker;

  @override
  State<TaskBotCenterStageSlot> createState() => _TaskBotCenterStageSlotState();
}

class _TaskBotCenterStageSlotState extends State<TaskBotCenterStageSlot>
    with SingleTickerProviderStateMixin {
  static const double _stageAvatarSize = 64.0;
  static const double _compactAvatarSize = 44.0;
  static const double _compactScale = _compactAvatarSize / _stageAvatarSize;
  static const double _nameGap = 6.0;

  Timer? _pressDelayTimer;
  Timer? _longPressTimer;
  bool _pressing = false;
  bool _didLongPress = false;
  AnimationController? _chargeController;

  AnimationController _ensureChargeController() => _chargeController ??=
      AnimationController(
        vsync: this,
        duration: const Duration(milliseconds: 290),
      );

  void _startPress() {
    _cancelTimers();
    _didLongPress = false;
    final charge = _ensureChargeController();
    charge.value = 0;
    setState(() => _pressing = true);
    _pressDelayTimer = Timer(const Duration(milliseconds: 110), () {
      if (!mounted) return;
      charge.forward(from: 0);
    });
    _longPressTimer = Timer(const Duration(milliseconds: 400), () {
      if (!mounted) return;
      _didLongPress = true;
      _clearPress();
      unawaited(HapticFeedback.mediumImpact());
      widget.onLongPressAvatarPicker();
    });
  }

  void _endPress({required bool triggerTap}) {
    final shouldTap = triggerTap && !_didLongPress;
    _clearPress();
    if (shouldTap) widget.onTap();
  }

  void _cancelTimers() {
    _pressDelayTimer?.cancel();
    _pressDelayTimer = null;
    _longPressTimer?.cancel();
    _longPressTimer = null;
  }

  void _clearPress() {
    _cancelTimers();
    final ctrl = _chargeController;
    if (ctrl != null) {
      ctrl.stop();
      ctrl.value = 0;
    }
    if (_pressing && mounted) setState(() => _pressing = false);
  }

  @override
  void didUpdateWidget(covariant TaskBotCenterStageSlot oldWidget) {
    super.didUpdateWidget(oldWidget);
    // 形态切换（如清空对话进入 emptyHero 或弹起 Spotlight）立即终止未完成长按，防误弹换头像。
    if (oldWidget.mode != widget.mode) {
      _clearPress();
    }
  }

  @override
  void dispose() {
    _cancelTimers();
    _chargeController?.dispose();
    _chargeController = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.mode == TaskBotHeaderMode.emptyHero) {
      return const SizedBox.shrink();
    }
    final screenWidth = MediaQuery.sizeOf(context).width;
    final stateLabel = context.tr(
      taskBotAvatarStateLabels[widget.avatarStateKey] ?? '待机中',
    );
    final semanticLabel = AppText.isCurrentEnglish
        ? '${widget.bot.name}, $stateLabel, tap for details, long press to change avatar'
        : '${widget.bot.name}，$stateLabel，点按查看详情，长按更换头像';
    final morphDuration = AppMotion.resolve(
      context,
      const Duration(milliseconds: 280),
    );
    final isStage = widget.mode == TaskBotHeaderMode.stage;
    final isCompact = widget.mode == TaskBotHeaderMode.compact;
    final isVisible = isStage || isCompact;

    // Compact 态将 72dp 容器中心（y=36）上移 8dp 至 y=28（相对 safeTop+4 即 safeTop+32），
    // 与左右 48dp 悬浮圆囊（top: safeTop+8, center: safeTop+32）精确水平齐平。
    final targetOffsetY = isCompact ? -8.0 : 0.0;
    final baseScale = isStage
        ? 1.0
        : (isCompact ? _compactScale : _compactScale * 0.85);
    final targetScale = baseScale * (_pressing ? 0.94 : 1.0);
    // Compact 缩放至 44/64 时补偿描边至 2.6，使视觉描边落于约 1.8dp。
    final effectiveStroke = isCompact ? 2.6 : 2.1;

    final avatarCore = _chargeController == null
        ? TaskBotCompanionAvatar(
            avatar: widget.bot.avatar,
            stateKey: widget.avatarStateKey,
            size: _stageAvatarSize,
            wavyPetal: true,
            strokeWidth: effectiveStroke,
            active: isVisible,
          )
        : AnimatedBuilder(
            animation: _chargeController!,
            builder: (context, _) => TaskBotCompanionAvatar(
              avatar: widget.bot.avatar,
              stateKey: widget.avatarStateKey,
              size: _stageAvatarSize,
              wavyPetal: true,
              strokeWidth: effectiveStroke,
              chargeProgress: _chargeController!.value,
              active: isVisible,
            ),
          );

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        IgnorePointer(
          ignoring: !isVisible,
          child: TweenAnimationBuilder<double>(
            tween: Tween<double>(end: targetOffsetY),
            duration: morphDuration,
            curve: AppMotion.snappyCurve,
            builder: (context, dy, child) =>
                Transform.translate(offset: Offset(0, dy), child: child),
            child: AnimatedScale(
              duration: morphDuration,
              curve: AppMotion.snappyCurve,
              scale: targetScale,
              alignment: Alignment.center,
              child: AnimatedOpacity(
                duration: morphDuration,
                opacity: isVisible ? 1.0 : 0.0,
                child: Semantics(
                  button: isVisible,
                  hidden: !isVisible,
                  label: isVisible ? semanticLabel : null,
                  // 恒定 ValueKey 严禁随 mode 变更，保障 Stage ↔ Compact 平滑微缩且不销毁重建花瓣状态与缓存。
                  child: GestureDetector(
                    key: const ValueKey('taskbot-center-avatar-button'),
                    behavior: HitTestBehavior.opaque,
                    excludeFromSemantics: true,
                    onTapDown: (_) => _startPress(),
                    onTapUp: (_) => _endPress(triggerTap: true),
                    onTapCancel: () => _endPress(triggerTap: false),
                    child: avatarCore,
                  ),
                ),
              ),
            ),
          ),
        ),
        // 正向 6dp 安全呼吸距，叠加花瓣外留白实得 ~10dp 净空，放大弹跳时仍零重叠。
        const SizedBox(height: _nameGap),
        IgnorePointer(
          ignoring: !isStage,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            excludeFromSemantics: true,
            onTapDown: (_) => _startPress(),
            onTapUp: (_) => _endPress(triggerTap: true),
            onTapCancel: () => _endPress(triggerTap: false),
            child: AnimatedOpacity(
              duration: morphDuration,
              opacity: isStage ? 1.0 : 0.0,
              child: AnimatedScale(
                duration: morphDuration,
                curve: AppMotion.snappyCurve,
                scale: isStage ? (_pressing ? 0.96 : 1.0) : 0.86,
                alignment: Alignment.topCenter,
                child: _StageNamePill(
                  bot: widget.bot,
                  avatarStateKey: widget.avatarStateKey,
                  screenWidth: screenWidth,
                  active: isStage,
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _StageNamePill extends StatelessWidget {
  const _StageNamePill({
    required this.bot,
    required this.avatarStateKey,
    required this.screenWidth,
    required this.active,
  });

  final TaskBotModel bot;
  final String avatarStateKey;
  final double screenWidth;
  final bool active;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final style = TaskBotAvatarRingStyle.resolve(tokens, avatarStateKey);
    final maxPillWidth = math.max(88.0, math.min(148.0, screenWidth - 200.0));

    return ConstrainedBox(
      key: const ValueKey('taskbot-stage-name-pill'),
      constraints: BoxConstraints(maxWidth: maxPillWidth, minHeight: 22),
      child: DecoratedBox(
        decoration: AppFloatingStyle.floatingChip(tokens),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(9, 2, 10, 2),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              _SemanticStateDot(
                color: style.ring,
                pulsing: isTaskBotAvatarStatePulsing(avatarStateKey),
                active: active,
              ),
              const SizedBox(width: 5),
              Flexible(
                child: Text(
                  bot.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    height: 1.15,
                    letterSpacing: -0.1,
                    color: tokens.textPrimary,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SemanticStateDot extends StatefulWidget {
  const _SemanticStateDot({
    required this.color,
    required this.pulsing,
    required this.active,
  });

  final Color color;
  final bool pulsing;
  final bool active;

  @override
  State<_SemanticStateDot> createState() => _SemanticStateDotState();
}

class _SemanticStateDotState extends State<_SemanticStateDot>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1500),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didUpdateWidget(covariant _SemanticStateDot oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.pulsing != widget.pulsing ||
        oldWidget.active != widget.active) {
      _sync();
    }
  }

  void _sync() {
    if (widget.active &&
        widget.pulsing &&
        AppMotion.shouldRunAmbientLoop(context)) {
      if (!_controller.isAnimating) _controller.repeat(reverse: true);
    } else {
      _controller.stop();
      _controller.value = 0;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: _controller,
    builder: (context, _) {
      final t = _controller.value;
      return Opacity(
        opacity: widget.pulsing ? 1.0 - 0.35 * t : 1.0,
        child: Transform.scale(
          scale: widget.pulsing ? 1.0 + 0.28 * t : 1.0,
          child: Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(
              color: widget.color,
              shape: BoxShape.circle,
            ),
          ),
        ),
      );
    },
  );
}
