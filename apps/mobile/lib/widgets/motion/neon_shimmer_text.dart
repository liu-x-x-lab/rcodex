import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';

/// 思考链「光学微光流」文字包装器（UI 标尺：15° 倾角渐变带、1900ms 周期、5 段 Stops）：
/// - [active] 为 true 且未处于降级态时，使用 [RepaintBoundary] + [ShaderMask] 匀速扫过；
/// - 极简 / 减弱动态下直接渲染静态 `shimmerBase`；
/// - 流式输出期间独立重绘，不触发外层消息列表布局重排。
class NeonShimmerText extends StatefulWidget {
  const NeonShimmerText({
    super.key,
    required this.text,
    this.style,
    this.active = true,
    this.maxLines,
    this.overflow,
  });

  final String text;
  final TextStyle? style;
  final bool active;
  final int? maxLines;
  final TextOverflow? overflow;

  @override
  State<NeonShimmerText> createState() => _NeonShimmerTextState();
}

class _NeonShimmerTextState extends State<NeonShimmerText>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: AppMotion.shimmerDuration,
  );

  @override
  void initState() {
    super.initState();
  }

  @override
  void didUpdateWidget(covariant NeonShimmerText oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active != widget.active) {
      _syncLoop();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncLoop();
  }

  void _syncLoop() {
    final shouldRun = widget.active && AppMotion.shouldRunAmbientLoop(context);
    if (shouldRun) {
      if (!_controller.isAnimating) {
        _controller.repeat();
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
    final motion = context.appThemeTokens.motion;
    final baseColor = widget.style?.color ?? motion.shimmerBase;
    final textWidget = Text(
      widget.text,
      maxLines: widget.maxLines,
      overflow: widget.overflow,
      style: widget.style?.copyWith(color: baseColor) ??
          TextStyle(color: baseColor),
    );
    if (!widget.active || AppMotion.isReduced(context)) {
      return textWidget;
    }

    final highlightColor = motion.shimmerHighlight;

    return RepaintBoundary(
      child: AnimatedBuilder(
        animation: _controller,
        builder: (context, child) {
          final slide = _controller.value * 2.6 - 0.8;
          return ShaderMask(
            blendMode: BlendMode.srcIn,
            shaderCallback: (bounds) {
              return LinearGradient(
                begin: Alignment(slide - 0.55, -0.15),
                end: Alignment(slide + 0.55, 0.15),
                colors: <Color>[
                  baseColor,
                  baseColor,
                  highlightColor,
                  baseColor,
                  baseColor,
                ],
                stops: const [0.0, 0.35, 0.50, 0.65, 1.0],
              ).createShader(bounds);
            },
            child: child!,
          );
        },
        child: textWidget,
      ),
    );
  }
}

/// 思考态 3 点波浪脉冲（UI 标尺：3 颗 3.5dp 圆点、间距 3dp、相位差 140ms、纵移 ±2.5dp、周期 1200ms）。
class NeonThreeDotPulse extends StatefulWidget {
  const NeonThreeDotPulse({
    super.key,
    this.color,
    this.dotSize = 3.5,
  });

  final Color? color;
  final double dotSize;

  @override
  State<NeonThreeDotPulse> createState() => _NeonThreeDotPulseState();
}

class _NeonThreeDotPulseState extends State<NeonThreeDotPulse>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: AppMotion.threeDotDuration,
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!AppMotion.shouldRunAmbientLoop(context)) {
      _controller.stop();
    } else if (!_controller.isAnimating) {
      _controller.repeat();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final dotColor = widget.color ?? context.appThemeTokens.motion.opticalAccent;
    if (AppMotion.isReduced(context)) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: List.generate(
          3,
          (i) => Padding(
            padding: EdgeInsets.only(right: i < 2 ? 3.0 : 0),
            child: Container(
              width: widget.dotSize,
              height: widget.dotSize,
              decoration: BoxDecoration(
                color: dotColor,
                shape: BoxShape.circle,
              ),
            ),
          ),
        ),
      );
    }

    return SizedBox(
      height: widget.dotSize + 6.0,
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, _) {
            return Row(
              mainAxisSize: MainAxisSize.min,
              children: List.generate(3, (index) {
                // 相位差 140ms / 1200ms ≈ 0.1167 cycle
                final phase =
                    (_controller.value - index * (140 / 1200)) * math.pi * 2;
                final wave = (math.sin(phase) + 1) / 2;
                final dy = (0.5 - wave) * 5.0; // ±2.5dp
                final alpha = 0.35 + 0.65 * wave;
                return Padding(
                  padding: EdgeInsets.only(right: index < 2 ? 3.0 : 0),
                  child: Transform.translate(
                    offset: Offset(0, dy),
                    child: Container(
                      width: widget.dotSize,
                      height: widget.dotSize,
                      decoration: BoxDecoration(
                        color: dotColor.withValues(alpha: alpha),
                        shape: BoxShape.circle,
                      ),
                    ),
                  ),
                );
              }),
            );
          },
        ),
      ),
    );
  }
}

/// 可随时反向打断（Interruptible）的弹簧手风琴展开容器。
class SpringAccordion extends StatefulWidget {
  const SpringAccordion({
    super.key,
    required this.expanded,
    required this.child,
  });

  final bool expanded;
  final Widget child;

  @override
  State<SpringAccordion> createState() => _SpringAccordionState();
}

class _SpringAccordionState extends State<SpringAccordion>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: AppMotion.snappyDuration,
    value: widget.expanded ? 1.0 : 0.0,
  );

  @override
  void didUpdateWidget(covariant SpringAccordion oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.expanded != widget.expanded) {
      final duration = AppMotion.resolveCrossFade(
        context,
        normal: AppMotion.snappyDuration,
      );
      _controller.duration = duration;
      if (duration == Duration.zero) {
        _controller.value = widget.expanded ? 1.0 : 0.0;
      } else if (widget.expanded) {
        _controller.forward();
      } else {
        _controller.reverse();
      }
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final curved = CurvedAnimation(
      parent: _controller,
      curve: AppMotion.snappyCurve,
      reverseCurve: AppMotion.exitCurve,
    );
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, child) {
        if (_controller.isDismissed) {
          return const SizedBox.shrink();
        }
        return ClipRect(
          child: Align(
            alignment: Alignment.topLeft,
            heightFactor: curved.value.clamp(0.0, 1.0),
            child: Opacity(
              opacity: curved.value.clamp(0.0, 1.0),
              child: child,
            ),
          ),
        );
      },
      child: widget.child,
    );
  }
}
