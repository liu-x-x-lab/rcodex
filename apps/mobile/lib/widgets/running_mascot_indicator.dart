import 'package:flutter/material.dart';

import '../theme/app_theme_tokens.dart';
import 'app_brand_mark.dart';

enum SessionMascotState { idle, working, waiting, blocked }

/// 极简会话状态脉冲指示器：以语义细环与实心圆点替代旧版拟人形象，
/// 进行中与等待授权时轻量脉冲提示，空闲/阻塞保持平静收敛。
class SessionMascotIndicator extends StatefulWidget {
  const SessionMascotIndicator({
    super.key,
    required this.state,
    this.size = 36,
    this.compact = false,
    this.showBadge = false,
  });

  final SessionMascotState state;
  final double size;
  final bool compact;
  final bool showBadge;

  @override
  State<SessionMascotIndicator> createState() => _SessionMascotIndicatorState();
}

class _SessionMascotIndicatorState extends State<SessionMascotIndicator>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: _animationDuration(widget.state),
  );
  bool _animationsDisabled = false;

  bool get _shouldAnimate =>
      !_animationsDisabled &&
      (widget.state == SessionMascotState.working ||
          widget.state == SessionMascotState.waiting);

  void _syncAnimation() {
    if (_shouldAnimate) {
      if (!_controller.isAnimating) {
        _controller.repeat();
      }
      return;
    }
    // 空闲/阻塞或系统关闭动画时停止逐帧调度，零额外重绘开销。
    if (_controller.isAnimating || _controller.value != 0) {
      _controller
        ..stop()
        ..value = 0;
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _animationsDisabled = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    _syncAnimation();
  }

  @override
  void didUpdateWidget(SessionMascotIndicator oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state != widget.state) {
      _controller.duration = _animationDuration(widget.state);
      if (_shouldAnimate) {
        _controller
          ..reset()
          ..repeat();
      } else {
        _syncAnimation();
      }
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Duration _animationDuration(SessionMascotState state) {
    return switch (state) {
      SessionMascotState.idle => const Duration(milliseconds: 2800),
      SessionMascotState.working => const Duration(milliseconds: 1600),
      SessionMascotState.waiting => const Duration(milliseconds: 2100),
      SessionMascotState.blocked => const Duration(milliseconds: 2400),
    };
  }

  Color _resolveSemanticColor(BuildContext context, AppThemeTokens tokens) {
    return switch (widget.state) {
      SessionMascotState.idle => tokens.textMuted,
      SessionMascotState.working =>
        HSLColor.fromColor(tokens.primary).saturation >= 0.15
            ? tokens.primary
            : tokens.mascotWorking.end,
      SessionMascotState.waiting => tokens.mascotWaiting.end,
      SessionMascotState.blocked => tokens.mascotError.end,
    };
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final semanticColor = _resolveSemanticColor(context, tokens);
    final boxSize = widget.size * (widget.compact ? 1.05 : 1.2);
    final dotSize = (widget.size * 0.42).clamp(6.0, 22.0);
    final ringSize = (widget.size * 0.78).clamp(11.0, 42.0);
    final strokeWidth = widget.size <= 24 ? 1.25 : 1.5;

    return RepaintBoundary(
      key: const ValueKey('session-mascot-repaint-boundary'),
      child: AnimatedBuilder(
        animation: _controller,
        builder: (context, _) {
          final progress = _shouldAnimate ? _controller.value : 0.0;
          final ease = Curves.easeOut.transform(progress);
          final pulseScale = _shouldAnimate ? 0.88 + ease * 0.34 : 1.0;
          final pulseAlpha = _shouldAnimate
              ? (1.0 - ease) * 0.55
              : (widget.state == SessionMascotState.blocked ? 0.36 : 0.22);
          final dotScale = _shouldAnimate
              ? 0.94 +
                    0.12 * Curves.easeInOut.transform((progress * 2) % 1.0)
              : 1.0;

          return SizedBox.square(
            dimension: boxSize,
            child: Stack(
              alignment: Alignment.center,
              children: [
                Transform.scale(
                  scale: pulseScale,
                  child: Container(
                    width: ringSize,
                    height: ringSize,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: semanticColor.withValues(
                        alpha: _shouldAnimate ? 0.08 * (1.0 - ease) : 0.06,
                      ),
                      border: Border.all(
                        color: semanticColor.withValues(alpha: pulseAlpha),
                        width: strokeWidth,
                      ),
                    ),
                  ),
                ),
                Transform.scale(
                  scale: dotScale,
                  child: Container(
                    width: dotSize,
                    height: dotSize,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: semanticColor,
                    ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// 加载与等待场景使用的轻呼吸品牌标志，替代旧版动效小人。
class RunningMascotIndicator extends StatefulWidget {
  const RunningMascotIndicator({
    super.key,
    this.size = 36,
    this.compact = false,
    this.showBadge = false,
  });

  final double size;
  final bool compact;
  final bool showBadge;

  @override
  State<RunningMascotIndicator> createState() => _RunningMascotIndicatorState();
}

class _RunningMascotIndicatorState extends State<RunningMascotIndicator>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2200),
  );
  bool _animationsDisabled = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final disabled = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    _animationsDisabled = disabled;
    if (disabled) {
      _controller
        ..stop()
        ..value = 0;
    } else if (!_controller.isAnimating) {
      _controller.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final mark = AppBrandMark(size: widget.size, showShadow: false);
    if (_animationsDisabled) {
      return mark;
    }
    return RepaintBoundary(
      child: AnimatedBuilder(
        animation: _controller,
        child: mark,
        builder: (context, child) {
          final wave = Curves.easeInOut.transform(_controller.value);
          final scale = 0.97 + wave * 0.04;
          final opacity = 0.80 + wave * 0.20;
          return Opacity(
            opacity: opacity,
            child: Transform.scale(scale: scale, child: child),
          );
        },
      ),
    );
  }
}
