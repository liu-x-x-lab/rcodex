import 'package:flutter/material.dart';

import 'desktop_theme.dart';
import 'desktop_tokens.dart';

enum DesktopButtonKind { ghost, outline, primary, secondary, danger }

final class DesktopButton extends StatelessWidget {
  static const iconXs = 24.0;
  static const iconSm = 28.0;

  factory DesktopButton.icon({
    Key? key,
    required String tooltip,
    required VoidCallback? onPressed,
    required Widget child,
    double size = iconSm,
    bool selected = false,
    DesktopButtonKind kind = DesktopButtonKind.ghost,
  }) => DesktopButton(
    key: key,
    tooltip: tooltip,
    onPressed: onPressed,
    selected: selected,
    height: size,
    padding: EdgeInsets.zero,
    kind: kind,
    child: SizedBox.square(
      dimension: size,
      child: Center(child: child),
    ),
  );
  const DesktopButton({
    super.key,
    required this.onPressed,
    required this.child,
    this.tooltip,
    this.selected = false,
    this.kind = DesktopButtonKind.ghost,
    this.height = DesktopMetrics.control,
    this.padding = const EdgeInsets.symmetric(horizontal: 8),
  });

  final VoidCallback? onPressed;
  final Widget child;
  final String? tooltip;
  final bool selected;
  final DesktopButtonKind kind;
  final double height;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final foreground = switch (kind) {
      DesktopButtonKind.primary => tokens.onPrimary,
      DesktopButtonKind.secondary => tokens.textPrimary,
      DesktopButtonKind.danger => danger.foreground,
      _ => selected ? tokens.textPrimary : tokens.textSecondary,
    };
    final base = switch (kind) {
      DesktopButtonKind.primary => tokens.primary,
      DesktopButtonKind.secondary => tokens.secondary,
      DesktopButtonKind.outline => tokens.card,
      DesktopButtonKind.danger => danger.soft,
      DesktopButtonKind.ghost =>
        selected ? tokens.sidebarActive : Colors.transparent,
    };
    final border = switch (kind) {
      DesktopButtonKind.outline => tokens.border,
      DesktopButtonKind.danger => danger.border,
      _ => Colors.transparent,
    };
    final button = Semantics(
      selected: selected ? true : null,
      child: SizedBox(
        height: height,
        child: TextButton(
          onPressed: onPressed,
          style: ButtonStyle(
            animationDuration: MediaQuery.disableAnimationsOf(context)
                ? Duration.zero
                : const Duration(milliseconds: 120),
            splashFactory: NoSplash.splashFactory,
            overlayColor: const WidgetStatePropertyAll(Colors.transparent),
            textStyle: const WidgetStatePropertyAll(DesktopType.ui),
            padding: WidgetStatePropertyAll(padding),
            minimumSize: const WidgetStatePropertyAll(Size.zero),
            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            shape: WidgetStatePropertyAll(
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
            foregroundColor: WidgetStateProperty.resolveWith(
              (states) => states.contains(WidgetState.disabled)
                  ? tokens.textMuted
                  : foreground,
            ),
            backgroundColor: WidgetStateProperty.resolveWith((states) {
              if (states.contains(WidgetState.disabled)) {
                return kind == DesktopButtonKind.ghost ? base : tokens.muted;
              }
              if (states.contains(WidgetState.hovered) ||
                  states.contains(WidgetState.pressed)) {
                return kind == DesktopButtonKind.primary
                    ? Color.alphaBlend(
                        tokens.onPrimary.withValues(alpha: 0.10),
                        base,
                      )
                    : kind == DesktopButtonKind.danger
                    ? danger.border
                    : tokens.hover;
              }
              return base;
            }),
            side: WidgetStateProperty.resolveWith(
              (states) =>
                  states.contains(WidgetState.focused) &&
                      FocusManager.instance.highlightMode ==
                          FocusHighlightMode.traditional
                  ? BorderSide(color: tokens.focusRing, width: 2)
                  : BorderSide(color: border),
            ),
            mouseCursor: WidgetStateProperty.resolveWith(
              (states) => states.contains(WidgetState.disabled)
                  ? SystemMouseCursors.basic
                  : SystemMouseCursors.click,
            ),
          ),
          child: child,
        ),
      ),
    );
    return tooltip == null ? button : Tooltip(message: tooltip!, child: button);
  }
}

final class DesktopBadge extends StatelessWidget {
  const DesktopBadge(
    this.label, {
    super.key,
    this.tone = DesktopTone.neutral,
    this.leading,
    this.outlined = false,
  });

  final String label;
  final DesktopTone tone;
  final Widget? leading;
  final bool outlined;

  @override
  Widget build(BuildContext context) {
    final colors = RcodexDesktopTokens.of(context).semantic(tone);
    final borderColor = outlined
        ? colors.border
        : tone == DesktopTone.neutral
        ? Colors.transparent
        : colors.border.withValues(alpha: 0.45);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: colors.soft,
        borderRadius: BorderRadius.circular(DesktopRadius.pill),
        border: Border.all(color: borderColor),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 20),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (leading != null) ...[leading!, const SizedBox(width: 4)],
              Text(
                label,
                style: DesktopType.caption.copyWith(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w500,
                  height: 1.2,
                  color: colors.foreground,
                  fontFeatures: DesktopType.figures,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

final class DesktopResizeHandle extends StatefulWidget {
  const DesktopResizeHandle({
    super.key,
    required this.onDelta,
    required this.onReset,
  });

  final ValueChanged<double> onDelta;
  final VoidCallback onReset;

  @override
  State<DesktopResizeHandle> createState() => _DesktopResizeHandleState();
}

final class _DesktopResizeHandleState extends State<DesktopResizeHandle> {
  var _hovered = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.resizeColumn,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onDoubleTap: widget.onReset,
        onHorizontalDragUpdate: (details) => widget.onDelta(details.delta.dx),
        child: SizedBox(
          width: 5,
          child: Center(
            child: ColoredBox(
              color: _hovered ? tokens.focusRing : tokens.borderSubtle,
              child: SizedBox(width: _hovered ? 2 : 1, height: double.infinity),
            ),
          ),
        ),
      ),
    );
  }
}
