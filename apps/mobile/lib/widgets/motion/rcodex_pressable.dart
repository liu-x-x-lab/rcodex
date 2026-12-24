import 'package:flutter/material.dart';
import 'package:flutter/physics.dart';

import '../../theme/app_motion.dart';

/// 通用按压微缩放交互容器：
/// - 按下即时缩放至 [pressedScale]（默认 0.96，圆形小图标可传 0.88）；
/// - 松手采用 [AppMotion.snappySpring] 弹性回弹；
/// - 降级态（极简克制/系统减弱动态）下跳过弹跳缩放，仅保留轻量点击响应。
class RcodexPressable extends StatefulWidget {
  const RcodexPressable({
    super.key,
    required this.child,
    this.onTap,
    this.onLongPress,
    this.enabled = true,
    this.pressedScale = 0.96,
    this.hitTestBehavior = HitTestBehavior.opaque,
  });

  final Widget child;
  final VoidCallback? onTap;
  final VoidCallback? onLongPress;
  final bool enabled;
  final double pressedScale;
  final HitTestBehavior hitTestBehavior;

  @override
  State<RcodexPressable> createState() => _RcodexPressableState();
}

class _RcodexPressableState extends State<RcodexPressable>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController.unbounded(
    vsync: this,
    value: 1.0,
  );

  bool _pressed = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _animateTo(double target, {required bool spring}) {
    if (!mounted) return;
    if (AppMotion.isReduced(context)) {
      _controller.value = 1.0;
      return;
    }
    if (spring) {
      final simulation = SpringSimulation(
        AppMotion.snappySpring,
        _controller.value,
        target,
        0,
      );
      _controller.animateWith(simulation);
    } else {
      _controller.animateTo(
        target,
        duration: AppMotion.fast,
        curve: AppMotion.snappyCurve,
      );
    }
  }

  void _handleTapDown(TapDownDetails _) {
    if (!widget.enabled || (widget.onTap == null && widget.onLongPress == null)) {
      return;
    }
    _pressed = true;
    _animateTo(widget.pressedScale, spring: false);
  }

  void _handleRelease() {
    if (!_pressed) return;
    _pressed = false;
    _animateTo(1.0, spring: true);
  }

  @override
  Widget build(BuildContext context) {
    final interactive =
        widget.enabled && (widget.onTap != null || widget.onLongPress != null);
    return GestureDetector(
      behavior: widget.hitTestBehavior,
      onTapDown: interactive ? _handleTapDown : null,
      onTapUp: interactive ? (_) => _handleRelease() : null,
      onTapCancel: interactive ? _handleRelease : null,
      onTap: interactive ? widget.onTap : null,
      onLongPress: interactive ? widget.onLongPress : null,
      child: AnimatedBuilder(
        animation: _controller,
        builder: (context, child) {
          final scale = AppMotion.isReduced(context)
              ? 1.0
              : _controller.value.clamp(0.75, 1.12);
          return Transform.scale(scale: scale, child: child);
        },
        child: widget.child,
      ),
    );
  }
}
