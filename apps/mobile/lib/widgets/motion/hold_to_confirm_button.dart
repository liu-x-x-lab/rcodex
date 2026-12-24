import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../utils/app_haptics.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_theme_tokens.dart';

/// 高危操作阻尼蓄力确认按钮（UI 标尺：高度 46dp、`StadiumBorder`）：
/// 1. Pending：底色 `dangerSoft` + `1.25dp dangerBorder` 呼吸，不外露内部蓄力时长；
/// 2. Charging（800ms）：微缩至 `0.97`，CustomPainter `PathMetric.extractPath` 沿胶囊周长
///    从顶部中点顺时针描绘 `2.5dp` 渐变进度环（`chargeRingStart -> chargeRingEnd`），50% 触发 `AppHaptics.tick()`；
/// 3. Confirmed：满圈 `dramatic` 回弹 `0.97 -> 1.03 -> 1.0`，切实心 `stopActionBg` + 白色执行中；
/// 4. Cancelled / Failed：中途松手 `snappy` 弹回 0% 并淡出提示；失败轻抖 ±5dp + `AppHaptics.warning()`。
class HoldToConfirmButton extends StatefulWidget {
  const HoldToConfirmButton({
    super.key,
    required this.label,
    required this.onConfirmed,
    this.icon = Icons.shield_outlined,
    this.duration = const Duration(milliseconds: 800),
    this.submitting = false,
    this.hasError = false,
    this.accentColor,
    this.cancelHint,
    this.minHeight = 46,
    this.expandWidth = false,
  });

  final String label;
  final Future<void> Function() onConfirmed;
  final IconData icon;
  final Duration duration;
  final bool submitting;
  final bool hasError;
  final Color? accentColor;
  final String? cancelHint;
  final double minHeight;
  final bool expandWidth;

  @override
  State<HoldToConfirmButton> createState() => _HoldToConfirmButtonState();
}

class _HoldToConfirmButtonState extends State<HoldToConfirmButton>
    with TickerProviderStateMixin {
  late final AnimationController _chargeController = AnimationController(
    vsync: this,
    duration: widget.duration,
  );
  late final AnimationController _ambientController = AnimationController(
    vsync: this,
    duration: AppMotion.ambientDuration,
  );
  late final AnimationController _releaseBounceController = AnimationController(
    vsync: this,
    duration: AppMotion.dramaticDuration,
  );
  late final AnimationController _errorShakeController = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 300),
  );

  bool _charging = false;
  bool _midHapticFired = false;
  bool _localSubmitting = false;
  bool _showCancelHint = false;
  Timer? _hintTimer;

  bool get _busy => widget.submitting || _localSubmitting;

  @override
  void initState() {
    super.initState();
    _chargeController.addListener(_onChargeTick);
    _chargeController.addStatusListener(_onChargeStatus);
  }

  @override
  void didUpdateWidget(covariant HoldToConfirmButton oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!oldWidget.hasError && widget.hasError) {
      _triggerErrorShake();
    }
    _syncAmbient();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncAmbient();
  }

  void _syncAmbient() {
    final shouldBreathe =
        !_busy && !_charging && AppMotion.shouldRunAmbientLoop(context);
    if (shouldBreathe) {
      if (!_ambientController.isAnimating) {
        _ambientController.repeat(reverse: true);
      }
    } else {
      _ambientController.stop();
    }
  }

  void _onChargeTick() {
    if (_charging && !_midHapticFired && _chargeController.value >= 0.5) {
      _midHapticFired = true;
      AppHaptics.tick();
    }
  }

  void _onChargeStatus(AnimationStatus status) {
    if (status == AnimationStatus.completed && _charging) {
      unawaited(_completeHold());
    }
  }

  Future<void> _completeHold() async {
    setState(() {
      _charging = false;
      _localSubmitting = true;
      _showCancelHint = false;
    });
    _hintTimer?.cancel();
    AppHaptics.action();
    if (!AppMotion.isReduced(context)) {
      _releaseBounceController.forward(from: 0);
    }
    try {
      await widget.onConfirmed();
    } catch (_) {
      if (mounted) {
        _triggerErrorShake();
      }
    } finally {
      if (mounted) {
        setState(() {
          _localSubmitting = false;
        });
        _chargeController.value = 0.0;
        _syncAmbient();
      }
    }
  }

  void _triggerErrorShake() {
    AppHaptics.warning();
    _chargeController.value = 0.0;
    if (!AppMotion.isReduced(context)) {
      _errorShakeController.forward(from: 0);
    }
  }

  void _handlePointerDown(PointerDownEvent _) {
    if (_busy || _charging) return;
    setState(() {
      _charging = true;
      _midHapticFired = false;
      _showCancelHint = false;
    });
    _hintTimer?.cancel();
    _syncAmbient();
    _chargeController.duration = widget.duration;
    _chargeController.forward(from: 0);
  }

  void _cancelCharge({bool showHint = true}) {
    if (!_charging) return;
    final wasPartial =
        _chargeController.value > 0.05 && _chargeController.value < 1.0;
    setState(() {
      _charging = false;
      _showCancelHint = showHint && wasPartial;
    });
    _chargeController.animateBack(
      0.0,
      duration: AppMotion.resolveCrossFade(
        context,
        normal: AppMotion.snappyDuration,
      ),
      curve: AppMotion.snappyCurve,
    );
    _syncAmbient();
    if (showHint && wasPartial) {
      _hintTimer?.cancel();
      _hintTimer = Timer(const Duration(milliseconds: 1600), () {
        if (mounted) {
          setState(() => _showCancelHint = false);
        }
      });
    }
  }

  @override
  void dispose() {
    _hintTimer?.cancel();
    _chargeController.removeListener(_onChargeTick);
    _chargeController.removeStatusListener(_onChargeStatus);
    _chargeController.dispose();
    _ambientController.dispose();
    _releaseBounceController.dispose();
    _errorShakeController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final motion = tokens.motion;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final reduced = AppMotion.isReduced(context);
    final hint = widget.cancelHint ?? context.tr('长按满圈即可确认');
    final pendingTextColor =
        isDark ? const Color(0xFFFCA5A5) : const Color(0xFFB91C1C);

    final buttonWidget = Listener(
      onPointerDown: _busy ? null : _handlePointerDown,
      onPointerUp: (_) => _cancelCharge(),
      onPointerCancel: (_) => _cancelCharge(showHint: false),
      child: AnimatedBuilder(
        animation: Listenable.merge([
          _chargeController,
          _ambientController,
          _releaseBounceController,
          _errorShakeController,
        ]),
        builder: (context, _) {
          final charge = Curves.easeInOut.transform(
            _chargeController.value.clamp(0.0, 1.0),
          );
          final double scale;
          if (reduced) {
            scale = 1.0;
          } else if (_charging) {
            scale = 0.97;
          } else if (_releaseBounceController.isAnimating) {
            scale =
                1.0 + 0.03 * math.sin(_releaseBounceController.value * math.pi);
          } else {
            scale = 1.0;
          }
          final dx = _errorShakeController.isAnimating
              ? math.sin(_errorShakeController.value * math.pi * 4) *
                    5.0 *
                    (1.0 - _errorShakeController.value)
              : 0.0;
          final borderAlpha = reduced
              ? 0.85
              : (0.55 + 0.45 * _ambientController.value);

          final bgColor = _busy
              ? motion.stopActionBg
              : tokens.dangerSoft;

          return Transform.translate(
            offset: Offset(dx, 0),
            child: Transform.scale(
              scale: scale,
              child: Semantics(
                button: true,
                enabled: !_busy,
                label: widget.label,
                child: CustomPaint(
                  foregroundPainter: _charging && charge > 0
                      ? _StadiumChargeRingPainter(
                          progress: charge,
                          startColor: motion.chargeRingStart,
                          endColor: motion.chargeRingEnd,
                          strokeWidth: 2.5,
                        )
                      : null,
                  child: ClipPath(
                    clipper: const ShapeBorderClipper(shape: StadiumBorder()),
                    child: Container(
                      constraints: BoxConstraints(
                        minHeight: widget.minHeight,
                        minWidth: widget.expandWidth ? double.infinity : 0,
                      ),
                      decoration: ShapeDecoration(
                        color: bgColor,
                        shape: StadiumBorder(
                          side: BorderSide(
                            color: _busy
                                ? motion.stopActionBg
                                : tokens.dangerBorder.withValues(
                                    alpha: borderAlpha,
                                  ),
                            width: 1.25,
                          ),
                        ),
                      ),
                      child: Stack(
                        alignment: Alignment.center,
                        children: [
                          if (_charging && charge > 0)
                            Positioned.fill(
                              child: Align(
                                alignment: Alignment.centerLeft,
                                child: FractionallySizedBox(
                                  widthFactor: charge,
                                  child: Container(
                                    decoration: BoxDecoration(
                                      gradient: LinearGradient(
                                        colors: [
                                          motion.ringDanger.withValues(
                                            alpha: 0.08 + 0.14 * charge,
                                          ),
                                          motion.chargeRingEnd.withValues(
                                            alpha: 0.24,
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 18,
                              vertical: 11,
                            ),
                            child: Row(
                              mainAxisSize: widget.expandWidth
                                  ? MainAxisSize.max
                                  : MainAxisSize.min,
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                if (_busy) ...[
                                  const SizedBox.square(
                                    dimension: 15,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                      color: Colors.white,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                ] else ...[
                                  Icon(
                                    widget.icon,
                                    size: 17,
                                    color: pendingTextColor,
                                  ),
                                  const SizedBox(width: 7),
                                ],
                                Flexible(
                                  child: Text(
                                    _busy
                                        ? context.tr('执行中…')
                                        : widget.label,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(context)
                                        .textTheme
                                        .labelLarge
                                        ?.copyWith(
                                          fontSize: 14,
                                          fontWeight: FontWeight.w600,
                                          color: _busy
                                              ? motion.stopActionFg
                                              : pendingTextColor,
                                        ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: widget.expandWidth
          ? CrossAxisAlignment.stretch
          : CrossAxisAlignment.start,
      children: [
        buttonWidget,
        AnimatedSize(
          duration: AppMotion.resolveCrossFade(
            context,
            normal: AppMotion.fast,
          ),
          curve: AppMotion.snappyCurve,
          child: _showCancelHint
              ? Padding(
                  padding: const EdgeInsets.only(top: 5, left: 6),
                  child: Text(
                    hint,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      fontSize: 11.5,
                      color: tokens.textMuted,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                )
              : const SizedBox.shrink(),
        ),
      ],
    );
  }
}

/// 沿胶囊外周从顶部中点顺时针描绘 `2.5dp` 渐变进度环。
class _StadiumChargeRingPainter extends CustomPainter {
  const _StadiumChargeRingPainter({
    required this.progress,
    required this.startColor,
    required this.endColor,
    required this.strokeWidth,
  });

  final double progress;
  final Color startColor;
  final Color endColor;
  final double strokeWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = (Offset.zero & size).deflate(strokeWidth / 2);
    final r = rect.height / 2;
    final w = rect.width;
    final h = rect.height;
    final topMidX = rect.center.dx;

    // 显式从顶部中点顺时针构建闭合胶囊路径，使进度环稳定从正上方起点顺时针包覆。
    final path = Path()
      ..moveTo(topMidX, rect.top)
      ..lineTo(rect.right - r, rect.top)
      ..arcToPoint(
        Offset(rect.right - r, rect.bottom),
        radius: Radius.circular(r),
        clockwise: true,
      )
      ..lineTo(rect.left + r, rect.bottom)
      ..arcToPoint(
        Offset(rect.left + r, rect.top),
        radius: Radius.circular(r),
        clockwise: true,
      )
      ..close();

    final metrics = path.computeMetrics().toList(growable: false);
    if (metrics.isEmpty || w <= 0 || h <= 0) return;
    final metric = metrics.first;
    final activePath = metric.extractPath(
      0,
      metric.length * progress.clamp(0.0, 1.0),
    );
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round
      ..shader = LinearGradient(
        colors: [startColor, endColor],
      ).createShader(rect);
    canvas.drawPath(activePath, paint);
  }

  @override
  bool shouldRepaint(covariant _StadiumChargeRingPainter oldDelegate) {
    return oldDelegate.progress != progress ||
        oldDelegate.startColor != startColor ||
        oldDelegate.endColor != endColor;
  }
}
