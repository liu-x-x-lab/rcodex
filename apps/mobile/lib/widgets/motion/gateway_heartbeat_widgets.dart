import 'package:flutter/material.dart';

import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';

/// Gateway 在线心跳绿点（UI 标尺：7dp 实心圆点 + 同心扩散光波 7dp -> 13dp, α 0.38 -> 0, 2400ms）：
/// - [pulsing] 为 true 且未开启降级态时，使用 [AppMotion.heartbeatDuration] 舒缓呼吸扩散；
/// - 独立包裹 [RepaintBoundary]，不影响侧栏其他元素。
class GatewayHeartbeatDot extends StatefulWidget {
  const GatewayHeartbeatDot({
    super.key,
    required this.color,
    this.pulsing = false,
    this.size = 7.0,
  });

  final Color color;
  final bool pulsing;
  final double size;

  @override
  State<GatewayHeartbeatDot> createState() => _GatewayHeartbeatDotState();
}

class _GatewayHeartbeatDotState extends State<GatewayHeartbeatDot>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: AppMotion.heartbeatDuration,
  );

  @override
  void initState() {
    super.initState();
  }

  @override
  void didUpdateWidget(covariant GatewayHeartbeatDot oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.pulsing != widget.pulsing) {
      _sync();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  void _sync() {
    final active = widget.pulsing && AppMotion.shouldRunAmbientLoop(context);
    if (active) {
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
    final reduced = AppMotion.isReduced(context);
    if (!widget.pulsing || reduced) {
      return Container(
        width: widget.size,
        height: widget.size,
        decoration: BoxDecoration(color: widget.color, shape: BoxShape.circle),
      );
    }

    return SizedBox.square(
      dimension: widget.size + 6,
      child: RepaintBoundary(
        child: AnimatedBuilder(
          animation: _controller,
          builder: (context, _) {
            // 0 -> 0.72 同心扩散至 13dp（scale ~1.86），0.72 -> 1.0 静默收尾
            final raw = _controller.value;
            final wave = Curves.easeOut.transform((raw / 0.72).clamp(0.0, 1.0));
            final rippleSize = widget.size + 6.0 * wave;
            final rippleAlpha = 0.38 * (1.0 - wave);
            return Stack(
              alignment: Alignment.center,
              children: [
                if (rippleAlpha > 0.01)
                  Container(
                    width: rippleSize,
                    height: rippleSize,
                    decoration: BoxDecoration(
                      color: widget.color.withValues(alpha: rippleAlpha),
                      shape: BoxShape.circle,
                    ),
                  ),
                Container(
                  width: widget.size,
                  height: widget.size,
                  decoration: BoxDecoration(
                    color: widget.color,
                    shape: BoxShape.circle,
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// 重连成功瞬间的 350ms、32dp 宽、20° 斜角高光带横扫层（严格裁切于连接胶囊本身）。
class GatewayReconnectSweep extends StatefulWidget {
  const GatewayReconnectSweep({
    super.key,
    required this.triggerCount,
    this.sweepColor,
    this.borderRadius = 999,
    required this.child,
  });

  final int triggerCount;
  final Color? sweepColor;
  final double borderRadius;
  final Widget child;

  @override
  State<GatewayReconnectSweep> createState() => _GatewayReconnectSweepState();
}

class _GatewayReconnectSweepState extends State<GatewayReconnectSweep>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 350),
  );

  @override
  void didUpdateWidget(covariant GatewayReconnectSweep oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.triggerCount != widget.triggerCount &&
        widget.triggerCount > 0 &&
        !AppMotion.isReduced(context)) {
      _controller.forward(from: 0);
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (AppMotion.isReduced(context)) {
      return widget.child;
    }

    final sweepColor =
        widget.sweepColor ?? context.appThemeTokens.motion.sweepLight;

    return ClipRRect(
      borderRadius: BorderRadius.circular(widget.borderRadius),
      child: Stack(
        alignment: Alignment.centerLeft,
        children: [
          widget.child,
          Positioned.fill(
            child: IgnorePointer(
              child: RepaintBoundary(
                child: AnimatedBuilder(
                  animation: _controller,
                  builder: (context, _) {
                    if (!_controller.isAnimating) {
                      return const SizedBox.shrink();
                    }
                    final t = Curves.easeOut.transform(_controller.value);
                    return LayoutBuilder(
                      builder: (context, constraints) {
                        final w = constraints.maxWidth.isFinite
                            ? constraints.maxWidth
                            : 140.0;
                        final left = -42.0 + (w + 74.0) * t;
                        return Stack(
                          clipBehavior: Clip.none,
                          children: [
                            Positioned(
                              left: left,
                              top: -6,
                              bottom: -6,
                              width: 32,
                              child: Transform(
                                alignment: Alignment.center,
                                transform: Matrix4.skewX(-0.349), // -20deg
                                child: DecoratedBox(
                                  decoration: BoxDecoration(
                                    gradient: LinearGradient(
                                      colors: [
                                        sweepColor.withValues(alpha: 0.0),
                                        sweepColor,
                                        sweepColor.withValues(alpha: 0.0),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ],
                        );
                      },
                    );
                  },
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
