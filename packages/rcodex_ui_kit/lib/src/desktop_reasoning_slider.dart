import 'package:flutter/material.dart';

import 'desktop_tokens.dart';

/// 推理强度档位标准标签（对齐 Console `model-picker-popover.tsx`）。
const Map<String, String> kDesktopEffortLabels = {
  '': '默认',
  'minimal': '极低',
  'low': 'Low',
  'medium': 'Medium',
  'high': 'High',
  'xhigh': 'Extra High',
  'ultra': 'Ultra',
  'max': 'Max',
};

const _ultraEfforts = {'xhigh', 'ultra', 'max'};

String? formatDesktopReasoningEffortLabel(String? effort) {
  final trimmed = (effort ?? '').trim();
  if (trimmed.isEmpty || trimmed.toLowerCase() == 'default') return null;
  return kDesktopEffortLabels[trimmed] ?? trimmed;
}

@immutable
final class DesktopReasoningOption {
  const DesktopReasoningOption({required this.value, required this.label});

  final String value;
  final String label;
}

/// 36px 蓝紫星光粒子流推理强度胶囊滑轨（CR-05 & CR-06 动效降级）：
/// - 支持点击档位与水平拖动；
/// - `xhigh / ultra / max` 切换极光紫红渐变；`fastEnabled` 将星光粒子流加速至 1.5s；
/// - 尊重 `MediaQuery.disableAnimationsOf(context)` 降级为静态渲染。
final class DesktopReasoningEffortSlider extends StatefulWidget {
  const DesktopReasoningEffortSlider({
    super.key,
    required this.options,
    required this.currentIndex,
    required this.onCommitIndex,
    this.fastEnabled = false,
    this.disabled = false,
    this.onTapWhenEmpty,
  });

  final List<DesktopReasoningOption> options;
  final int currentIndex;
  final ValueChanged<int> onCommitIndex;
  final bool fastEnabled;
  final bool disabled;
  final VoidCallback? onTapWhenEmpty;

  @override
  State<DesktopReasoningEffortSlider> createState() =>
      _DesktopReasoningEffortSliderState();
}

final class _DesktopReasoningEffortSliderState
    extends State<DesktopReasoningEffortSlider>
    with SingleTickerProviderStateMixin {
  static const double _height = 36;
  static const double _thumb = 28;
  static const double _inset = 18;

  AnimationController? _starController;
  int? _dragIndex;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncStarAnimation();
  }

  @override
  void didUpdateWidget(covariant DesktopReasoningEffortSlider oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.fastEnabled != widget.fastEnabled ||
        oldWidget.disabled != widget.disabled) {
      _syncStarAnimation();
    }
  }

  void _syncStarAnimation() {
    final reduce = MediaQuery.disableAnimationsOf(context);
    if (reduce || widget.disabled) {
      _starController?.dispose();
      _starController = null;
      return;
    }
    final duration = Duration(milliseconds: widget.fastEnabled ? 1500 : 4200);
    if (_starController == null) {
      _starController = AnimationController(vsync: this, duration: duration)
        ..repeat();
    } else if (_starController!.duration != duration) {
      _starController!
        ..duration = duration
        ..repeat();
    }
  }

  @override
  void dispose() {
    _starController?.dispose();
    super.dispose();
  }

  int _resolveIndex(double localX, double width) {
    if (widget.options.length <= 1) return 0;
    final usable = (width - _inset * 2).clamp(1.0, double.infinity);
    final ratio = ((localX - _inset) / usable).clamp(0.0, 1.0);
    return (ratio * (widget.options.length - 1)).round();
  }

  double _progressFor(int index, int count) {
    if (count <= 1) return index >= 0 ? 1.0 : 0.0;
    return (index / (count - 1)).clamp(0.0, 1.0);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final count = widget.options.length;
    final displayIdx = count == 0
        ? 0
        : (_dragIndex ?? widget.currentIndex).clamp(0, count - 1);
    final activeOption = count == 0 ? null : widget.options[displayIdx];
    final progress = count > 0
        ? _progressFor(displayIdx, count)
        : (widget.fastEnabled ? 1.0 : 0.0);
    final isUltra =
        activeOption != null && _ultraEfforts.contains(activeOption.value);
    final reduce = MediaQuery.disableAnimationsOf(context);

    return LayoutBuilder(
      builder: (context, constraints) {
        final trackWidth = constraints.maxWidth.isFinite
            ? constraints.maxWidth
            : 280.0;
        final usable = (trackWidth - _inset * 2).clamp(1.0, double.infinity);
        final center = _inset + usable * progress;
        final fillWidth = (center + _thumb / 2 + 4).clamp(0.0, trackWidth);
        final thumbLeft = (center - _thumb / 2).clamp(
          0.0,
          (trackWidth - _thumb).clamp(0.0, double.infinity),
        );

        final trackColors = tokens.dark
            ? Colors.white.withValues(alpha: 0.07)
            : Color.lerp(tokens.muted, tokens.border, 0.28)!;
        final gradientColors = isUltra
            ? const [Color(0xFF5B45E0), Color(0xFF9333EA), Color(0xFFD946EF)]
            : const [Color(0xFF4B61E8), Color(0xFF7D5CF6), Color(0xFFB56DF5)];

        return Semantics(
          slider: true,
          label: '推理强度',
          value: activeOption?.label ?? (widget.fastEnabled ? 'Fast' : '标准'),
          child: MouseRegion(
            cursor: widget.disabled
                ? SystemMouseCursors.basic
                : SystemMouseCursors.click,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTapDown: widget.disabled
                  ? null
                  : (details) {
                      if (count == 0) {
                        widget.onTapWhenEmpty?.call();
                        return;
                      }
                      final idx = _resolveIndex(
                        details.localPosition.dx,
                        trackWidth,
                      );
                      widget.onCommitIndex(idx);
                    },
              onHorizontalDragStart: widget.disabled || count == 0
                  ? null
                  : (details) => setState(() {
                      _dragIndex = _resolveIndex(
                        details.localPosition.dx,
                        trackWidth,
                      );
                    }),
              onHorizontalDragUpdate: widget.disabled || count == 0
                  ? null
                  : (details) => setState(() {
                      _dragIndex = _resolveIndex(
                        details.localPosition.dx,
                        trackWidth,
                      );
                    }),
              onHorizontalDragEnd: widget.disabled || count == 0
                  ? null
                  : (_) {
                      final committed = _dragIndex;
                      setState(() => _dragIndex = null);
                      if (committed != null) {
                        widget.onCommitIndex(committed);
                      }
                    },
              onHorizontalDragCancel: () => setState(() => _dragIndex = null),
              child: Container(
                height: _height,
                decoration: BoxDecoration(
                  color: trackColors,
                  borderRadius: BorderRadius.circular(DesktopRadius.pill),
                  border: Border.all(
                    color: tokens.dark
                        ? Colors.white.withValues(alpha: 0.06)
                        : Colors.black.withValues(alpha: 0.06),
                  ),
                ),
                clipBehavior: Clip.antiAlias,
                child: Stack(
                  children: [
                    AnimatedContainer(
                      duration: (_dragIndex != null || reduce)
                          ? Duration.zero
                          : const Duration(milliseconds: 160),
                      curve: Curves.easeOut,
                      width: fillWidth,
                      height: _height,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(DesktopRadius.pill),
                        gradient: LinearGradient(colors: gradientColors),
                        boxShadow: [
                          BoxShadow(
                            color: (isUltra
                                    ? const Color(0xFFA855F7)
                                    : const Color(0xFF7D5CF6))
                                .withValues(alpha: isUltra ? 0.48 : 0.35),
                            blurRadius: isUltra ? 20 : 16,
                          ),
                        ],
                      ),
                      child: _starController == null
                          ? CustomPaint(
                              painter: const _StarlightParticlePainter(0.0),
                            )
                          : AnimatedBuilder(
                              animation: _starController!,
                              builder: (context, _) => CustomPaint(
                                painter: _StarlightParticlePainter(
                                  _starController!.value,
                                ),
                              ),
                            ),
                    ),
                    if (count > 0)
                      for (var i = 0; i < count; i++)
                        Positioned(
                          left:
                              _inset +
                              usable * _progressFor(i, count) -
                              12,
                          top: 0,
                          bottom: 0,
                          width: 24,
                          child: Tooltip(
                            message: widget.options[i].label,
                            child: Center(
                              child: Container(
                                width: 4,
                                height: 4,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: i <= displayIdx
                                      ? Colors.white.withValues(alpha: 0.65)
                                      : tokens.textMuted.withValues(alpha: 0.45),
                                ),
                              ),
                            ),
                          ),
                        ),
                    AnimatedPositioned(
                      duration: (_dragIndex != null || reduce)
                          ? Duration.zero
                          : const Duration(milliseconds: 160),
                      curve: Curves.easeOut,
                      left: thumbLeft,
                      top: (_height - _thumb) / 2,
                      child: Container(
                        width: _thumb,
                        height: _thumb,
                        decoration: BoxDecoration(
                          color: Colors.white,
                          shape: BoxShape.circle,
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withValues(alpha: 0.22),
                              blurRadius: 8,
                              offset: const Offset(0, 2),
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
    );
  }
}

final class _StarlightParticlePainter extends CustomPainter {
  const _StarlightParticlePainter(this.phase);

  final double phase;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.width <= 0 || size.height <= 0) return;
    _drawLayer(canvas, size, period: 120, y: 11, radius: 1.35, alpha: 0.92, shift: 240);
    _drawLayer(canvas, size, period: 80, y: 25, radius: 1.1, alpha: 0.72, shift: 160);
    _drawLayer(canvas, size, period: 60, y: 21, radius: 0.95, alpha: 0.54, shift: 120);
  }

  void _drawLayer(
    Canvas canvas,
    Size size, {
    required double period,
    required double y,
    required double radius,
    required double alpha,
    required double shift,
  }) {
    final paint = Paint()..color = Colors.white.withValues(alpha: alpha);
    final offset = (phase * shift) % period;
    for (var x = offset - period; x < size.width + period; x += period) {
      if (x >= -radius && x <= size.width + radius) {
        canvas.drawCircle(Offset(x, y), radius, paint);
      }
    }
  }

  @override
  bool shouldRepaint(_StarlightParticlePainter oldDelegate) =>
      phase != oldDelegate.phase;
}
