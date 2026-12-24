import 'dart:async';

import 'package:flutter/material.dart';

import '../../theme/app_motion.dart';

/// 群消息与专家接力「错峰弹性入场」容器：
/// - 正常态：`translateY(+14 -> 0)` + `opacity(0 -> 1)` + `scale(0.96 -> 1.0)`，使用 [AppMotion.bouncyDuration]；
/// - 锚点对齐：左侧他人/小助手消息 `Alignment.bottomLeft`，右侧本人消息 `Alignment.bottomRight`，呈自然涌出感；
/// - 突发合并态（`fadeOnly == true`）或降级态：仅做 150ms 柔和淡入。
class StaggeredMessageEntrance extends StatefulWidget {
  const StaggeredMessageEntrance({
    super.key,
    required this.child,
    this.delay = Duration.zero,
    this.fadeOnly = false,
    this.scaleAlignment = Alignment.bottomLeft,
  });

  final Widget child;
  final Duration delay;
  final bool fadeOnly;
  final Alignment scaleAlignment;

  @override
  State<StaggeredMessageEntrance> createState() =>
      _StaggeredMessageEntranceState();
}

class _StaggeredMessageEntranceState extends State<StaggeredMessageEntrance>
    with SingleTickerProviderStateMixin {
  AnimationController? _controller;
  Timer? _delayTimer;
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_controller != null) return;
    final reduced = AppMotion.isReduced(context);
    final duration = reduced
        ? AppMotion.resolveCrossFade(context)
        : (widget.fadeOnly
              ? AppMotion.reducedCrossFade
              : AppMotion.bouncyDuration);
    final controller = AnimationController(vsync: this, duration: duration);
    _controller = controller;
    if (duration == Duration.zero) {
      controller.value = 1.0;
      _started = true;
      return;
    }
    final effectiveDelay = reduced ? Duration.zero : widget.delay;
    if (effectiveDelay == Duration.zero) {
      _started = true;
      controller.forward();
    } else {
      _delayTimer = Timer(effectiveDelay, () {
        if (!mounted) return;
        _started = true;
        controller.forward();
      });
    }
  }

  @override
  void dispose() {
    _delayTimer?.cancel();
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = _controller;
    if (controller == null) {
      return widget.child;
    }
    final reduced = AppMotion.isReduced(context);
    final useFadeOnly = reduced || widget.fadeOnly;

    return AnimatedBuilder(
      animation: controller,
      builder: (context, child) {
        final raw = controller.value;
        if (raw >= 1.0) {
          return child!;
        }
        final opacityCurve = Curves.easeOut.transform(raw.clamp(0.0, 1.0));
        if (useFadeOnly) {
          return Opacity(opacity: opacityCurve, child: child);
        }
        final moveCurve = AppMotion.bouncyCurve.transform(raw.clamp(0.0, 1.0));
        final dy = 14.0 * (1.0 - moveCurve);
        final scale = 0.96 + 0.04 * moveCurve;
        return Opacity(
          opacity: _started ? opacityCurve : 0.0,
          child: Transform.translate(
            offset: Offset(0, dy),
            child: Transform.scale(
              scale: scale,
              alignment: widget.scaleAlignment,
              child: child,
            ),
          ),
        );
      },
      child: widget.child,
    );
  }
}
