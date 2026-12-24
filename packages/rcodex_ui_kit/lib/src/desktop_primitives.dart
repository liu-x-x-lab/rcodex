import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'desktop_theme.dart';
import 'desktop_tokens.dart';

/// 极简扁平卡片：对齐 Console `bg-card rounded-xl ring-1 ring-foreground/10`，零投影。
final class DesktopCard extends StatelessWidget {
  const DesktopCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.radius = DesktopRadius.xl,
    this.color,
    this.borderColor,
    this.onTap,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final double radius;
  final Color? color;
  final Color? borderColor;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final box = DecoratedBox(
      decoration: BoxDecoration(
        color: color ?? tokens.card,
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(
          color: borderColor ?? tokens.textPrimary.withValues(alpha: 0.10),
        ),
      ),
      child: Padding(padding: padding, child: child),
    );
    if (onTap == null) return box;
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: box,
      ),
    );
  }
}

/// 一体合框分段选择器：对齐 Console `ToggleGroup variant="outline" spacing={0}`。
final class DesktopSegmentedControl<T> extends StatelessWidget {
  const DesktopSegmentedControl({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    this.height = 30,
    this.expand = false,
  });

  final T value;
  final List<({T value, String label, Widget? icon})> options;
  final ValueChanged<T> onChanged;
  final double height;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final items = <Widget>[];
    for (var i = 0; i < options.length; i++) {
      final option = options[i];
      final selected = option.value == value;
      final child = _SegmentItem(
        label: option.label,
        icon: option.icon,
        selected: selected,
        height: height,
        onTap: () => onChanged(option.value),
      );
      items.add(expand ? Expanded(child: child) : child);
      if (i + 1 < options.length) {
        items.add(
          ColoredBox(
            color: tokens.border,
            child: SizedBox(width: 1, height: height - 2),
          ),
        );
      }
    }
    return Container(
      height: height,
      padding: const EdgeInsets.all(1),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(DesktopRadius.md),
      ),
      foregroundDecoration: BoxDecoration(
        borderRadius: BorderRadius.circular(DesktopRadius.md),
        border: Border.all(color: tokens.border),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(DesktopRadius.md - 1),
        child: Row(
          mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
          children: items,
        ),
      ),
    );
  }
}

final class _SegmentItem extends StatefulWidget {
  const _SegmentItem({
    required this.label,
    required this.selected,
    required this.height,
    required this.onTap,
    this.icon,
  });

  final String label;
  final Widget? icon;
  final bool selected;
  final double height;
  final VoidCallback onTap;

  @override
  State<_SegmentItem> createState() => _SegmentItemState();
}

final class _SegmentItemState extends State<_SegmentItem> {
  var _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: Container(
          height: widget.height - 2,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          color: widget.selected
              ? (tokens.dark ? tokens.hover : tokens.sidebarActive)
              : _hovered
              ? tokens.muted.withValues(alpha: 0.7)
              : Colors.transparent,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (widget.icon != null) ...[
                IconTheme.merge(
                  data: IconThemeData(
                    size: 13,
                    color: widget.selected
                        ? tokens.textPrimary
                        : tokens.textMuted,
                  ),
                  child: widget.icon!,
                ),
                const SizedBox(width: 5),
              ],
              Text(
                widget.label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(
                  fontSize: 12,
                  fontWeight: widget.selected ? FontWeight.w500 : FontWeight.w400,
                  color: widget.selected
                      ? tokens.textPrimary
                      : tokens.textSecondary,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 紧凑型 32×18px 滑块开关：替代原生 Material SwitchListTile。
final class DesktopSwitch extends StatelessWidget {
  const DesktopSwitch({
    super.key,
    required this.value,
    required this.onChanged,
  });

  final bool value;
  final ValueChanged<bool>? onChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final enabled = onChanged != null;
    final trackColor = value
        ? (enabled ? tokens.primary : tokens.textMuted)
        : tokens.muted;
    final thumbColor = value ? tokens.onPrimary : tokens.card;
    return MouseRegion(
      cursor: enabled ? SystemMouseCursors.click : SystemMouseCursors.basic,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: enabled ? () => onChanged!(!value) : null,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 140),
          curve: Curves.easeOut,
          width: 32,
          height: 18,
          padding: const EdgeInsets.all(2),
          decoration: BoxDecoration(
            color: trackColor,
            borderRadius: BorderRadius.circular(DesktopRadius.pill),
            border: Border.all(
              color: value ? Colors.transparent : tokens.borderStrong,
            ),
          ),
          child: AnimatedAlign(
            duration: const Duration(milliseconds: 140),
            curve: Curves.easeOut,
            alignment: value ? Alignment.centerRight : Alignment.centerLeft,
            child: Container(
              width: 12,
              height: 12,
              decoration: BoxDecoration(
                color: thumbColor,
                shape: BoxShape.circle,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 轻量锚点浮层（Popover），支持点击外部关闭与自定义宽度。
final class DesktopPopover extends StatefulWidget {
  const DesktopPopover({
    super.key,
    required this.triggerBuilder,
    required this.contentBuilder,
    this.width = 288,
    this.targetAnchor = Alignment.bottomRight,
    this.followerAnchor = Alignment.bottomLeft,
    this.offset = const Offset(8, 0),
  });

  final Widget Function(BuildContext context, VoidCallback toggle, bool open)
  triggerBuilder;
  final Widget Function(BuildContext context, VoidCallback close) contentBuilder;
  final double width;
  final Alignment targetAnchor;
  final Alignment followerAnchor;
  final Offset offset;

  @override
  State<DesktopPopover> createState() => _DesktopPopoverState();
}

final class _DesktopPopoverState extends State<DesktopPopover> {
  final _controller = OverlayPortalController();
  final _link = LayerLink();

  void _toggle() {
    if (_controller.isShowing) {
      _controller.hide();
    } else {
      _controller.show();
    }
    setState(() {});
  }

  void _close() {
    if (_controller.isShowing) {
      _controller.hide();
      if (mounted) setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return CompositedTransformTarget(
      link: _link,
      child: OverlayPortal(
        controller: _controller,
        overlayChildBuilder: (overlayContext) => Stack(
          children: [
            Positioned.fill(
              child: GestureDetector(
                behavior: HitTestBehavior.translucent,
                onTap: _close,
              ),
            ),
            CompositedTransformFollower(
              link: _link,
              targetAnchor: widget.targetAnchor,
              followerAnchor: widget.followerAnchor,
              offset: widget.offset,
              showWhenUnlinked: false,
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  maxHeight: (MediaQuery.sizeOf(overlayContext).height - 24)
                      .clamp(160.0, 900.0),
                ),
                child: Material(
                  color: Colors.transparent,
                  child: Container(
                    width: widget.width,
                    decoration: BoxDecoration(
                      color: tokens.popover,
                      borderRadius: BorderRadius.circular(DesktopRadius.xl),
                      border: Border.all(color: tokens.border),
                      boxShadow: [
                        BoxShadow(
                          color: Colors.black.withValues(
                            alpha: tokens.dark ? 0.36 : 0.10,
                          ),
                          blurRadius: 18,
                          offset: const Offset(0, 6),
                        ),
                      ],
                    ),
                    child: widget.contentBuilder(overlayContext, _close),
                  ),
                ),
              ),
            ),
          ],
        ),
        child: widget.triggerBuilder(context, _toggle, _controller.isShowing),
      ),
    );
  }
}

/// 骨架屏占位条。
final class DesktopSkeleton extends StatefulWidget {
  const DesktopSkeleton({
    super.key,
    this.width,
    this.height = 14,
    this.radius = DesktopRadius.sm,
  });

  final double? width;
  final double height;
  final double radius;

  @override
  State<DesktopSkeleton> createState() => _DesktopSkeletonState();
}

final class _DesktopSkeletonState extends State<DesktopSkeleton>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  )..repeat(reverse: true);

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) => Container(
        width: widget.width,
        height: widget.height,
        decoration: BoxDecoration(
          color: Color.lerp(
            tokens.muted,
            tokens.hover,
            _controller.value * 0.7,
          ),
          borderRadius: BorderRadius.circular(widget.radius),
        ),
      ),
    );
  }
}

/// 紧凑型旋转加载指示器（替代原生大尺寸 CircularProgressIndicator）。
final class DesktopSpinner extends StatefulWidget {
  const DesktopSpinner({super.key, this.size = 14, this.color});

  final double size;
  final Color? color;

  @override
  State<DesktopSpinner> createState() => _DesktopSpinnerState();
}

final class _DesktopSpinnerState extends State<DesktopSpinner>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 850),
  )..repeat();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final color = widget.color ?? RcodexDesktopTokens.of(context).textMuted;
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) => Transform.rotate(
        angle: _controller.value * 2 * math.pi,
        child: CustomPaint(
          size: Size.square(widget.size),
          painter: _SpinnerPainter(color),
        ),
      ),
    );
  }
}

final class _SpinnerPainter extends CustomPainter {
  const _SpinnerPainter(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final stroke = math.max(1.5, size.width / 8);
    final rect = Offset.zero & size;
    final track = Paint()
      ..color = color.withValues(alpha: 0.22)
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke;
    final arc = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(rect.deflate(stroke / 2), 0, math.pi * 2, false, track);
    canvas.drawArc(rect.deflate(stroke / 2), 0, math.pi * 1.25, false, arc);
  }

  @override
  bool shouldRepaint(_SpinnerPainter oldDelegate) => color != oldDelegate.color;
}

/// 右下角轻量悬浮 Toast 通知（替代底部整行 SnackBar）。
abstract final class DesktopToastHost {
  static OverlayEntry? _entry;
  static Timer? _timer;

  static void show(
    BuildContext context,
    String message, {
    DesktopTone tone = DesktopTone.neutral,
    Duration duration = const Duration(seconds: 3),
  }) {
    final overlay = Overlay.maybeOf(context, rootOverlay: true);
    if (overlay == null) return;
    _timer?.cancel();
    _entry?.remove();
    _entry = OverlayEntry(
      builder: (ctx) {
        final tokens = RcodexDesktopTokens.of(ctx);
        final sem = tokens.semantic(tone);
        return Positioned(
          right: 16,
          bottom: 16,
          child: IgnorePointer(
            child: Material(
              color: Colors.transparent,
              child: Container(
                constraints: const BoxConstraints(maxWidth: 360),
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 10,
                ),
                decoration: BoxDecoration(
                  color: tokens.popover,
                  borderRadius: BorderRadius.circular(DesktopRadius.lg),
                  border: Border.all(
                    color: tone == DesktopTone.neutral
                        ? tokens.border
                        : sem.border,
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: Colors.black.withValues(
                        alpha: tokens.dark ? 0.35 : 0.10,
                      ),
                      blurRadius: 16,
                      offset: const Offset(0, 4),
                    ),
                  ],
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                        color: sem.base,
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        message,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: DesktopType.caption.copyWith(
                          color: tokens.textPrimary,
                          fontWeight: FontWeight.w500,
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
    overlay.insert(_entry!);
    _timer = Timer(duration, () {
      _entry?.remove();
      _entry = null;
    });
  }
}
