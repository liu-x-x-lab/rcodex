import 'dart:math' as math;
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_wallpaper_probe.dart';

class SessionSplitDivider extends StatefulWidget {
  const SessionSplitDivider({
    super.key,
    required this.width,
    required this.maximum,
    required this.armed,
    required this.dragging,
    required this.onStart,
    required this.onMove,
    required this.onEnd,
    required this.onChange,
  });
  final double width, maximum;
  final bool armed, dragging;
  final VoidCallback onStart;
  final ValueChanged<double> onMove;
  final ValueChanged<double?> onEnd, onChange;

  @override
  State<SessionSplitDivider> createState() => _SessionSplitDividerState();
}

class _SessionSplitDividerState extends State<SessionSplitDivider> {
  bool pressed = false;
  void press(bool value) {
    if (pressed != value) setState(() => pressed = value);
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final brightness = Theme.of(context).brightness;
    final dark = brightness == Brightness.dark;
    final paper = hasActiveAppWallpaper(brightness);
    final reduced = AppMotion.isReduced(context);
    final duration = AppMotion.disabled(context)
        ? Duration.zero
        : AppMotion.fast;
    final curve = reduced ? Curves.easeOut : AppMotion.snappyCurve;
    final warning = dark
        ? t.warning
        : Color.lerp(t.warning, t.textPrimary, .22)!;
    final idle = dark
        ? Colors.white.withValues(alpha: paper ? .12 : .07)
        : paper
        ? t.shadow.withValues(alpha: .14)
        : t.border.withValues(alpha: .55);
    final (line, w, h, track, ink) = switch ((
      widget.armed,
      widget.dragging,
      pressed,
    )) {
      (true, _, _) => (
        2.0,
        5.0,
        52.0,
        warning.withValues(alpha: dark ? .68 : .7),
        warning,
      ),
      (_, true, _) => (
        2.0,
        4.5,
        48.0,
        t.primary.withValues(alpha: dark ? .45 : .55),
        t.primary,
      ),
      (_, _, true) => (
        1.0,
        4.0,
        40.0,
        t.primary.withValues(alpha: dark ? .28 : .32),
        t.primary.withValues(alpha: dark ? .78 : .72),
      ),
      _ => (
        .5,
        3.0,
        32.0,
        idle,
        dark
            ? Colors.white.withValues(alpha: .24)
            : t.textMuted.withValues(alpha: .36),
      ),
    };
    final height = reduced ? 36.0 : h;
    final radius = BorderRadius.circular(999);
    final padding = MediaQuery.paddingOf(context);
    final bottom =
        math.max(padding.bottom, MediaQuery.viewInsetsOf(context).bottom) + 64;
    return Stack(
      clipBehavior: Clip.none,
      children: [
        Positioned.fill(
          child: IgnorePointer(
            child: Center(
              child: AnimatedContainer(
                duration: duration,
                curve: curve,
                width: line,
                height: double.infinity,
                decoration: BoxDecoration(
                  color: track,
                  boxShadow: [
                    if (widget.dragging)
                      BoxShadow(
                        color: ink.withValues(
                          alpha: widget.armed
                              ? (dark ? .26 : .22)
                              : (dark ? .22 : .18),
                        ),
                        blurRadius: widget.armed ? 8 : 6,
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
        Positioned(
          top: padding.top + 56,
          bottom: bottom,
          left: 0,
          right: 0,
          child: Stack(
            clipBehavior: Clip.none,
            alignment: Alignment.center,
            children: [
              if (paper)
                IgnorePointer(
                  child: AnimatedContainer(
                    duration: duration,
                    curve: curve,
                    width: 9,
                    height: height + 8,
                    decoration: BoxDecoration(
                      borderRadius: radius,
                      color: (dark ? Colors.black : t.surface).withValues(
                        alpha: dark ? .52 : .84,
                      ),
                      border: Border.all(
                        width: .5,
                        color: (dark ? Colors.white : t.shadow).withValues(
                          alpha: dark ? .14 : .1,
                        ),
                      ),
                      boxShadow: [
                        BoxShadow(
                          color: Colors.black.withValues(
                            alpha: dark ? .36 : .1,
                          ),
                          blurRadius: dark ? 5 : 4,
                          offset: const Offset(0, 1),
                        ),
                      ],
                    ),
                  ),
                ),
              IgnorePointer(
                child: AnimatedContainer(
                  duration: duration,
                  curve: curve,
                  width: reduced ? 3.5 : w,
                  height: height,
                  decoration: BoxDecoration(color: ink, borderRadius: radius),
                ),
              ),
              Positioned(
                left: 21.5,
                child: IgnorePointer(
                  child: AnimatedOpacity(
                    duration: duration,
                    opacity: widget.armed ? 1 : 0,
                    child: Icon(
                      Icons.chevron_left_rounded,
                      size: 14,
                      color: warning,
                    ),
                  ),
                ),
              ),
              // 无实心命中子节点，允许下层纵向滚动与横向拖拽在手势竞技场竞争。
              Positioned.fill(
                child: Semantics(
                  slider: true,
                  label: context.tr('调整侧栏宽度'),
                  hint: context.tr('左右拖动调节，双击恢复默认'),
                  value: '${widget.width.round()}dp',
                  increasedValue:
                      '${(widget.width + 24).clamp(220, widget.maximum).round()}dp',
                  decreasedValue:
                      '${(widget.width - 24).clamp(220, widget.maximum).round()}dp',
                  onIncrease: () => widget.onChange(24),
                  onDecrease: () => widget.onChange(-24),
                  onTap: () => widget.onChange(null),
                  child: MouseRegion(
                    cursor: SystemMouseCursors.resizeColumn,
                    opaque: false,
                    hitTestBehavior: HitTestBehavior.translucent,
                    child: Listener(
                      behavior: HitTestBehavior.translucent,
                      onPointerDown: (_) => press(true),
                      onPointerUp: (_) => press(false),
                      // 已赢得手势的横拖在系统取消时仍可能收到 end，先撤回预览。
                      onPointerCancel: (_) {
                        press(false);
                        widget.onEnd(null);
                      },
                      child: GestureDetector(
                        key: const ValueKey('session-split-grip'),
                        excludeFromSemantics: true,
                        behavior: HitTestBehavior.translucent,
                        dragStartBehavior: DragStartBehavior.down,
                        onDoubleTap: () => widget.onChange(null),
                        onHorizontalDragStart: (_) => widget.onStart(),
                        onHorizontalDragUpdate: (d) =>
                            widget.onMove(d.delta.dx),
                        onHorizontalDragEnd: (d) =>
                            widget.onEnd(d.velocity.pixelsPerSecond.dx),
                        onHorizontalDragCancel: () => widget.onEnd(null),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
