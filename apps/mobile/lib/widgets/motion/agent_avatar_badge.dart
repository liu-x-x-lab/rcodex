import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import '../../di/app_scope.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';

/// 小助手拟人状态机。
enum AgentPresenceState { idle, pinged, working, success, error }

/// 包裹任意头像组件（如 [TaskBotAvatar]）的拟人状态环（UI 标尺：同心圆角矩形 RRect）：
/// - 内间隙 `gap`：2.0dp（`size <= 32` 时 1.5dp）；描边 `strokeWidth`：2.0dp（`size <= 32` 时 1.75dp）；
/// - 外环圆角：`outerRadius = size * 0.28 + gap + strokeWidth / 2`，严禁套正圆导致四角空隙不均；
/// - [working]：5 色 `SweepGradient` 沿同心 RRect 匀速旋转（2200ms），`≥3` 并发自动关闭模糊光晕。
class AgentAvatarBadge extends StatefulWidget {
  const AgentAvatarBadge({
    super.key,
    required this.child,
    required this.size,
    this.state = AgentPresenceState.idle,
    this.showIdleDot = false,
    this.cutoutColor,
    this.pingTrigger = 0,
  });

  final Widget child;
  final double size;
  final AgentPresenceState state;
  final bool showIdleDot;
  final Color? cutoutColor;
  final int pingTrigger;

  @override
  State<AgentAvatarBadge> createState() => _AgentAvatarBadgeState();
}

class _AgentAvatarBadgeState extends State<AgentAvatarBadge>
    with TickerProviderStateMixin {
  static final ValueNotifier<int> _activeWorkingCount = ValueNotifier<int>(0);

  late final AnimationController _ambientController = AnimationController(
    vsync: this,
    duration: AppMotion.ambientDuration,
  );
  late final AnimationController _pulseController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 360),
  );

  bool _countedAsWorking = false;
  bool _showSuccessBurst = false;
  Timer? _successTimer;

  late final _binding = AppScope.read(context).binding;
  @override
  void initState() {
    super.initState();
    _updateWorkingCount(widget.state == AgentPresenceState.working);
  }

  @override
  void didUpdateWidget(covariant AgentAvatarBadge oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state != widget.state ||
        oldWidget.pingTrigger != widget.pingTrigger) {
      _syncState(
        stateChanged: oldWidget.state != widget.state,
        pingedAgain: oldWidget.pingTrigger != widget.pingTrigger,
      );
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncAmbientLoop();
  }

  void _updateWorkingCount(bool working) {
    if (working == _countedAsWorking) return;
    _countedAsWorking = working;
    final delta = working ? 1 : -1;
    void apply() {
      _activeWorkingCount.value = (_activeWorkingCount.value + delta).clamp(
        0,
        999,
      );
    }

    if (_binding.schedulerPhase == SchedulerPhase.persistentCallbacks) {
      _binding.addPostFrameCallback((_) => apply());
    } else {
      scheduleMicrotask(apply);
    }
  }

  void _syncAmbientLoop() {
    final shouldSpin =
        widget.state == AgentPresenceState.working &&
        AppMotion.shouldRunAmbientLoop(context);
    if (shouldSpin) {
      if (!_ambientController.isAnimating) {
        _ambientController.repeat();
      }
    } else {
      _ambientController.stop();
    }
  }

  void _syncState({
    bool stateChanged = false,
    bool pingedAgain = false,
  }) {
    _updateWorkingCount(widget.state == AgentPresenceState.working);

    if ((stateChanged && widget.state == AgentPresenceState.pinged) ||
        (pingedAgain && widget.state == AgentPresenceState.pinged)) {
      _pulseController
        ..duration = const Duration(milliseconds: 360)
        ..forward(from: 0);
    } else if (stateChanged && widget.state == AgentPresenceState.error) {
      _pulseController
        ..duration = const Duration(milliseconds: 300)
        ..forward(from: 0);
    } else if (stateChanged && widget.state == AgentPresenceState.success) {
      _showSuccessBurst = true;
      _pulseController
        ..duration = const Duration(milliseconds: 280)
        ..forward(from: 0);
      _successTimer?.cancel();
      _successTimer = Timer(const Duration(milliseconds: 1500), () {
        if (mounted) {
          setState(() => _showSuccessBurst = false);
        }
      });
    } else if (widget.state != AgentPresenceState.success) {
      _successTimer?.cancel();
      _showSuccessBurst = false;
    }

    if (mounted) {
      _syncAmbientLoop();
    }
  }

  @override
  void dispose() {
    _successTimer?.cancel();
    _updateWorkingCount(false);
    _ambientController.dispose();
    _pulseController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final motion = tokens.motion;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final reduced = AppMotion.isReduced(context);
    final cutout = widget.cutoutColor ?? tokens.surface;

    final gap = widget.size <= 32 ? 1.5 : 2.0;
    final strokeWidth = reduced
        ? 1.75
        : (widget.size <= 32 ? 1.75 : 2.0);
    final totalSize = widget.size + (gap + strokeWidth) * 2;
    final outerRadius = widget.size * 0.28 + gap + strokeWidth / 2;

    Widget content = widget.child;

    if (!reduced) {
      content = AnimatedBuilder(
        animation: _pulseController,
        builder: (context, child) {
          final t = _pulseController.value;
          if (widget.state == AgentPresenceState.pinged &&
              _pulseController.isAnimating) {
            // 对齐 UI pingSquash 关键帧：0% -> 18% -> 52% -> 78% -> 100%
            double scaleX = 1.0;
            double scaleY = 1.0;
            double dy = 0.0;
            double angle = 0.0;
            if (t < 0.18) {
              final p = Curves.easeOut.transform(t / 0.18);
              scaleX = 1.0 + 0.07 * p;
              scaleY = 1.0 - 0.09 * p;
              dy = 1.0 * p;
            } else if (t < 0.52) {
              final p = AppMotion.bouncyCurve.transform(
                ((t - 0.18) / 0.34).clamp(0.0, 1.0),
              );
              scaleX = 1.07 - 0.10 * p;
              scaleY = 0.91 + 0.13 * p;
              dy = 1.0 - 6.0 * p;
              angle = -0.07 * p; // ~ -4°
            } else if (t < 0.78) {
              final p = ((t - 0.52) / 0.26).clamp(0.0, 1.0);
              scaleX = 0.97 + 0.04 * p;
              scaleY = 1.04 - 0.05 * p;
              dy = -5.0 * (1.0 - p);
              angle = -0.07 + 0.105 * p; // -> +2°
            } else {
              final p = Curves.easeOut.transform(
                ((t - 0.78) / 0.22).clamp(0.0, 1.0),
              );
              scaleX = 1.01 - 0.01 * p;
              scaleY = 0.99 + 0.01 * p;
              angle = 0.035 * (1.0 - p);
            }
            return Transform.translate(
              offset: Offset(0, dy),
              child: Transform.rotate(
                angle: angle,
                child: Transform.scale(
                  scaleX: scaleX,
                  scaleY: scaleY,
                  child: child,
                ),
              ),
            );
          }

          if (widget.state == AgentPresenceState.error &&
              _pulseController.isAnimating) {
            final decay = 1.0 - t;
            final dx = math.sin(t * math.pi * 5) * 5.0 * decay;
            return Transform.translate(offset: Offset(dx, 0), child: child);
          }

          if (widget.state == AgentPresenceState.success &&
              _pulseController.isAnimating) {
            final bounce = 1.0 + 0.06 * math.sin(t * math.pi);
            return Transform.scale(scale: bounce, child: child);
          }
          return child!;
        },
        child: content,
      );
    }

    final dotSize = widget.size <= 32 ? 8.0 : 10.0;
    final idleDotSize = widget.size <= 24 ? 6.0 : 7.0;

    return SizedBox(
      width: totalSize,
      height: totalSize,
      child: Stack(
        clipBehavior: Clip.none,
        alignment: Alignment.center,
        children: [
          if (widget.state == AgentPresenceState.working)
            RepaintBoundary(
              child: ValueListenableBuilder<int>(
                valueListenable: _activeWorkingCount,
                builder: (context, activeCount, _) {
                  // ≥3 个并发 Working 自动关闭外层 MaskFilter.blur 保帧率
                  final glowBlur = (reduced || activeCount >= 3)
                      ? 0.0
                      : (isDark ? 6.0 : 4.5);
                  return AnimatedBuilder(
                    animation: _ambientController,
                    builder: (context, _) {
                      return CustomPaint(
                        size: Size.square(totalSize),
                        painter: _ConcentricRRectRingPainter(
                          progress: reduced ? 0.0 : _ambientController.value,
                          outerRadius: outerRadius,
                          strokeWidth: strokeWidth,
                          glowColor: motion.opticalGlow,
                          glowBlur: glowBlur,
                          gradientColors: reduced
                              ? <Color>[
                                  motion.opticalAccent,
                                  motion.opticalAccent,
                                ]
                              : <Color>[
                                  motion.opticalAccent,
                                  motion.opticalAccentBright,
                                  motion.opticalAccentTail,
                                  motion.opticalAccent.withValues(alpha: 0.18),
                                  motion.opticalAccent,
                                ],
                          gradientStops: reduced
                              ? null
                              : const [0.0, 0.28, 0.56, 0.80, 1.0],
                        ),
                      );
                    },
                  );
                },
              ),
            )
          else if (widget.state == AgentPresenceState.pinged &&
              !reduced &&
              _pulseController.isAnimating)
            RepaintBoundary(
              child: AnimatedBuilder(
                animation: _pulseController,
                builder: (context, _) {
                  final alpha = (0.9 - 0.55 * _pulseController.value).clamp(
                    0.0,
                    1.0,
                  );
                  return CustomPaint(
                    size: Size.square(totalSize),
                    painter: _ConcentricRRectRingPainter(
                      progress: 0.0,
                      outerRadius: outerRadius,
                      strokeWidth: strokeWidth,
                      glowColor: motion.opticalGlow.withValues(alpha: alpha * 0.5),
                      glowBlur: isDark ? 5.0 : 3.5,
                      gradientColors: <Color>[
                        motion.opticalAccent.withValues(alpha: alpha),
                        motion.opticalAccentBright.withValues(alpha: alpha),
                      ],
                    ),
                  );
                },
              ),
            )
          else if (widget.state == AgentPresenceState.error)
            RepaintBoundary(
              child: AnimatedBuilder(
                animation: _pulseController,
                builder: (context, _) {
                  final blink = reduced
                      ? 1.0
                      : (0.45 +
                            0.55 *
                                math.sin(_pulseController.value * math.pi * 4)
                                    .abs());
                  return CustomPaint(
                    size: Size.square(totalSize),
                    painter: _ConcentricRRectRingPainter(
                      progress: 0.0,
                      outerRadius: outerRadius,
                      strokeWidth: strokeWidth,
                      glowColor: motion.ringDangerGlow.withValues(
                        alpha: blink,
                      ),
                      glowBlur: reduced ? 0.0 : (isDark ? 6.0 : 4.5),
                      gradientColors: <Color>[
                        motion.ringDanger.withValues(alpha: blink),
                        motion.ringDanger.withValues(alpha: blink),
                      ],
                    ),
                  );
                },
              ),
            )
          else if (widget.state == AgentPresenceState.success &&
              (_showSuccessBurst || reduced))
            RepaintBoundary(
              child: AnimatedBuilder(
                animation: _pulseController,
                builder: (context, _) {
                  final t = _pulseController.value;
                  final scale = reduced ? 1.0 : (1.04 - 0.08 * t);
                  final alpha = reduced ? 0.95 : (1.0 - 0.25 * t);
                  return Transform.scale(
                    scale: scale,
                    child: CustomPaint(
                      size: Size.square(totalSize),
                      painter: _ConcentricRRectRingPainter(
                        progress: 0.0,
                        outerRadius: outerRadius,
                        strokeWidth: strokeWidth,
                        glowColor: motion.ringSuccessGlow,
                        glowBlur: reduced ? 0.0 : 5.0,
                        gradientColors: <Color>[
                          motion.ringSuccess.withValues(alpha: alpha),
                          motion.ringSuccess.withValues(alpha: alpha),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
          SizedBox.square(dimension: widget.size, child: content),
          if (widget.state == AgentPresenceState.success)
            Positioned(
              right: 0,
              bottom: 0,
              child: Container(
                width: dotSize,
                height: dotSize,
                decoration: BoxDecoration(
                  color: motion.ringSuccess,
                  shape: BoxShape.circle,
                  border: Border.all(color: cutout, width: 1.5),
                ),
              ),
            )
          else if (widget.state == AgentPresenceState.error)
            Positioned(
              right: 0,
              top: 0,
              child: Container(
                width: dotSize,
                height: dotSize,
                decoration: BoxDecoration(
                  color: motion.ringDanger,
                  shape: BoxShape.circle,
                  border: Border.all(color: cutout, width: 1.5),
                ),
              ),
            )
          else if (widget.state == AgentPresenceState.idle && widget.showIdleDot)
            Positioned(
              right: 0,
              bottom: 0,
              child: Container(
                width: idleDotSize,
                height: idleDotSize,
                decoration: BoxDecoration(
                  color: motion.ringSuccess.withValues(alpha: 0.85),
                  shape: BoxShape.circle,
                  border: Border.all(color: cutout, width: 1.5),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _ConcentricRRectRingPainter extends CustomPainter {
  const _ConcentricRRectRingPainter({
    required this.progress,
    required this.outerRadius,
    required this.strokeWidth,
    required this.glowColor,
    required this.glowBlur,
    required this.gradientColors,
    this.gradientStops,
  });

  final double progress;
  final double outerRadius;
  final double strokeWidth;
  final Color glowColor;
  final double glowBlur;
  final List<Color> gradientColors;
  final List<double>? gradientStops;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final inset = strokeWidth / 2;
    final rrect = RRect.fromRectAndRadius(
      rect.deflate(inset),
      Radius.circular(outerRadius),
    );
    final angle = progress * math.pi * 2;

    if (glowBlur > 0 && glowColor.a > 0) {
      final glowPaint = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = strokeWidth + 1.4
        ..color = glowColor
        ..maskFilter = MaskFilter.blur(BlurStyle.normal, glowBlur);
      canvas.drawRRect(rrect, glowPaint);
    }

    final Paint ringPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth;

    if (gradientColors.length >= 2 &&
        gradientColors.first != gradientColors.last ||
        gradientStops != null) {
      final sweep = SweepGradient(
        startAngle: 0,
        endAngle: math.pi * 2,
        colors: gradientColors,
        stops: gradientStops,
        transform: GradientRotation(angle),
      );
      ringPaint.shader = sweep.createShader(rect);
    } else {
      ringPaint.color = gradientColors.first;
    }
    canvas.drawRRect(rrect, ringPaint);
  }

  @override
  bool shouldRepaint(covariant _ConcentricRRectRingPainter oldDelegate) {
    return oldDelegate.progress != progress ||
        oldDelegate.outerRadius != outerRadius ||
        oldDelegate.strokeWidth != strokeWidth ||
        oldDelegate.glowColor != glowColor ||
        oldDelegate.glowBlur != glowBlur ||
        oldDelegate.gradientColors.first != gradientColors.first;
  }
}
