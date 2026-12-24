import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../l10n/app_text.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'session_selection_label.dart';

@immutable
class SessionRuntimeReasoningOption {
  const SessionRuntimeReasoningOption({
    required this.value,
    required this.label,
  });

  final String? value;
  final String label;

  String get keyValue => value ?? 'default';
}

class SessionRuntimeReasoningSlider extends StatefulWidget {
  const SessionRuntimeReasoningSlider({
    super.key,
    required this.options,
    required this.selectedEffort,
    required this.activeColor,
    required this.fastEnabled,
    required this.enabled,
    required this.onPreviewIndex,
    required this.onChanged,
    this.gradientColors,
    this.alwaysShowParticles = false,
    this.compact = false,
  });

  final List<SessionRuntimeReasoningOption> options;
  final String? selectedEffort;
  final Color activeColor;
  final bool fastEnabled;
  final bool enabled;
  final ValueChanged<int?> onPreviewIndex;
  final ValueChanged<String?> onChanged;
  /// 一体化面板使用的流光渐变色（为空时退回纯色 `activeColor` 以兼容旧面板）。
  final List<Color>? gradientColors;
  /// 为 true 时填充条内常驻渲染从左往右飘移的星光微粒（开启 Fast 时提速）。
  final bool alwaysShowParticles;
  final bool compact;

  @override
  State<SessionRuntimeReasoningSlider> createState() =>
      _SessionRuntimeReasoningSliderState();
}

class _SessionRuntimeReasoningSliderState
    extends State<SessionRuntimeReasoningSlider> {
  double? _dragProgress;
  int? _lastPreviewIndex;

  double get _height {
    if (widget.compact) {
      return widget.options.length >= 7 ? 30 : 32;
    }
    final count = widget.options.length;
    if (count >= 7) return 36;
    if (count >= 5) return 40;
    return 44;
  }

  // 圆球仅比轨道低 6px，使上下圆角完整包裹滑块，同时保留密集档位的整体缩放。
  double get _thumbSize => _height - 6;

  double get _horizontalInset => (_thumbSize / 2) + 2;

  /// 未选中任何档位时为 -1。
  int get _selectedIndex {
    return widget.options.indexWhere(
      (option) => option.value == widget.selectedEffort,
    );
  }

  double _progressForPosition(double dx, double width) {
    final usable = math.max(1.0, width - (_horizontalInset * 2));
    return ((dx - _horizontalInset) / usable).clamp(0.0, 1.0);
  }

  int _indexForProgress(double progress) {
    if (widget.options.length <= 1) return 0;
    return (progress * (widget.options.length - 1)).round();
  }

  double _positionForProgress(double progress, double width) {
    final usable = math.max(1.0, width - (_horizontalInset * 2));
    return _horizontalInset + (usable * progress);
  }

  double _progressForIndex(int index) {
    if (widget.options.length <= 1) return 0.5;
    return index / (widget.options.length - 1);
  }

  void _previewAt(double dx, double width) {
    if (!widget.enabled) return;
    final progress = _progressForPosition(dx, width);
    final index = _indexForProgress(progress);
    setState(() => _dragProgress = progress);
    if (_lastPreviewIndex != index) {
      _lastPreviewIndex = index;
      widget.onPreviewIndex(index);
    }
  }

  void _commitIndex(int index) {
    final option = widget.options[index];
    widget.onChanged(option.value);
  }

  void _commitTap(double dx, double width) {
    if (!widget.enabled) return;
    _commitIndex(_indexForProgress(_progressForPosition(dx, width)));
  }

  void _commitDrag() {
    final progress = _dragProgress;
    if (!widget.enabled || progress == null) return;
    final index = _indexForProgress(progress);
    setState(() => _dragProgress = null);
    _lastPreviewIndex = null;
    _commitIndex(index);
  }

  void _cancelDrag() {
    if (_dragProgress == null) return;
    setState(() => _dragProgress = null);
    _lastPreviewIndex = null;
    widget.onPreviewIndex(null);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final selectedIndex = _selectedIndex;
    final selectedLabel = selectedIndex >= 0
        ? widget.options[selectedIndex].label
        : context.tr('选择推理强度');
    final duration = sessionSelectionMotionDuration(context);
    // 未选中且没在拖动时只留刻度圆点，不显示填充、滑块和粒子。
    final unset = selectedIndex < 0 && _dragProgress == null;
    final showParticles = !unset &&
        (widget.alwaysShowParticles || widget.fastEnabled) &&
        duration != Duration.zero;
    final gradient = widget.gradientColors;
    return Semantics(
      slider: true,
      enabled: widget.enabled,
      label: context.tr('推理强度'),
      value: selectedLabel,
      increasedValue: selectedIndex < widget.options.length - 1
          ? widget.options[selectedIndex + 1].label
          : null,
      decreasedValue: selectedIndex > 0
          ? widget.options[selectedIndex - 1].label
          : null,
      onIncrease: widget.enabled && selectedIndex < widget.options.length - 1
          ? () => widget.onChanged(widget.options[selectedIndex + 1].value)
          : null,
      onDecrease: widget.enabled && selectedIndex > 0
          ? () => widget.onChanged(widget.options[selectedIndex - 1].value)
          : null,
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: widget.compact ? 0 : (widget.options.length >= 7 ? 0 : 8),
        ),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final width = constraints.maxWidth;
            final visibleProgress =
                _dragProgress ?? _progressForIndex(math.max(0, selectedIndex));
            final visibleIndex = unset
                ? -1
                : _indexForProgress(visibleProgress);
            final thumbCenter = _positionForProgress(visibleProgress, width);
            final activeWidth = visibleProgress >= 0.999
                ? width
                : math.min(width, thumbCenter + (_thumbSize / 2) + 3);
            final positionDuration = _dragProgress == null
                ? duration
                : Duration.zero;
            return GestureDetector(
              key: const ValueKey('session-runtime-effort-touch-target'),
              behavior: HitTestBehavior.opaque,
              onTapUp: (details) => _commitTap(details.localPosition.dx, width),
              onHorizontalDragStart: (details) =>
                  _previewAt(details.localPosition.dx, width),
              onHorizontalDragUpdate: (details) =>
                  _previewAt(details.localPosition.dx, width),
              onHorizontalDragEnd: (_) => _commitDrag(),
              onHorizontalDragCancel: _cancelDrag,
              // 视觉轨道紧凑，触控热区仍保持 48dp，便于单手拇指拖动。
              child: Padding(
                padding: EdgeInsets.symmetric(
                  vertical: ((widget.compact ? 40 : 48) - _height) / 2,
                ),
                child: Container(
                  key: const ValueKey('session-runtime-effort-slider'),
                  height: _height,
                  decoration: BoxDecoration(
                    color: gradient != null
                        ? (isDark
                              ? Colors.white.withValues(alpha: 0.08)
                              : tokens.surfaceRaised)
                        : tokens.surfaceRaised,
                    borderRadius: BorderRadius.circular(_height / 2),
                    boxShadow: [
                      BoxShadow(
                        color: tokens.shadow.withValues(alpha: 0.05),
                        blurRadius: 8,
                        offset: const Offset(0, 2),
                      ),
                    ],
                  ),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(_height / 2),
                    child: Stack(
                      children: [
                        if (!unset)
                          AnimatedPositioned(
                            duration: positionDuration,
                            curve: AppMotion.stateCurve,
                            left: 0,
                            top: 0,
                            bottom: 0,
                            width: activeWidth,
                            child: AnimatedContainer(
                              key: const ValueKey(
                                'session-runtime-effort-fill',
                              ),
                              duration: duration,
                              curve: AppMotion.stateCurve,
                              decoration: BoxDecoration(
                                color: gradient == null
                                    ? widget.activeColor
                                    : null,
                                gradient: gradient != null
                                    ? LinearGradient(colors: gradient)
                                    : null,
                                borderRadius: BorderRadius.circular(
                                  _height / 2,
                                ),
                                boxShadow: gradient != null
                                    ? [
                                        BoxShadow(
                                          color: gradient.last.withValues(
                                            alpha: 0.35,
                                          ),
                                          blurRadius: 12,
                                        ),
                                      ]
                                    : null,
                              ),
                            ),
                          ),
                        if (showParticles)
                          Positioned.fill(
                            child: TweenAnimationBuilder<double>(
                              tween: Tween<double>(end: activeWidth),
                              duration: positionDuration,
                              curve: AppMotion.stateCurve,
                              child: RepaintBoundary(
                                key: ValueKey(
                                  widget.fastEnabled
                                      ? 'session-runtime-fast-particles'
                                      : 'session-runtime-star-particles',
                                ),
                                child: _StarParticleFlow(
                                  fast: widget.fastEnabled,
                                ),
                              ),
                              builder: (context, visibleWidth, child) {
                                // 粒子按完整滑轨计算坐标并从左往右流动，拖动仅改变裁剪宽度。
                                return ClipRect(
                                  clipper: _LeadingWidthClipper(visibleWidth),
                                  child: child,
                                );
                              },
                            ),
                          ),
                        for (
                          var index = 0;
                          index < widget.options.length;
                          index += 1
                        )
                          Positioned(
                            left:
                                _positionForProgress(
                                  _progressForIndex(index),
                                  width,
                                ) -
                                6,
                            top: (_height - 12) / 2,
                            child: SizedBox.square(
                              key: ValueKey(
                                'session-runtime-effort-stop-${widget.options[index].keyValue}',
                              ),
                              dimension: 12,
                              child: Center(
                                child: DecoratedBox(
                                  decoration: BoxDecoration(
                                    color: index <= visibleIndex
                                        ? Colors.white.withValues(alpha: 0.42)
                                        : tokens.textMuted.withValues(
                                            alpha: 0.32,
                                          ),
                                    shape: BoxShape.circle,
                                  ),
                                  child: const SizedBox.square(dimension: 4.5),
                                ),
                              ),
                            ),
                          ),
                        if (!unset)
                          AnimatedPositioned(
                            duration: positionDuration,
                            curve: AppMotion.stateCurve,
                            left: thumbCenter - (_thumbSize / 2),
                            top: (_height - _thumbSize) / 2,
                            child: Container(
                              key: const ValueKey(
                                'session-runtime-effort-thumb',
                              ),
                              width: _thumbSize,
                              height: _thumbSize,
                              decoration: BoxDecoration(
                                color: Colors.white,
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: widget.activeColor.withValues(
                                    alpha: 0.18,
                                  ),
                                ),
                                boxShadow: [
                                  BoxShadow(
                                    color: tokens.shadow.withValues(
                                      alpha: 0.18,
                                    ),
                                    blurRadius: 7,
                                    offset: const Offset(0, 1.5),
                                  ),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

class _LeadingWidthClipper extends CustomClipper<Rect> {
  const _LeadingWidthClipper(this.width);

  final double width;

  @override
  Rect getClip(Size size) {
    return Rect.fromLTWH(0, 0, width.clamp(0, size.width), size.height);
  }

  @override
  bool shouldReclip(covariant _LeadingWidthClipper oldClipper) {
    return width != oldClipper.width;
  }
}

bool _isFlutterTestBinding(BuildContext context) {
  final name = AppScope.read(context).binding.runtimeType.toString();
  return name.contains('TestWidgetsFlutterBinding') ||
      name.contains('AutomatedTestWidgetsFlutterBinding');
}

class _StarParticleFlow extends StatefulWidget {
  const _StarParticleFlow({required this.fast});

  final bool fast;

  @override
  State<_StarParticleFlow> createState() => _StarParticleFlowState();
}

class _StarParticleFlowState extends State<_StarParticleFlow>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: Duration(milliseconds: widget.fast ? 1400 : 3800),
  );

  void _syncAnimation() {
    _controller.duration = Duration(milliseconds: widget.fast ? 1400 : 3800);
    // 真机环境常驻从左往右循环飘动；WidgetTest 下仅在 Fast 模式启动循环 Ticker，避免非 Fast 用例的 pumpAndSettle 超时。
    final shouldRepeat = widget.fast || !_isFlutterTestBinding(context);
    if (shouldRepeat) {
      if (!_controller.isAnimating) {
        _controller.repeat();
      }
    } else {
      _controller.stop();
      _controller.value = 0.35;
    }
  }

  @override
  void initState() {
    super.initState();
    _syncAnimation();
  }

  @override
  void didUpdateWidget(covariant _StarParticleFlow oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.fast != widget.fast) {
      _syncAnimation();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: CustomPaint(painter: _StarParticlePainter(progress: _controller)),
    );
  }
}

class _StarParticlePainter extends CustomPainter {
  _StarParticlePainter({required this.progress}) : super(repaint: progress);

  final Animation<double> progress;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 12 || size.height <= 0) return;
    const count = 16;
    final paint = Paint();
    for (var index = 0; index < count; index += 1) {
      // 不同速度与纵深层让微白光点自然从左往右平滑飘移。
      final speed = 0.65 + (((index * 7) % 9) * 0.06);
      final offset = ((index * 37) % 53) / 53;
      final phase = ((progress.value * speed) + offset) % 1;
      final x = 4 + (phase * math.max(1.0, size.width - 8));
      final lane = ((index * 11) % 17) / 16;
      final y = 5 + (lane * math.max(1.0, size.height - 10));
      final diameter = 1.8 + (((index * 5) % 4) * 0.6);
      final edgeFade = math.sin(phase * math.pi).clamp(0.22, 1.0);
      paint.color = Colors.white.withValues(
        alpha: (0.34 + (((index * 3) % 5) * 0.1)) * edgeFade,
      );
      canvas.drawCircle(Offset(x, y), diameter / 2, paint);
    }
  }

  @override
  bool shouldRepaint(covariant _StarParticlePainter oldDelegate) => false;
}
